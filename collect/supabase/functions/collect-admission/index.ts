// Supabase Edge Function：研招网公开栏目定时采集入库（零外部依赖版）
// 部署后由定时调度（或手动 invoke）触发。使用 service_role 写入，绕过 RLS。
//
// 环境变量（Supabase 平台自动注入 SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY）：
//   SUPABASE_URL                  项目地址（平台注入）
//   SUPABASE_SERVICE_ROLE_KEY      service_role 密钥（平台注入，仅后端使用）
//   MANAGEMENT_SECRET             （建议配置）调用方鉴权密钥；配置后请求须带
//                                 `x-management-secret: <secret>`，否则 401。
//
// 说明：本版本不 import 任何远程 npm 包，全部数据访问走 PostgREST 的 fetch，
// 以兼容离线（--no-remote）函数运行时，避免启动阶段远程依赖解析失败。
//
// 采集原则：
//   - 仅抓官方公开页面；取不到的字段留空，状态置「待核验」，不生成推测数据。
//   - 按 content_hash 比对，无变化的条目跳过，减少写入并便于前端判断更新。
//   - 栏目 / 国家线任一失败隔离，不影响其余；批次结果写入 collection_runs。
//   - 院校库全量名单与逐校目录 / 分数线 / 报录比多为前端动态加载或反爬，
//     本函数不做逐校深抓（见 COLLECTION_PLAN.md），逐校信息以官方公示为准。

const BASE = 'https://yz.chsi.com.cn';
const SOURCE_NAME = '研招网';
const SOURCE_SITE = 'yz.chsi.com.cn';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ElectroGrad/0.1';

// 校名 → 省份（仅收录已逐校核对、与教育部公开省份口径一致的院校；未收录院校留空待核验，不凭校名猜测）。
// 该映射用于派生院校候选时回填地区；已存在的非空地区不会被覆盖。
const SCHOOL_REGION: Record<string, string> = {
  '上海交通大学': '上海', '上海海洋大学': '上海', '东南大学': '江苏', '中国人民大学': '北京',
  '中国劳动关系学院': '北京', '中国民航大学': '天津', '中国矿业大学': '江苏', '云南大学': '云南',
  '兰州大学': '甘肃', '北京大学': '北京', '北京邮电大学': '北京', '华侨大学': '福建',
  '南京理工大学': '江苏', '厦门大学': '福建', '哈尔滨工业大学': '黑龙江', '哈尔滨理工大学': '黑龙江',
  '嘉兴大学': '浙江', '四川大学': '四川', '大理大学': '云南', '宁夏大学': '宁夏',
  '山东大学': '山东', '成都信息工程大学': '四川', '武汉大学': '湖北', '河南大学': '河南',
  '河南理工大学': '河南', '浙江大学': '浙江', '浙江理工大学': '浙江', '清华大学': '北京',
  '湖北文理学院': '湖北', '湖南大学': '湖南', '电子科技大学': '四川', '莆田学院': '福建',
  '西北民族大学': '甘肃', '西安交通大学': '陕西', '西安工程大学': '陕西', '辽宁科技大学': '辽宁',
  '郑州大学': '河南', '重庆大学': '重庆', '长安大学': '陕西', '集美大学': '福建', '青海大学': '青海',
};

// 一期稳定静态栏目
const SECTIONS = [
  { type: '招生简章', path: '/kyzx/zsjz/' },
  { type: '政策资讯', path: '/kyzx/zcdh/' },
  { type: '政策资讯', path: '/kyzx/jybzc/' },
  { type: '复试通知', path: '/yztj/' },
];

// 国家线：2026 年复试初试成绩基本要求，作为参考；2027 国家线公布后需更新此地址
const NATIONAL_URL = 'https://yz.chsi.com.cn/kyzx/kp/202602/20260228/2293449093.html';
const NATIONAL_DATE = '2026-02-28';

// 栏目之间的礼貌限速（毫秒），避免对站点造成压力
const SLEEP_MS = 300;
// 单源取数超时（毫秒），与 collect-news / collect-school-notices 对齐；避免目标站点挂起导致函数被平台中断
const FETCH_TIMEOUT_MS = 8000;
const MAX_RETRIES = 2;
// 内部 REST / RPC 调用统一超时兜底：PostgREST 连接挂起时 AbortController 到点中断，
// 避免裸 fetch 无限等待导致批次永久 running；有限重试 1 次后隔离到错误记录。
const REST_TIMEOUT_MS = 10000;
const REST_MAX_RETRIES = 1;

const SUPA_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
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

async function restGet(table: string, select: string): Promise<Record<string, unknown>[]> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/${table}?select=${encodeURIComponent(select)}`, {
    headers: restHeaders(),
  });
  if (!r.ok) throw new Error(`${table} GET ${r.status}: ${await r.text()}`);
  return await r.json();
}

async function restUpsert(
  table: string,
  row: Record<string, unknown>,
  onConflict: string
): Promise<void> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`${table} UPSERT ${r.status}: ${await r.text()}`);
}

async function restInsert(table: string, row: Record<string, unknown>): Promise<void> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'return=minimal' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`${table} INSERT ${r.status}: ${await r.text()}`);
}

// 批次 running 行：开始即落库并回读 run_id，供结束 / 异常时 PATCH 同一行终态。
// 与 collect-school-notices 口径一致：即使后续被运行时终止，库内也能看到未完成批次，而非记录缺失。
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

// 按 run_id PATCH 批次终态（collection_runs 主键为 run_id，非 id）。
async function restPatchRun(runId: string, patch: Record<string, unknown>): Promise<void> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/collection_runs?run_id=eq.${encodeURIComponent(runId)}`, {
    method: 'PATCH',
    headers: restHeaders({ Prefer: 'return=minimal' }),
    body: JSON.stringify(patch),
  });
  if (!r.ok) throw new Error(`collection_runs PATCH ${r.status}: ${await r.text()}`);
}

function parseDateFromHref(href: string): string {
  const m = href.match(/\/(\d{4})(\d{2})(\d{2})\//);
  if (!m) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
}

// 招生届别（入学年份 YYYY）后端推断（阶段七口径）：
//   - 标题在“招生/硕士/研究生/研考/考研/简章/统考”语境下出现显式年份，取该年份（确定口径）；
//   - 标题无显式年份时，届别存疑，不凭发布日期回填入学年份，返回空串，由前端归“待核验”；
//   - 仅记录归档依据年份，不据此断言为本届；28 届 = 2028 级，由前端按 data_year 判定。
function inferAdmissionYear(title: string, _dateStr: string): string {
  const t = String(title || '');
  const near = /招生|硕士|研究生|研考|考研|简章|统考/.test(t);
  const m = t.match(/20\d{2}/);
  if (m && near) return m[0];
  return '';
}

function normUrl(href: string): string {
  if (!href) return '';
  if (href.startsWith('http')) return href;
  return BASE + (href.startsWith('/') ? href : '/' + href);
}

// 稳定短 id（djb2）
function hashId(...parts: string[]): string {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381;
  for (let i = 0; i < data.length; i++) h = ((h << 5) + h + data[i]) & 0x7fffffff;
  return h.toString(16).padStart(8, '0') + parts.length.toString(16);
}

// 内容指纹：标题 / 链接 / 备注 / 类型任一变化即视为更新
function contentHash(...parts: string[]): string {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381;
  for (let i = 0; i < data.length; i++) h = ((h << 5) + h + data[i]) & 0x7fffffff;
  let h2 = 52711;
  for (let i = 0; i < data.length; i++) h2 = ((h2 << 6) + h2 + data[i]) & 0x7fffffff;
  return h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

const BAD_TITLE = /^(中心简介|网站宣传|广告|登录|注册|帮助中心)$/;

function extractSchoolName(title: string): string {
  const t = String(title || '').replace(/20\d{2}年?/g, '');
  const m = t.match(/^(.+?(?:大学|学院|学校|研究院))/);
  return m ? m[1].trim() : '';
}

function cleanCell(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 数据库侧出网 RPC（0020 迁移）：经 pg_net 取页面，绕开 Deno 运行时到部分国内站点的受限链路。
// 数据库服务器与目标站 DNS/TLS 正常，仅响应偏慢，故 p_timeout 给到 15s。
async function rpcFetch(u: string): Promise<{ status: number; content: string; error: string }> {
  const r = await restFetch(`${SUPA_URL}/rest/v1/rpc/eg_fetch_html`, {
    method: 'POST',
    headers: restHeaders(),
    body: JSON.stringify({ p_url: u, p_timeout: 15000 }),
  });
  if (!r.ok) return { status: r.status, content: '', error: `RPC HTTP ${r.status}` };
  const j = await r.json();
  return {
    status: Number(j?.status_code ?? 0),
    content: String(j?.content ?? ''),
    error: String(j?.error_msg ?? ''),
  };
}

async function getHtml(u: string): Promise<string> {
  let lastErr: unknown;
  for (let i = 0; i <= MAX_RETRIES; i++) {
    // 1) 优先数据库侧 pg_net 通道（已验证可达研招网）
    try {
      const rpc = await rpcFetch(u);
      if (rpc.status >= 200 && rpc.status < 300 && rpc.content) return rpc.content;
      lastErr = new Error(`RPC ${rpc.status}: ${rpc.error}`);
    } catch (e) {
      lastErr = e;
    }
    // 2) 回退 Deno 直连（保留原 AbortController 超时与退避）
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
      clearTimeout(timer);
      if (r.ok) return await r.text();
      lastErr = new Error(`HTTP ${r.status}`);
    } catch (e) {
      lastErr = e;
    } finally {
      clearTimeout(timer);
    }
    if (i < MAX_RETRIES) await sleep(SLEEP_MS * (i + 1) * 3); // 指数退避
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

interface InfoRow {
  id: string;
  title: string;
  type: string;
  publish_date: string | null;
  source: string;
  url: string;
  status: string;
  note: string;
  source_site: string;
  content_hash: string;
  data_year: string;
}

async function collectSection(section: { type: string; path: string }): Promise<InfoRow[]> {
  const body = await getHtml(BASE + section.path);
  const items: InfoRow[] = [];
  const re = /<a[^>]*href="([^"]+\.html)"[^>]*>([\s\S]{2,80})<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const href = m[1];
    let title = cleanCell(m[2]);
    if (!title || title.length < 6 || BAD_TITLE.test(title)) continue;
    // 残留链接标签或纯锚点文本视为解析噪声，跳过
    if (/<a\s|\/a>/.test(title)) continue;
    const url = normUrl(href);
    // 国家线总览页已由 collectNationalLine 按学科门类派生，栏目列表不再重复抓取其泛化条目
    if (url === NATIONAL_URL) continue;
    const date = parseDateFromHref(href);
    items.push({
      id: hashId(url, section.type),
      title,
      type: section.type,
      publish_date: date || null,
      source: SOURCE_NAME,
      url,
      status: '待核验',
      note: '',
      source_site: SOURCE_SITE,
      content_hash: contentHash(title, url, '', section.type),
      data_year: inferAdmissionYear(title, date),
    });
  }
  return items;
}

// 解析国家线静态表格，按学科门类聚合为「分数线」条目；分数取自官方页面，不推测
async function collectNationalLine(): Promise<InfoRow[]> {
  let body: string;
  try {
    body = await getHtml(NATIONAL_URL);
  } catch (e) {
    throw new Error(`国家线页面: ${e instanceof Error ? e.message : String(e)}`);
  }
  const ti = body.indexOf('<table');
  if (ti < 0) return [];
  const table = body.slice(ti, body.indexOf('</table>', ti) + 8);
  const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map((r) => r[0]);

  const byCat = new Map<string, { subjects: string[] }>();
  let current = '';
  for (const r of rows) {
    const cells = [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map((c) => cleanCell(c[1]));
    if (cells.length < 7) continue;
    const catMatch = cells[0].match(/\[\d{2}\]/);
    let cat = '';
    let subject = '';
    let a: string[] = [];
    let b: string[] = [];
    if (catMatch) {
      current = cells[0];
      cat = current;
      subject = cells[1];
      a = cells.slice(2, 5);
      b = cells.slice(5, 8);
    } else {
      cat = current;
      subject = cells[0];
      a = cells.slice(1, 4);
      b = cells.slice(4, 7);
    }
    if (!cat || !a[0] || !b[0]) continue;
    if (!byCat.has(cat)) byCat.set(cat, { subjects: [] });
    byCat.get(cat)!.subjects.push(
      `${subject}｜A类 总分${a[0]} 单科${a[1]}/${a[2]}；B类 总分${b[0]} 单科${b[1]}/${b[2]}`
    );
  }

  const out: InfoRow[] = [];
  for (const [cat, val] of byCat) {
    const note = val.subjects.join('；');
    out.push({
      id: hashId('national', cat),
      title: `2026国家线（参考）· ${cat}`,
      type: '分数线',
      publish_date: NATIONAL_DATE,
      source: SOURCE_NAME,
      url: NATIONAL_URL,
      status: '已发布',
      note,
      source_site: SOURCE_SITE,
      content_hash: contentHash(cat, NATIONAL_URL, note),
      data_year: NATIONAL_DATE.slice(0, 4),
    });
  }
  return out;
}

Deno.serve(async (req: Request) => {
  const startedAt = new Date().toISOString();

  // 1) 鉴权：配置了 MANAGEMENT_SECRET 才强制校验，避免首次部署被自己挡在门外
  const secret = Deno.env.get('MANAGEMENT_SECRET') ?? '';
  if (secret) {
    const provided = req.headers.get('x-management-secret') ?? '';
    if (provided !== secret) {
      return Response.json(
        { ok: false, error: '未授权：请在请求头携带正确的 x-management-secret' },
        { status: 401 }
      );
    }
  }

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let schoolCount = 0;
  const errors: string[] = [];
  let runId = '';
  let runFinished = false;

  // 终态 PATCH 回同一批次行；重试 2 次后仍失败则把错误推入 errors 并在响应中暴露，不再静默吞掉。
  // runFinished 保证正常 / 异常路径只 PATCH 一次终态。
  const finishRun = async (status: 'running' | 'success' | 'partial' | 'failed', message: string) => {
    if (!runId || runFinished) return;
    runFinished = true;
    const patch = {
      finished_at: new Date().toISOString(),
      source: SOURCE_SITE,
      item_count: inserted + updated,
      status,
      error: message.slice(0, 2000),
    };
    let lastErr: unknown = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        await restPatchRun(runId, patch);
        return;
      } catch (e) {
        lastErr = e;
        console.error(`批次终态写入失败（第 ${attempt + 1} 次）：`, e);
        if (attempt === 0) await sleep(200);
      }
    }
    errors.push(`批次记录终态写入失败: ${lastErr instanceof Error ? lastErr.message : String(lastErr)}`);
  };

  try {
    if (!SUPA_URL || !SERVICE) throw new Error('后端环境变量缺失：SUPABASE_URL / SERVICE_ROLE_KEY');

    // 批次开始先落 running 行并回读 run_id；写入失败直接 500 返回，不留半行也不进入采集。
    try {
      runId = await restInsertRun({
        started_at: startedAt,
        finished_at: null,
        source: SOURCE_SITE,
        item_count: 0,
        status: 'running',
        error: '',
      });
    } catch (e) {
      const msg = `批次 running 记录写入失败: ${e instanceof Error ? e.message : String(e)}`;
      return Response.json({ ok: false, error: msg, errors: [msg] }, { status: 500 });
    }

    // 2) 采集各栏目（错误隔离）
    const collected: InfoRow[] = [];
    const seenUrl = new Set<string>();
    for (const section of SECTIONS) {
      try {
        const items = await collectSection(section);
        for (const it of items) {
          if (seenUrl.has(it.url)) continue;
          seenUrl.add(it.url);
          collected.push(it);
        }
      } catch (e) {
        errors.push(`${section.type}: ${e instanceof Error ? e.message : String(e)}`);
      }
      await sleep(SLEEP_MS);
    }

    // 3) 国家线（参考）
    try {
      const national = await collectNationalLine();
      for (const it of national) {
        const key = `${it.url}#${it.id}`;
        if (seenUrl.has(key)) continue;
        seenUrl.add(key);
        collected.push(it);
      }
    } catch (e) {
      errors.push(`国家线: ${e instanceof Error ? e.message : String(e)}`);
    }

    // 4) 读取现有记录（含完整快照字段），仅写入新增 / 内容变化的条目；
    //    内容变化时先把旧快照写入 admission_info_versions，保留历史版本，不静默覆盖。
    let existing: Record<string, unknown>[] = [];
    try {
      existing = await restGet(
        'admission_infos',
        'id,title,type,publish_date,source,url,status,note,source_site,content_hash,data_year'
      );
    } catch (e) {
      errors.push(`读取现有记录: ${e instanceof Error ? e.message : String(e)}`);
    }

    const existingRow = new Map<string, Record<string, unknown>>();
    for (const row of existing) existingRow.set(String(row.id), row);

    for (const item of collected) {
      const prev = existingRow.get(item.id);
      const prevHash = prev ? String(prev.content_hash ?? '') : undefined;
      if (prev !== undefined && prevHash === item.content_hash) {
        skipped++;
        continue;
      }
      // 已有条目且内容发生变化：先留存旧版本快照
      if (prev !== undefined) {
        try {
          await restInsert('admission_info_versions', {
            info_id: item.id,
            title: String(prev.title ?? ''),
            type: String(prev.type ?? ''),
            data_year: String(prev.data_year ?? ''),
            publish_date: prev.publish_date ?? null,
            source: String(prev.source ?? ''),
            url: String(prev.url ?? ''),
            status: String(prev.status ?? ''),
            note: String(prev.note ?? ''),
            source_site: String(prev.source_site ?? ''),
            snapshot: prev,
            content_hash: prevHash ?? '',
            change_reason: 'updated',
            captured_at: new Date().toISOString(),
          });
        } catch (e) {
          errors.push(`历史版本留存: ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      try {
        await restUpsert('admission_infos', { ...item, fetched_at: new Date().toISOString() }, 'id');
        if (prev === undefined) inserted++;
        else updated++;
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }

    // 5) 从简章条目派生院校候选；地区 / 专业 / 分数线 / 科目留空待核验，不推测
    //    先读现有院校，避免 upsert 把已有非空地区 / 状态覆盖为空。
    let existingSchools: Record<string, unknown>[] = [];
    try {
      existingSchools = await restGet('admission_schools', 'id,name,region,region_status');
    } catch (e) {
      errors.push(`读取现有院校: ${e instanceof Error ? e.message : String(e)}`);
    }
    const existingSchool = new Map<string, Record<string, unknown>>();
    for (const row of existingSchools) existingSchool.set(String(row.name), row);

    const schoolSeen = new Map<string, Record<string, unknown>>();
    for (const it of collected) {
      if (String(it.type) !== '招生简章') continue;
      const name = extractSchoolName(String(it.title || ''));
      if (!name || schoolSeen.has(name)) continue;
      const mappedRegion = SCHOOL_REGION[name] || '';
      schoolSeen.set(name, {
        id: hashId('school', name),
        name,
        region: mappedRegion,
        college: '',
        code: '',
        degree: '',
        major: '',
        research: '',
        quota: '',
        score_line: '',
        exam_subjects: '',
        data_year: it.data_year || '',
        tier_label: '',
        url: it.url,
        note: mappedRegion ? '自动提取自招生简章，地区按已核对映射回填；专业 / 分数线 / 科目待核验' : '自动提取自招生简章，地区 / 专业 / 分数线 / 科目待核验',
        source_site: SOURCE_SITE,
        fetched_at: new Date().toISOString(),
      });
    }
    for (const school of schoolSeen.values()) {
      const prev = existingSchool.get(String(school.name));
      const prevRegion = prev ? String(prev.region ?? '') : '';
      const body: Record<string, unknown> = { ...school };
      // 已有非空地区：保留原值，不覆盖；映射命中则写入映射地区与已核验状态
      if (prevRegion) {
        body.region = prevRegion;
        body.region_status = prev ? String(prev.region_status ?? '') : '已核验';
      } else if (String(school.region)) {
        body.region_status = '已核验';
      } else {
        body.region_status = '待核验';
      }
      try {
        await restUpsert('admission_schools', body, 'id');
        schoolCount++;
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }

    const status: 'success' | 'partial' = errors.length ? 'partial' : 'success';
    await finishRun(status, errors.join('; '));

    return Response.json({
      ok: true,
      collected: collected.length,
      inserted,
      updated,
      skipped,
      schools: schoolCount,
      errors,
      note: secret ? '' : '未配置 MANAGEMENT_SECRET：当前允许匿名调用，上线前请在环境变量中配置。',
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await finishRun('failed', message);
    return Response.json({ ok: false, error: message }, { status: 500 });
  }
});
