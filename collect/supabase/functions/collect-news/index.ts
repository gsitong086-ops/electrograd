// Supabase Edge Function：首页时政热点定时采集（零外部依赖版）
// 与招生资讯分表管理：写入 public.hot_news，不写 admission_infos / admission_schools。
// 部署后由定时调度（或手动 invoke）触发。使用 service_role 写入，绕过 RLS。
//
// 环境变量（Supabase 平台自动注入）：
//   SUPABASE_URL                  项目地址（平台注入）
//   SUPABASE_SERVICE_ROLE_KEY      service_role 密钥（平台注入，仅后端使用）
//   MANAGEMENT_SECRET             （建议配置）调用方鉴权密钥；配置后请求须带
//                                 `x-management-secret: <secret>`，否则 401。
//
// 采集原则：
//   - 仅抓官方公开页面；摘要 / 日期取不到时留空，状态置「待核验」，不生成推测数据。
//   - 按 content_hash 比对，无变化的条目跳过；历史条目保留，不删除旧记录。
//   - 各来源错误隔离，某一来源失败不影响其余来源与已有数据。
//   - 政府网 / 新华社 / 人民网等站点结构与可达性需逐站验证后再接入；当前先接入已验证可达的研招网政策 / 教育政策栏目。

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ElectroGrad/0.1';
const SLEEP_MS = 300;

const SUPA_URL = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';

// 已验证可达的官方来源；后续逐站验证后可在此追加（每个来源独立 try/catch 隔离）
const SOURCES: { name: string; site: string; category: string; path: string; base: string }[] = [
  { name: '研招网政策', site: 'yz.chsi.com.cn', category: '政策资讯', path: '/kyzx/zcdh/', base: 'https://yz.chsi.com.cn' },
  { name: '研招网教育政策', site: 'yz.chsi.com.cn', category: '教育政策', path: '/kyzx/jybzc/', base: 'https://yz.chsi.com.cn' },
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

async function restGet(table: string, select: string): Promise<Record<string, unknown>[]> {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?select=${encodeURIComponent(select)}`, {
    headers: restHeaders(),
  });
  if (!r.ok) throw new Error(`${table} GET ${r.status}: ${await r.text()}`);
  return await r.json();
}

async function restUpsert(table: string, row: Record<string, unknown>, onConflict: string): Promise<void> {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}?on_conflict=${encodeURIComponent(onConflict)}`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'resolution=merge-duplicates,return=minimal' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`${table} UPSERT ${r.status}: ${await r.text()}`);
}

async function restInsert(table: string, row: Record<string, unknown>): Promise<void> {
  const r = await fetch(`${SUPA_URL}/rest/v1/${table}`, {
    method: 'POST',
    headers: restHeaders({ Prefer: 'return=minimal' }),
    body: JSON.stringify(row),
  });
  if (!r.ok) throw new Error(`${table} INSERT ${r.status}: ${await r.text()}`);
}

function parseDateFromHref(href: string): string {
  const m = href.match(/\/(\d{4})(\d{2})(\d{2})\//);
  if (!m) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function normUrl(base: string, href: string): string {
  if (!href) return '';
  if (href.startsWith('http')) return href;
  return base + (href.startsWith('/') ? href : '/' + href);
}

// 稳定短 id（djb2）
function hashId(...parts: string[]): string {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381;
  for (let i = 0; i < data.length; i++) h = ((h << 5) + h + data[i]) & 0x7fffffff;
  return h.toString(16).padStart(8, '0') + parts.length.toString(16);
}

// 内容指纹：标题 / 链接 / 类别任一变化即视为更新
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

const BAD_TITLE = /^(中心简介|网站宣传|广告|登录|注册|帮助中心|首页)$/;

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
      const r = await fetch(u, { headers: { 'User-Agent': UA } });
      if (r.ok) return await r.text();
      lastErr = new Error(`HTTP ${r.status}`);
    } catch (e) {
      lastErr = e;
    }
    await sleep(SLEEP_MS);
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
  content_hash: string;
  status: string;
}

async function collectSource(src: typeof SOURCES[number]): Promise<NewsRow[]> {
  const body = await getHtml(src.base + src.path);
  const items: NewsRow[] = [];
  const re = /<a[^>]*href="([^"]+\.html)"[^>]*>([\s\S]{2,80})<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const href = m[1];
    const title = cleanCell(m[2]);
    if (!title || title.length < 6 || BAD_TITLE.test(title)) continue;
    // 残留链接标签或纯锚点文本视为解析噪声，跳过
    if (/<a\s|\/a>/.test(title)) continue;
    const url = normUrl(src.base, href);
    const date = parseDateFromHref(href);
    items.push({
      id: hashId(url, src.category),
      title,
      summary: '', // 列表页无独立摘要，留空待核验，不编造
      category: src.category,
      publish_date: date || null,
      source: src.name,
      source_site: src.site,
      url,
      content_hash: contentHash(title, url, src.category),
      status: '待核验',
    });
  }
  return items;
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

  let collectedCount = 0;
  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  const errors: string[] = [];

  const finishRun = async (status: 'running' | 'success' | 'partial' | 'failed', message: string) => {
    try {
      await restInsert('hot_news_runs', {
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        source: 'yz.chsi.com.cn',
        collected: collectedCount,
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

    // 2) 各来源错误隔离采集
    const collected: NewsRow[] = [];
    const seenUrl = new Set<string>();
    for (const src of SOURCES) {
      try {
        const items = await collectSource(src);
        for (const it of items) {
          if (seenUrl.has(it.url)) continue;
          seenUrl.add(it.url);
          collected.push(it);
        }
      } catch (e) {
        errors.push(`${src.name}: ${e instanceof Error ? e.message : String(e)}`);
      }
      await sleep(SLEEP_MS);
    }
    collectedCount = collected.length;
    console.info(`collect-news: collected=${collectedCount} errors=${errors.length}`);

    // 3) 读取现有指纹，仅写入新增 / 内容变化的条目；历史条目保留不删
    let existing: Record<string, unknown>[] = [];
    try {
      existing = await restGet('hot_news', 'id,content_hash');
    } catch (e) {
      errors.push(`读取现有记录: ${e instanceof Error ? e.message : String(e)}`);
    }

    const existingHash = new Map<string, string>();
    for (const row of existing) existingHash.set(String(row.id), String(row.content_hash ?? ''));

    for (const item of collected) {
      const prev = existingHash.get(item.id);
      if (prev !== undefined && prev === item.content_hash) {
        skipped++;
        continue;
      }
      try {
        await restUpsert('hot_news', { ...item, fetched_at: new Date().toISOString() }, 'id');
        if (prev === undefined) inserted++;
        else updated++;
      } catch (e) {
        errors.push(e instanceof Error ? e.message : String(e));
      }
    }

    const status: 'success' | 'partial' = errors.length ? 'partial' : 'success';
    await finishRun(status, errors.join('; '));
    console.info(`collect-news: inserted=${inserted} updated=${updated} skipped=${skipped}`);

    return Response.json({
      ok: true,
      collected: collectedCount,
      inserted,
      updated,
      skipped,
      errors,
      note: secret ? '' : '未配置 MANAGEMENT_SECRET：当前允许匿名调用，上线前请在环境变量中配置。',
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    errors.push(message);
    await finishRun('failed', errors.join('; '));
    console.error('collect-news failed:', message);
    return Response.json({ ok: false, error: message, errors }, { status: 500 });
  }
});
