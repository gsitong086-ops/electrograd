// Supabase Edge Function：首页综合时政热点定时采集（零外部依赖版）
// 与招生资讯分表管理：写入 public.hot_news，不写 admission_infos / admission_schools。
// 部署后由定时调度（或手动 invoke）触发。使用 service_role 写入，绕过 RLS。
//
// 环境变量（Supabase 平台自动注入）：
//   SUPABASE_URL                  项目地址（平台注入）
//   SUPABASE_SERVICE_ROLE_KEY      service_role 密钥（平台注入，仅后端使用）
//   MANAGEMENT_SECRET              （建议配置）调用方鉴权密钥；配置后请求须带
//                                 `x-management-secret: <secret>`，否则 401。
//
// 采集原则：
//   - 仅抓官方公开页面；摘要 / 日期取不到时留空，状态置「待核验」，不生成推测数据。
//   - 去重综合 URL + 来源站内标识 source_id + 内容指纹 content_hash；历史条目保留，不删除旧记录。
//   - 各来源错误隔离：某一来源失败不影响其余来源与已有数据；失败来源单独记录批次错误。
//   - 无法稳定适配的来源不接入（见 COLLECTION_PLAN.md 未完成清单），不得假装采集成功。
//   - 本函数不 import 远程 npm 包；PostgREST 直连，避免离线部署启动阶段拒绝远程 specifier。

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ElectroGrad/0.1';
const SLEEP_MS = 300;
const FETCH_TIMEOUT_MS = 8000; // 单页抓取超时，避免某个源挂起拖垮整轮采集
// 内部 REST 调用统一超时兜底：PostgREST 连接挂起时 AbortController 到点中断，避免裸 fetch 无限等待。
const REST_TIMEOUT_MS = 10000;
const REST_MAX_RETRIES = 1;

const SUPA_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

// 分类口径（六类）：国内时政 / 国际时政 / 教育政策 / 科技动态 / 经济政策 / 考研政策
// parser 决定日期与条目结构的解析方式；每源独立 try/catch 隔离。
interface NewsSource {
  key: string;
  name: string;
  site: string;
  category: string;
  base: string;
  path: string;
  parser: 'chsi' | 'gov' | 'people' | 'moe' | 'cas';
}

const SOURCES: NewsSource[] = [
  { key: 'chsi-zcdh', name: '研招网政策', site: 'yz.chsi.com.cn', category: '考研政策', base: 'https://yz.chsi.com.cn', path: '/kyzx/zcdh/', parser: 'chsi' },
  { key: 'chsi-jybzc', name: '研招网教育政策', site: 'yz.chsi.com.cn', category: '教育政策', base: 'https://yz.chsi.com.cn', path: '/kyzx/jybzc/', parser: 'chsi' },
  { key: 'gov-zhengce', name: '中国政府网政策', site: 'gov.cn', category: '国内时政', base: 'https://www.gov.cn', path: '/zhengce/', parser: 'gov' },
  { key: 'people-world', name: '人民网国际', site: 'world.people.com.cn', category: '国际时政', base: 'http://world.people.com.cn', path: '/', parser: 'people' },
  { key: 'people-edu', name: '人民网教育', site: 'edu.people.com.cn', category: '教育政策', base: 'http://edu.people.com.cn', path: '/', parser: 'people' },
  { key: 'people-finance', name: '人民网经济', site: 'finance.people.com.cn', category: '经济政策', base: 'http://finance.people.com.cn', path: '/', parser: 'people' },
  { key: 'moe-xwfb', name: '教育部新闻', site: 'moe.gov.cn', category: '教育政策', base: 'https://www.moe.gov.cn', path: '/jyb_xwfb/', parser: 'moe' },
  { key: 'cas-news', name: '中科院动态', site: 'cas.cn', category: '科技动态', base: 'https://www.cas.cn', path: '/', parser: 'cas' },
];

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

async function restUpsert(table: string, row: Record<string, unknown>, onConflict: string): Promise<void> {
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

function normUrl(base: string, path: string, href: string): string {
  if (!href) return '';
  return new URL(href, base + path).href;
}

// 栏目页混有导航 / 栏目入口链接，只保留真实新闻条目链接
function acceptLink(parser: NewsSource['parser'], href: string): boolean {
  if (parser === 'people') return /\/n1\/\d{4}\//.test(href);
  if (parser === 'moe') return /\/t20\d{6}_/.test(href) && !/\/jyb_sy\//.test(href);
  if (parser === 'cas') return /\/t20\d{6}_/.test(href);
  if (parser === 'chsi') return /\/\d{8}\//.test(href);
  if (parser === 'gov') return /\/content\//.test(href);
  return true;
}

// 从 href 提取站内文章标识（文件名 / 文章号），作为去重依据之一
function sourceIdOf(href: string, url: string): string {
  const m = href.match(/\/([^\/#?]+)(?:\.html?|\.htm)?(?:#|$)/);
  if (m && m[1]) return m[1].replace(/\.(html?|htm)$/, '');
  const tail = url.split('/').pop() ?? '';
  return tail.replace(/\.(html?|htm)/, '');
}

// 稳定短 id（djb2）
function hashId(...parts: string[]): string {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381;
  for (let i = 0; i < data.length; i++) h = ((h << 5) + h + data[i]) & 0x7fffffff;
  return h.toString(16).padStart(8, '0') + parts.length.toString(16);
}

// 内容指纹：标题 / 链接 / 类别 / 摘要任一变化即视为更新
function contentHash(...parts: string[]): string {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381;
  let h2 = 52711;
  for (let i = 0; i < data.length; i++) {
    h = ((h << 5) + h + data[i]) & 0x7fffffff;
    h2 = ((h2 << 6) + h2 + data[i]) & 0x7fffffff;
  }
  return h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

const BAD_TITLE = /^(中心简介|网站宣传|广告|登录|注册|帮助中心|首页|Français|English|中文版)$/;

// 热点相关性判定：考研政治 / 国家政策 / 时政 / 教育科技政策为 keep；文体娱乐营销 drop；语义词不足 review（待审核）。
// drop 不入库；review 入库但 status=待审核，前端默认隐藏待人工核对。
const DROP_NEWS_RE = /(晚会|音乐会|合唱团|交响乐|演唱会|综艺|电影|电视剧|影视|明星|粉丝|首映|颁奖典礼|颁奖礼|球赛|体育比赛|篮球赛|足球赛|嘉年华|文艺汇演|艺术展演|文艺演出|歌友会|粉丝节|商业演出|选秀|歌舞|影讯|影展|签售|代言|促销|打折|广告推广|展销会)/;
const KEEP_NEWS_RE = /(会议|讲话|指示|政策|意见|通知|办法|规定|规划|纲要|战略|决定|方案|改革|部署|召开|印发|全会|人大|政协|党中央|国务院|教育部|发改委|科技|科学|科研|研究|研发|研制|发现|揭示|解析|团队|技术|标准|成果|平台|上线|攻关|自主|原创|机制|论文|专利|应用|转化|教育|学生|学校|课堂|高校|大学|中小学|人才|毕业生|就业|招生|考试|考研|研究生|法治|立法|法律|条例|草案|审议|外交|关系|访问|代表团|国际|合作|成就|进展|经济|产业|发展|建设|推进|落实|体系|民生|答记者问|负责人|新闻发布|公告|高质量发展|新质生产力|科技创新|对外开放|国际标准|实验室|工程|项目)/;

function classifyNewsRelevance(title: string): 'drop' | 'review' | 'keep' {
  const t = String(title || '').trim();
  if (!t) return 'drop';
  if (DROP_NEWS_RE.test(t)) return 'drop';
  if (KEEP_NEWS_RE.test(t)) return 'keep';
  return 'review';
}

function cleanCell(s: string): string {
  return s
    .replace(/<[^>]+>/g, '')
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

async function getHtml(u: string): Promise<string> {
  let lastErr: unknown = null;
  for (let i = 0; i < 2; i++) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
      const r = await fetch(u, { headers: { 'User-Agent': UA }, signal: ctrl.signal });
      clearTimeout(timer);
      if (r.ok) return await r.text();
      lastErr = new Error(`HTTP ${r.status}`);
    } catch (e) {
      lastErr = e;
    }
    // 指数退避：300ms → 900ms，避免对目标站点高频连续请求
    await sleep(SLEEP_MS * (i + 1) * 3);
  }
  throw lastErr instanceof Error ? lastErr : new Error(String(lastErr));
}

interface NewsRow {
  id: string;
  title: string;
  summary: string;
  category: string;
  publish_date: string | null;
  source: string;
  source_site: string;
  url: string;
  source_id: string;
  content_hash: string;
  status: string;
}

function dateFromHref(parser: NewsSource['parser'], href: string): string | null {
  let m: RegExpMatchArray | null;
  if (parser === 'chsi') {
    m = href.match(/\/(\d{4})(\d{2})(\d{2})\//);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  }
  if (parser === 'people') {
    m = href.match(/\/n1\/(\d{4})\/(\d{2})(\d{2})\//);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  }
  if (parser === 'moe' || parser === 'cas') {
    m = href.match(/t(\d{4})(\d{2})(\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}` : null;
  }
  return null; // gov 日期在兄弟 <span>，单独解析
}

// 通用 <a> 链接条目提取（chsi / people / moe）
function parseAnchorItems(body: string, src: NewsSource): NewsRow[] {
  const items: NewsRow[] = [];
  const re = /<a[^>]*href="([^"]+\.s?html?)"[^>]*>([\s\S]{2,120})<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const href = m[1];
    const title = cleanCell(m[2]);
    if (!title || title.length < 6 || BAD_TITLE.test(title)) continue;
    if (/<a\s|\/a>/.test(title)) continue;
    if (!acceptLink(src.parser, href)) continue;
    const rel = classifyNewsRelevance(title);
    if (rel === 'drop') continue;
    const url = normUrl(src.base, src.path, href);
    const sid = sourceIdOf(href, url);
    items.push({
      id: hashId(url, src.category),
      title,
      summary: '', // 列表页无独立摘要，留空待核验，不编造
      category: src.category,
      publish_date: dateFromHref(src.parser, href),
      source: src.name,
      source_site: src.site,
      url,
      source_id: sid,
      content_hash: contentHash(title, url, src.category),
      status: rel === 'review' ? '待审核' : '待核验',
    });
  }
  return items;
}

// 中国政府网：<li><a href>标题</a><span>YYYY-MM-DD</span></li>
function parseGovItems(body: string, src: NewsSource): NewsRow[] {
  const items: NewsRow[] = [];
  const re = /<li>\s*<a[^>]*href="([^"]+\.htm[l]?)"[^>]*>([\s\S]{2,120})<\/a>\s*<span>\s*(\d{4}-\d{2}-\d{2})\s*<\/span>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const href = m[1];
    const title = cleanCell(m[2]);
    const date = m[3];
    if (!title || title.length < 6 || BAD_TITLE.test(title)) continue;
    if (!acceptLink('gov', href)) continue;
    const rel = classifyNewsRelevance(title);
    if (rel === 'drop') continue;
    const url = normUrl(src.base, src.path, href);
    items.push({
      id: hashId(url, src.category),
      title,
      summary: '',
      category: src.category,
      publish_date: date || null,
      source: src.name,
      source_site: src.site,
      url,
      source_id: sourceIdOf(href, url),
      content_hash: contentHash(title, url, src.category),
      status: rel === 'review' ? '待审核' : '待核验',
    });
  }
  return items;
}

async function collectSource(src: NewsSource): Promise<NewsRow[]> {
  const body = await getHtml(src.base + src.path);
  return src.parser === 'gov' ? parseGovItems(body, src) : parseAnchorItems(body, src);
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

  const errors: string[] = [];
  const perSource: { source: string; collected: number; inserted: number; updated: number; skipped: number; status: string; error: string }[] = [];

  const finishSourceRun = async (
    source: string,
    collected: number,
    inserted: number,
    updated: number,
    skipped: number,
    status: 'success' | 'partial' | 'failed',
    message: string
  ) => {
    try {
      await restInsert('hot_news_runs', {
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        source,
        collected,
        inserted,
        updated,
        skipped,
        status,
        error: message,
      });
    } catch (e) {
      console.error('时政批次记录写入失败：', e);
    }
  };

  try {
    if (!SUPA_URL || !SERVICE) throw new Error('后端环境变量缺失：SUPABASE_URL / SERVICE_ROLE_KEY');

    // 2) 读取现有指纹（按 id 比对）；历史条目保留不删
    let existing: Record<string, unknown>[] = [];
    try {
      existing = await restGet('hot_news', 'id,content_hash,source_id,url');
    } catch (e) {
      errors.push(`读取现有记录: ${e instanceof Error ? e.message : String(e)}`);
    }
    const existingHash = new Map<string, string>();
    const existingByUrl = new Map<string, Record<string, unknown>>();
    for (const row of existing) {
      existingHash.set(String(row.id), String(row.content_hash ?? ''));
      if (String(row.url ?? '')) existingByUrl.set(String(row.url), row);
    }

    let totalCollected = 0;
    let totalInserted = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;

    // 3) 各来源独立采集、独立错误隔离、独立批次记录
    for (const src of SOURCES) {
      let collected = 0;
      let inserted = 0;
      let updated = 0;
      let skipped = 0;
      let sourceErr = '';
      try {
        const items = await collectSource(src);
        collected = items.length;
        totalCollected += collected;

        // 跨来源、跨批次按 URL 去重：同一链接收敛到同一行，避免跨类别/跨源重复入库
        const seenUrl = new Set<string>(existing.map((r) => String(r.url ?? '')));
        for (const item of items) {
          if (!item.url || seenUrl.has(item.url)) continue;
          seenUrl.add(item.url);

          const prevRow = existingByUrl.get(item.url);
          const prevId = prevRow ? String(prevRow.id) : item.id;
          const prevHash = prevRow ? String(prevRow.content_hash ?? '') : existingHash.get(item.id);
          if (prevHash !== undefined && prevHash === item.content_hash) {
            skipped++;
            continue;
          }
          try {
            await restUpsert('hot_news', { ...item, id: prevId, fetched_at: new Date().toISOString() }, 'id');
            if (prevRow === undefined) inserted++;
            else updated++;
          } catch (e) {
            sourceErr = e instanceof Error ? e.message : String(e);
            errors.push(`${src.name}: ${sourceErr}`);
          }
        }
      } catch (e) {
        sourceErr = e instanceof Error ? e.message : String(e);
        errors.push(`${src.name}: ${sourceErr}`);
      }

      totalInserted += inserted;
      totalUpdated += updated;
      totalSkipped += skipped;

      const status: 'success' | 'partial' = sourceErr ? 'failed' : 'success';
      perSource.push({ source: src.name, collected, inserted, updated, skipped, status, error: sourceErr });
      await finishSourceRun(src.name, collected, inserted, updated, skipped, sourceErr ? 'failed' : 'success', sourceErr);

      console.info(`collect-news [${src.name}] collected=${collected} inserted=${inserted} updated=${updated} skipped=${skipped}${sourceErr ? ' err=' + sourceErr : ''}`);
      await sleep(SLEEP_MS);
    }

    const overallStatus: 'success' | 'partial' = errors.length ? 'partial' : 'success';
    console.info(`collect-news: collected=${totalCollected} inserted=${totalInserted} updated=${totalUpdated} skipped=${totalSkipped} errors=${errors.length}`);

    return Response.json({
      ok: true,
      collected: totalCollected,
      inserted: totalInserted,
      updated: totalUpdated,
      skipped: totalSkipped,
      perSource,
      errors,
      note: secret ? '' : '未配置 MANAGEMENT_SECRET：当前允许匿名调用，上线前请在环境变量中配置。',
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    errors.push(message);
    await finishSourceRun('collect-news', 0, 0, 0, 0, 'failed', message);
    console.error('collect-news failed:', message);
    return Response.json({ ok: false, error: message, errors }, { status: 500 });
  }
});
