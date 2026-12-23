// Supabase Edge Function：研招网公开栏目定时采集入库
// 部署后由定时调度（或手动 invoke）触发。使用 service_role 写入，绕过 RLS。
//
// 环境变量（Supabase 后台 Edge Functions → 环境变量）：
//   SUPABASE_URL                  项目地址（项目 Settings → API）
//   SUPABASE_SERVICE_ROLE_KEY     service_role 密钥（仅后端使用，切勿写进前端/聊天）
//   MANAGEMENT_SECRET             （建议配置）调用方鉴权密钥；配置后请求须带
//                                 `x-management-secret: <secret>`，否则 401。
//
// 采集原则：
//   - 仅抓官方公开页面；取不到的字段留空，状态置「待核验」，不生成推测数据。
//   - 按 content_hash 比对，无变化的条目跳过，减少写入并便于前端判断更新。
//   - 栏目 / 国家线任一失败隔离，不影响其余；批次结果写入 collection_runs。
//   - 院校库全量名单与逐校目录 / 分数线 / 报录比多为前端动态加载或反爬，
//     本函数不做逐校深抓（见 COLLECTION_PLAN.md），逐校信息以官方公示为准。

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const BASE = 'https://yz.chsi.com.cn';
const SOURCE_NAME = '研招网';
const SOURCE_SITE = 'yz.chsi.com.cn';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ElectroGrad/0.1';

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

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

function parseDateFromHref(href: string): string {
  const m = href.match(/\/(\d{4})(\d{2})(\d{2})\//);
  if (!m) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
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

async function getHtml(u: string): Promise<string> {
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': UA } });
      if (r.ok) return await r.text();
      if (i === 1) throw new Error(`HTTP ${r.status}`);
    } catch (e) {
      if (i === 1) throw e instanceof Error ? e : new Error(String(e));
    }
    await sleep(SLEEP_MS);
  }
  return '';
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
}

async function collectSection(section: { type: string; path: string }): Promise<InfoRow[]> {
  const body = await getHtml(BASE + section.path);
  const items: InfoRow[] = [];
  const re = /<a[^>]*href="([^"]+\.html)"[^>]*>([\s\S]{2,80})<\/a>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(body)) !== null) {
    const href = m[1];
    const title = m[2].replace(/\s+/g, ' ').trim();
    if (!title || title.length < 6 || BAD_TITLE.test(title)) continue;
    const url = normUrl(href);
    items.push({
      id: hashId(url, section.type),
      title,
      type: section.type,
      publish_date: parseDateFromHref(href) || null,
      source: SOURCE_NAME,
      url,
      status: '待核验',
      note: '',
      source_site: SOURCE_SITE,
      content_hash: contentHash(title, url, '', section.type),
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
      status: '已核验',
      note,
      source_site: SOURCE_SITE,
      content_hash: contentHash(cat, NATIONAL_URL, note),
    });
  }
  return out;
}

function unauthorized(secretConfigured: boolean): Response {
  return Response.json(
    { ok: false, error: '未授权：请在请求头携带正确的 x-management-secret' },
    { status: 401 }
  );
  void secretConfigured;
}

Deno.serve(async (req: Request) => {
  const startedAt = new Date().toISOString();

  // 1) 鉴权：配置了 MANAGEMENT_SECRET 才强制校验，避免首次部署被自己挡在门外
  const secret = Deno.env.get('MANAGEMENT_SECRET') ?? '';
  if (secret) {
    const provided = req.headers.get('x-management-secret') ?? '';
    if (provided !== secret) return unauthorized(true);
  }

  const supabase = createClient(
    Deno.env.get('SUPABASE_URL') ?? '',
    Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
  );

  let inserted = 0;
  let updated = 0;
  let skipped = 0;
  let schoolCount = 0;
  const errors: string[] = [];

  const finishRun = async (status: 'running' | 'success' | 'partial' | 'failed', message: string) => {
    try {
      await supabase.from('collection_runs').insert({
        started_at: startedAt,
        finished_at: new Date().toISOString(),
        source: SOURCE_SITE,
        item_count: inserted + updated,
        status,
        error: message,
      });
    } catch (e) {
      console.error('批次记录写入失败：', e);
    }
  };

  try {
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

    // 4) 读取现有指纹，仅写入新增 / 内容变化的条目
    const { data: existing, error: qErr } = await supabase
      .from('admission_infos')
      .select('id,content_hash');
    if (qErr) errors.push(`读取现有记录: ${qErr.message}`);

    const existingHash = new Map<string, string>();
    if (Array.isArray(existing)) {
      for (const row of existing) existingHash.set(String(row.id), String(row.content_hash ?? ''));
    }

    for (const item of collected) {
      const prev = existingHash.get(item.id);
      if (prev !== undefined && prev === item.content_hash) {
        skipped++;
        continue;
      }
      const { error } = await supabase
        .from('admission_infos')
        .upsert({ ...item, fetched_at: new Date().toISOString() }, { onConflict: 'id' });
      if (error) {
        errors.push(error.message);
      } else if (prev === undefined) {
        inserted++;
      } else {
        updated++;
      }
    }

    // 5) 从简章条目派生院校候选；地区 / 专业 / 分数线 / 科目留空待核验，不推测
    const schoolSeen = new Map<string, Record<string, unknown>>();
    for (const it of collected) {
      if (String(it.type) !== '招生简章') continue;
      const name = extractSchoolName(String(it.title || ''));
      if (!name || schoolSeen.has(name)) continue;
      schoolSeen.set(name, {
        id: hashId('school', name),
        name,
        region: '',
        college: '',
        code: '',
        degree: '',
        major: '',
        research: '',
        quota: '',
        score_line: '',
        exam_subjects: '',
        data_year: '',
        tier_label: '',
        url: it.url,
        note: '自动提取自招生简章，地区 / 专业 / 分数线 / 科目待核验',
        source_site: SOURCE_SITE,
        fetched_at: new Date().toISOString(),
      });
    }
    for (const school of schoolSeen.values()) {
      const { error } = await supabase
        .from('admission_schools')
        .upsert(school, { onConflict: 'id' });
      if (error) errors.push(error.message);
      else schoolCount++;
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
