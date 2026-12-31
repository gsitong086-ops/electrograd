// Supabase Edge Function：校院级招生通知定时采集（来源表驱动 · 零外部依赖框架）
// 部署后由定时调度（或手动 invoke）触发。使用 service_role 写入，绕过 RLS。
//
// 环境变量（Supabase 平台自动注入）：
//   SUPABASE_URL                  项目地址（平台注入）
//   SUPABASE_SERVICE_ROLE_KEY     service_role 密钥（平台注入，仅后端使用）
//   MANAGEMENT_SECRET             （建议配置）调用方鉴权密钥；配置后请求须带
//                                 `x-management-secret: <secret>`，否则 401。
//
// 与 collect-admission / collect-news 的边界：
//   - collect-admission 抓研招网国家级栏目；collect-news 抓综合时政；
//   - 本函数按 admission_sources 登记的院校 / 学院公开入口采集招生简章、专业目录、
//     考试大纲、复试、调剂、拟录取等校院级通知，写入 admission_school_notices。
//
// 采集原则（与既有函数一致）：
//   - 仅抓官方公开页面；取不到的字段留空，状态置「待核验」，不生成推测数据；
//   - 按 url + content_hash 去重；内容变化时不静默覆盖（历史版本由既有版本机制保留）；
//   - 单源失败隔离：某一来源失败不影响其余来源与已有通知；失败写入来源记录与批次；
//   - method=manual-only 的来源不自动采集，仅保留人工核验入口，不伪造采集成功；
//   - 本函数不 import 远程 npm 包；PostgREST 直连，兼容离线函数运行时。
//
// 数据结构依赖迁移 0017（admission_school_notices / admission_colleges /
// admission_majors / admission_directions）与 0018（admission_sources）。

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ElectroGrad/0.1';
const SLEEP_MS = 300;
// 单源取数：数据库侧 pg_net 通道与 Deno 直连分别设超时，避免目标站挂起拖住整批
// round8：RPC 10s→6s、直连 6s→4s，缩短慢源单源占用，给更多来源留出预算
const RPC_TIMEOUT_MS = 6000;
const FETCH_TIMEOUT_MS = 4000;
// 内部 REST / RPC 调用统一超时兜底：PostgREST 连接若挂起（TCP 半开、慢响应），
// AbortController 到点中断，避免裸 fetch 无限等待导致批次永久 running。
// 有限重试 1 次后隔离到错误记录，不再二次退避堆积占用批次预算。
const REST_TIMEOUT_MS = 10000;
const REST_MAX_RETRIES = 1;
// 单源最大尝试次数：首轮 RPC 失败后回退直连一次即止，不再二次退避重试；
// 超出即判该源失败，隔离到错误记录，不拖累其余来源
const MAX_ATTEMPTS = 1;
// 批次整体墙钟预算（毫秒）：超限后剩余来源标记为“预算内未处理”，主动收尾并写终态，
// 避免长任务被运行时硬终止而导致 finishRun 不执行、批次记录缺失。
// round8：110s→150s，配合更短单源超时，让更多来源在预算内进入处理（不改 Cron 调度频率）。
const BUDGET_MS = 150000;

const SUPA_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

// Body 读取单独包超时：AbortController 中断连接后，部分运行态下 r.text()/r.json() 的流读取仍可能挂住，
// 用 Promise.race 兜底，避免正文读取卡住拖住整个批次导致永久 running。
async function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} 读取超时 ${ms}ms`)), ms);
    p.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); }
    );
  });
}

// 区分超时中断 / 网络连接失败 / 其他错误，便于在来源记录里定位是链路超时还是 TLS/DNS/被拒
function classifyFetchErr(e: unknown, channel: string): string {
  const name = e instanceof Error ? e.name : '';
  const msg = e instanceof Error ? e.message : String(e);
  if (name === 'AbortError' || /abort|signal/i.test(msg)) return `${channel} 超时中断（${FETCH_TIMEOUT_MS}ms 未响应）`;
  if (name === 'TypeError' || /network|fetch failed|dns|tls|econn|socket|certificate/i.test(msg)) return `${channel} 网络连接失败（DNS/TLS/连接被拒）：${msg}`;
  return `${channel} ${msg}`;
}

function restHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: SERVICE,
    Authorization: 'Bearer ' + SERVICE,
    'Content-Type': 'application/json',
    ...extra,
  };
}

async function restFetch(url: string, opts: Record<string, unknown>): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= REST_MAX_RETRIES; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), REST_TIMEOUT_MS);
    try {
      const r = await fetch(url, { ...opts, signal: ctrl.signal });
      clearTimeout(timer);
      return r;
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      if (attempt < REST_MAX_RETRIES) await sleep(300 * (attempt + 1));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

async function restGet(table: string, select: string, filter = ''): Promise<Record<string, unknown>[]> {
  const qs = `select=${encodeURIComponent(select)}` + (filter ? `&${filter}` : '');
  const r = await restFetch(`${SUPA_URL}/rest/v1/${table}?${qs}`, { headers: restHeaders() });
  if (!r.ok) throw new Error(`${table} GET ${r.status}: ${await r.text()}`);
  return await withTimeout(r.json(), REST_TIMEOUT_MS, `${table} 读取`);
}

async function restUpsert(table: string, row: Record<string, unknown>, onConflict: string): Promise<void> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`${table} UPSERT ${r.status}: ${await r.text()}`);
}

async function restPatch(table: string, id: string, patch: Record<string, unknown>): Promise<void> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/${table}?id=eq.${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: restHeaders({ Prefer: 'return=minimal' }),
    body: JSON.stringify(patch),
  });
  if (!r.ok) throw new Error(`${table} PATCH ${r.status}: ${await r.text()}`);
}

async function restInsert(table: string, row: Record<string, unknown>): Promise<void> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'return=minimal' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`${table} INSERT ${r.status}: ${await r.text()}`);
}

// 插入批次 running 记录并回读 run_id，供结束/异常时 PATCH 同一行终态
async function restInsertRun(row: Record<string, unknown>): Promise<string> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/collection_runs`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'return=representation' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`collection_runs INSERT ${r.status}: ${await r.text()}`);
  const body = await r.json();
  const rec = Array.isArray(body) ? body[0] : body;
  return String(rec?.run_id ?? '');
}

// 按 run_id PATCH 批次终态（collection_runs 主键为 run_id，非 id）
async function restPatchRun(runId: string, patch: Record<string, unknown>): Promise<void> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/collection_runs?run_id=eq.${encodeURIComponent(runId)}`, {
    method: 'PATCH',
    headers: restHeaders({ Prefer: 'return=minimal' }),
    body: JSON.stringify(patch),
  });
  if (!r.ok) throw new Error(`collection_runs PATCH ${r.status}: ${await r.text()}`);
}

function cleanCell(s: string): string {
  return String(s || '')
    .replace(/<[^>]+>/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

// 关联 ID 空串转 NULL：外键对空串 '' 会校验为找不到对应院校，空值必须用 NULL
function nil(v: string | null | undefined): string | null {
  return v ? v : null;
}

// 公共二级后缀：edu.cn / gov.cn / com.cn 等双后缀不能只按“右起两段相同”判同站，
// 否则 .edu.cn 下任意子域都会被误判为本校。先归并到可注册主体域再比较。
const DUAL_SUFFIX = new Set(['edu', 'gov', 'com', 'org', 'net', 'ac', 'co']);

function registrableHost(host: string): string {
  const p = String(host || '').toLowerCase().split('.');
  if (p.length >= 3 && DUAL_SUFFIX.has(p[p.length - 2])) return p.slice(-3).join('.');
  return p.slice(-2).join('.');
}

// 同站判定：归并到可注册主体域后相同，视为本校多级子域；公共研招网等外站判为不同站
function sameSiteHost(a: string, b: string): boolean {
  return registrableHost(a) === registrableHost(b);
}

// 与硕士报考无关的公共外站 / 导航门户（学位中心、研招网、学信网等），其首页链接不作为本校通知
const EXTERNAL_HOST_RE = /(cdgdc\.edu\.cn|chsi\.com\.cn|chsi\.cn|xuexin\.cn|moa\.edu\.cn)/i;

// 稳定短 id（djb2）
function hashId(...parts: string[]): string {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381;
  for (let i = 0; i < data.length; i++) h = ((h << 5) + h + data[i]) & 0x7fffffff;
  return h.toString(16).padStart(8, '0') + parts.length.toString(16);
}

function contentHash(...parts: string[]): string {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381, h2 = 52711;
  for (let i = 0; i < data.length; i++) {
    h = ((h << 5) + h + data[i]) & 0x7fffffff;
    h2 = ((h2 << 6) + h2 + data[i]) & 0x7fffffff;
  }
  return h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

// 通知类别识别（关键词命中即归类；未命中归「其他」）
function classify(title: string): string {
  const t = String(title || '');
  if (/简章|招生章程|招生办法/.test(t)) return '招生简章';
  if (/目录|招生专业|专业学位|招生专业目录/.test(t)) return '专业目录';
  if (/大纲|参考书目|考试大纲/.test(t)) return '考试大纲';
  if (/复试|分数线|复试细则|复试录取/.test(t)) return '复试';
  if (/调剂/.test(t)) return '调剂';
  if (/拟录取|录取名单|公示名单/.test(t)) return '拟录取';
  return '其他';
}

// 硕士招生相关性判定：
//   drop  —— 明确与硕士报考无关（本科招生、保送、校园活动、纯导航），不入库；
//   review —— 语义词不足、归属存疑，入库但 status=待审核，前端默认隐藏待人工核对；
//   keep  —— 硕士研究生招生 / 复试 / 调剂 / 推免 / 目录 / 大纲等正式招生条目。
// 注意：推免公告标题常含「应届本科毕业生」，但属硕士招生，不能按「本科」字样误删。
const DROP_NOTICE_RE = /(本科招生|本科生招生|本科一批|本科二批|本科录取|本科招生章程|本科招生专业|本科生保送|本科招生宣讲|本科线下|保送生|专升本|第二学士学位|本科生外语类保送|招生咨询活动|招生宣传片|学术讲座|专题讲座|学术报告|报告会|运动会|文化节|文艺汇演|文艺演出|社团|学生会|青年志愿者|三下乡|社会实践活动|文艺活动)/;
// 纯导航 / 切换菜单残留标题（非具体通知条目）
const NAV_NOTICE_RE = /^\s*\+?\s*更多|^\s*本科生\s+硕士研究生|中国（境内）|中国（港澳台）|^\s*更多\s*留学生/;
const KEEP_MASTER_RE = /(硕士|研究生|推免|免试攻读|保研|简章|招生章程|招生办法|专业目录|招生目录|考试大纲|参考书目|复试|调剂|拟录取|录取名单|公示名单|初试|统考|报考|成绩名单)/;

function classifyNoticeRelevance(title: string): 'drop' | 'review' | 'keep' {
  const t = String(title || '').trim();
  if (!t) return 'drop';
  if (DROP_NOTICE_RE.test(t) || NAV_NOTICE_RE.test(t)) return 'drop';
  // 标题含「本科」但无硕士 / 研究生 / 推免语义词：属本科招生、本科直博、本科录取等噪声，排除；
  // 推免公告「优秀应届本科毕业生免试攻读研究生」虽含本科，但命中推免 / 硕士词，不下沉到 drop。
  if (/本科/.test(t) && !/(硕士|研究生|推免|免试攻读|保研)/.test(t)) return 'drop';
  if (KEEP_MASTER_RE.test(t)) return 'keep';
  return 'review';
}

// 届别（入学年份 YYYY）推断：标题在招生语境出现显式年份才取；否则空串，归待核验
function inferYear(title: string): string {
  const t = String(title || '');
  const near = /招生|硕士|研究生|简章|目录|统考|复试|调剂/.test(t);
  const m = t.match(/20\d{2}/);
  return m && near ? m[0] : '';
}

function parseDate(text: string): string | null {
  const m = String(text || '').match(/(20\d{2})[-/年](\d{1,2})[-/月](\d{1,2})/);
  if (!m) return null;
  return `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}`;
}

interface NoticeItem {
  title: string;
  url: string;
  summary: string;
  category: string;
  publish_date: string | null;
  data_year: string;
  review: boolean;
}

// 通用 HTML 栏目解析：抽取正文链接及其附近日期文本
function parseHtml(base: string, html: string, selector: string): NoticeItem[] {
  const out: NoticeItem[] = [];
  const re = /<a[^>]*href="([^"]+)"[^>]*>([\s\S]{2,120})<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const href = m[1];
    const title = cleanCell(m[2]);
    if (!title || title.length < 6) continue;
    // 导航 / 页脚 / 功能链接噪声词（不含招生通知常用措辞）
    if (/^(首页|更多|登录|注册|登录注册|English|中文版|繁体中文|上一页|下一页|末页|网站地图|联系我们|收藏本站|设为首页|加入收藏|版权所有|关于本站|搜索|机构设置|院系设置|师资队伍|科研团队|校园生活|校友总会|联系学院|联系招办|导师风采|专家风采|国际交流|奖助学金|平台和项目|信息公开|历年信息|报录比|博士招生|港澳台|招生单位|网站首页|学校简介|学院简介|通知公告|学位与研究生教育中心|学位中心|中国学位与研究生教育学会)$/.test(title)) continue;
    if (/<a\s|\/a>/.test(title)) continue;
    // 菜单栏目子串（导航拼接标题）：命中即判为导航，不作为招生通知
    if (/(联系学院|联系招办|信息公开|导师风采|专家风采|国际交流|奖助学金|平台和项目|历年信息|报录比|博士招生|港澳台招生|院系设置|机构设置)/.test(title)) continue;
    // 无招生通知语义词且标题较短，判为导航栏目菜单，跳过
    if (!/(简章|招生章程|招生办法|目录|专业学位|大纲|参考书目|复试|分数线|调剂|拟录取|录取名单|公示|公告|通知|办法|招生|硕士|研究生|统考|推免|报考|成绩|名单|补录)/.test(title) && title.length < 12) continue;
    // 博士招生条目：本工具面向硕士报考，标题仅提博士、未提硕士的不单列为通知
    if (/博士/.test(title) && !/硕士/.test(title)) continue;
    let url = href;
    try { url = new URL(href, base).href; } catch { continue; }
    if (!/^https?:\/\//.test(url)) continue;
    // 外站链接（研招网、学位中心等非本校域名）不作为本校通知条目；同校多级子域视为同站
    const urlHost = new URL(url).hostname;
    const baseHost = new URL(base).hostname;
    if (EXTERNAL_HOST_RE.test(urlHost)) continue;
    if (!sameSiteHost(urlHost, baseHost)) continue;
    const date = parseDate(html.slice(Math.max(0, m.index), m.index + 300));
    const relevance = classifyNoticeRelevance(title);
    if (relevance === 'drop') continue;
    out.push({
      title,
      url,
      summary: '',
      category: classify(title),
      publish_date: date,
      data_year: inferYear(title),
      review: relevance === 'review',
    });
  }
  // selector 预留：后续可按站点特定选择器做精细解析；当前通用解析不依赖它。
  void selector;
  return out;
}

// RSS 解析（item / entry 通用）
function parseRss(html: string, base: string): NoticeItem[] {
  const out: NoticeItem[] = [];
  const itemRe = /<item[\s\S]*?<\/item>|<entry[\s\S]*?<\/entry>/g;
  let im: RegExpExecArray | null;
  while ((im = itemRe.exec(html)) !== null) {
    const block = im[0];
    const title = cleanCell((block.match(/<title>([\s\S]*?)<\/title>/) || [])[1] || '');
    const linkRaw = (block.match(/<link[^>]*href="([^"]+)"/) || block.match(/<link>([\s\S]*?)<\/link>/) || [])[1] || '';
    const desc = cleanCell((block.match(/<description>([\s\S]*?)<\/description>/) || [])[1] || '');
    const date = parseDate((block.match(/<pubDate>([\s\S]*?)<\/pubDate>/) || block.match(/<published>([\s\S]*?)<\/published>/) || [])[1] || '');
    if (!title || !linkRaw) continue;
    let url = linkRaw;
    try { url = new URL(linkRaw, base).href; } catch { continue; }
    const relevance = classifyNoticeRelevance(title);
    if (relevance === 'drop') continue;
    out.push({ title, url, summary: desc.slice(0, 200), category: classify(title), publish_date: date, data_year: inferYear(title), review: relevance === 'review' });
  }
  return out;
}

// 数据库侧出网 RPC（0020 迁移）：经 pg_net 取页面，绕开 Deno 运行时到部分国内站点的受限链路。
// 数据库服务器与目标站 DNS/TLS 正常，仅响应偏慢，故 p_timeout 给到 15s。
async function rpcFetch(u: string): Promise<{ status: number; content: string; error: string }> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/rpc/eg_fetch_html`, {
    method: 'POST',
    headers: restHeaders(),
    body: JSON.stringify({ p_url: u, p_timeout: RPC_TIMEOUT_MS }),
  });
  if (!r.ok) return { status: r.status, content: '', error: `RPC HTTP ${r.status}` };
  const j = await withTimeout(r.json(), REST_TIMEOUT_MS, 'RPC 响应读取');
  return {
    status: Number(j?.status_code ?? 0),
    content: String(j?.content ?? ''),
    error: String(j?.error_msg ?? ''),
  };
}

async function getHtml(u: string): Promise<string> {
  let lastErr: unknown = null;
  for (let i = 0; i < MAX_ATTEMPTS; i++) {
    // 1) 优先数据库侧 pg_net 通道（已验证可达研招网等国内站点）
    try {
      const rpc = await rpcFetch(u);
      if (rpc.status >= 200 && rpc.status < 300 && rpc.content) return rpc.content;
      lastErr = new Error(classifyFetchErr(rpc.error || `HTTP ${rpc.status}`, 'RPC'));
    } catch (e) {
      lastErr = new Error(classifyFetchErr(e, 'RPC'));
    }
    // 2) 回退 Deno 直连（保留 AbortController 超时与指数退避）
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
      clearTimeout(timer);
      if (r.ok) return await withTimeout(r.text(), FETCH_TIMEOUT_MS, '页面正文读取');
      lastErr = new Error(`直连 HTTP ${r.status}`);
    } catch (e) {
      lastErr = new Error(classifyFetchErr(e, '直连'));
    } finally {
      clearTimeout(timer);
    }
    if (i < MAX_ATTEMPTS - 1) await sleep(SLEEP_MS * (i + 1) * 3); // 指数退避
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

interface SourceRow {
  id: string;
  school_id: string | null;
  college_id: string | null;
  label: string;
  method: string;
  url: string;
  selector: string;
  status: string;
}

Deno.serve(async (req: Request) => {
  const startedAt = new Date().toISOString();
  const batchStart = Date.now();

  const secret = Deno.env.get('MANAGEMENT_SECRET') ?? '';
  if (secret) {
    const provided = req.headers.get('x-management-secret') ?? '';
    if (provided !== secret) {
      return Response.json({ ok: false, error: '未授权：请在请求头携带正确的 x-management-secret' }, { status: 401 });
    }
  }

  let collected = 0, inserted = 0, skipped = 0, sourcesOk = 0, sourcesFailed = 0, sourcesSkipped = 0;
  const errors: string[] = [];
  let runId = '';
  let runFinished = false;

  // 终态落库：开始先建 running 行，结束/异常 PATCH 同一行；写入失败重试一次并把错误带回返回，不再静默吞掉。
  // runFinished 保证正常 / 异常 / 超时路径只 PATCH 一次终态，不重复写库。
  const finishRun = async (status: 'running' | 'success' | 'partial' | 'failed', message: string, count: number) => {
    if (!runId || runFinished) return;
    runFinished = true;
    const patch = {
      finished_at: new Date().toISOString(),
      status,
      item_count: count,
      error: message.slice(0, 2000),
    };
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await restPatchRun(runId, patch);
        return;
      } catch (e) {
        lastErr = e;
        console.error('批次终态写入失败（尝试 ' + (attempt + 1) + '）：', e);
        if (attempt === 0) await sleep(200);
      }
    }
    errors.push(`批次记录终态写入失败: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
  };

  try {
    if (!SUPA_URL || !SERVICE) throw new Error('后端环境变量缺失：SUPABASE_URL / SERVICE_ROLE_KEY');

    // 批次开始即落 running 记录：即使后续被运行时终止，库内也能看到未完成批次，而非记录缺失。
    try {
      runId = await restInsertRun({
        started_at: startedAt,
        finished_at: null,
        source: 'school-notices',
        item_count: 0,
        status: 'running',
        error: '',
      });
    } catch (e) {
      const msg = `批次 running 记录写入失败: ${e instanceof Error ? e.message : String(e)}`;
      errors.push(msg);
      return Response.json({ ok: false, error: msg, errors }, { status: 500 });
    }

    let sources: SourceRow[] = [];
    try {
      sources = await restGet('admission_sources', 'id,school_id,college_id,label,method,url,selector,status', "status=eq.active");
    } catch (e) {
      // 0018 尚未执行时表不存在：框架不崩，记失败并退出，待迁移落地后接入。
      const msg = `读取来源登记表失败（需先执行迁移 0017/0018）: ${e instanceof Error ? e.message : String(e)}`;
      errors.push(msg);
      await finishRun('failed', msg, collected);
      return Response.json({ ok: false, error: msg }, { status: 500 });
    }

    // 批次开始一次性读取现有通知用于去重 / 指纹比对；不在每个来源循环内重复拉全表。
    let existing: Record<string, unknown>[] = [];
    try { existing = await restGet('admission_school_notices', 'id,url,content_hash'); } catch { existing = []; }
    const existingByUrl = new Map(existing.map((r) => [String(r.url), r]));

    // 跨来源 URL 去重：同一链接（含跨校引用的外站导航页）只入库一次，避免撞 url 唯一约束
    const seenUrl = new Set<string>();
    for (const r of existing) seenUrl.add(String(r.url));

    let budgetExhausted = false;
    for (const src of sources) {
      // 墙钟预算检查：超限后剩余来源不再硬跑，标记为预算内未处理并主动收尾写终态。
      if (!budgetExhausted && Date.now() - batchStart > BUDGET_MS) {
        budgetExhausted = true;
        errors.push(`批次墙钟预算 ${BUDGET_MS}ms 内未处理全部来源`);
      }
      if (budgetExhausted) {
        sourcesSkipped++;
        try {
          await restPatch('admission_sources', src.id, {
            last_checked_at: new Date().toISOString(),
            last_status: 'skipped-budget',
            error: '批次墙钟预算内未处理，等待下一批次',
            updated_at: new Date().toISOString(),
          });
        } catch { /* 来源记录更新失败不阻断收尾 */ }
        continue;
      }
      try {
        if (src.method === 'manual-only' || !src.url) {
          // 暂不自动采集：保持人工核验入口，不伪造成功
          await restPatch('admission_sources', src.id, { last_checked_at: new Date().toISOString(), last_status: 'manual-only', error: '' });
          continue;
        }

        const html = await getHtml(src.url);
        let items: NoticeItem[] = [];
        if (src.method === 'rss') {
          items = parseRss(html, src.url);
        } else if (src.method === 'api') {
          // 公开接口适配点：不同站点 JSON schema 差异大，按来源在来源表配置后单独解析；
          // 未配置解析规则前记 manual-only，不臆造字段。
          await restPatch('admission_sources', src.id, { last_checked_at: new Date().toISOString(), last_status: 'manual-only', error: 'api 解析规则待配置' });
          continue;
        } else if (src.method === 'page-watch') {
          // 页面更新检测：仅比对整页指纹/标题链接变化，不保证正文解析入库；
          // 待页面指纹列与变化判定规则落地后再启用，当前不误采为 HTML 通知。
          await restPatch('admission_sources', src.id, { last_checked_at: new Date().toISOString(), last_status: 'page-watch', error: '页面更新检测规则待落地' });
          continue;
        } else {
          items = parseHtml(src.url, html, src.selector);
        }

        collected += items.length;
        let added = 0;

        for (const it of items) {
          const id = hashId('notice', src.school_id, it.url);
          const hash = contentHash(it.title, it.url, it.category, it.summary);
          const prev = existingByUrl.get(it.url);
          if (seenUrl.has(it.url)) { skipped++; continue; }
          if (prev && String(prev.content_hash) === hash) { skipped++; continue; }
          try {
            if (prev) {
              // 已存在（按 url 命中唯一约束）：走 PATCH 更新可变字段，保留既有 school_id / college_id 归属，
              // 不再按主键 upsert，避免与 url 唯一约束冲突产生 409（23505 重复 url）。
              await restPatch('admission_school_notices', String(prev.id), {
                title: it.title,
                category: it.category,
                summary: it.summary,
                publish_date: it.publish_date,
                data_year: it.data_year,
                source_site: new URL(src.url).hostname,
                status: it.review ? '待审核' : '待核验',
                content_hash: hash,
                fetched_at: new Date().toISOString(),
              });
            } else {
              await restInsert('admission_school_notices', {
                id,
                school_id: nil(src.school_id),
                college_id: nil(src.college_id),
                major_id: nil(''),
                title: it.title,
                category: it.category,
                publish_date: it.publish_date,
                url: it.url,
                summary: it.summary,
                data_year: it.data_year,
                source_site: new URL(src.url).hostname,
                status: it.review ? '待审核' : '待核验',
                content_hash: hash,
                fetched_at: new Date().toISOString(),
              });
            }
            seenUrl.add(it.url);
            added++;
          } catch (e) {
            const em = e instanceof Error ? e.message : String(e);
            // 409 / 23505 重复 url：已被先前来源或并发写入，视为已存在，隔离为重复而非失败，不计入错误
            if (/409|23505|重复键|duplicate key/i.test(em)) {
              seenUrl.add(it.url);
              continue;
            }
            errors.push(`${src.label}: ${em}`);
          }
        }

        inserted += added;
        sourcesOk++;
        await restPatch('admission_sources', src.id, {
          last_checked_at: new Date().toISOString(),
          last_status: 'success',
          collected_count: added,
          error: '',
          updated_at: new Date().toISOString(),
        });
      } catch (e) {
        sourcesFailed++;
        const msg = `${src.label}: ${e instanceof Error ? e.message : String(e)}`;
        errors.push(msg);
        try {
          await restPatch('admission_sources', src.id, {
            last_checked_at: new Date().toISOString(),
            last_status: 'failed',
            error: String(e instanceof Error ? e.message : String(e)).slice(0, 300),
            updated_at: new Date().toISOString(),
          });
        } catch { /* 来源记录更新失败不阻断其余来源 */ }
      }
      await sleep(SLEEP_MS);
    }

    const status: 'success' | 'partial' = errors.length ? 'partial' : 'success';
    await finishRun(status, errors.join('; '), collected);

    return Response.json({
      ok: true,
      sources: sources.length,
      sourcesOk,
      sourcesFailed,
      sourcesSkipped,
      collected,
      inserted,
      skipped,
      errors,
      note: secret ? '' : '未配置 MANAGEMENT_SECRET：当前允许匿名调用，上线前请在环境变量中配置。',
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await finishRun('failed', message, collected);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
});
