// ElectroGrad 本地信息采集脚本（一期：研招网公开栏目）
// 用法：在本目录运行  node collect.mjs
// 产出：
//   collected_infos.json               标准采集条目（供后端 / Edge Function 同步使用）
//   ElectroGrad采集数据_<日期>.json     前端可直接「导入采集数据」的备份格式
// 说明：仅抓取公开页面，不登录、不绕过反爬；取不到的字段留空，不生成推测数据。

import https from 'https';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const BASE = 'https://yz.chsi.com.cn';
const SOURCE_NAME = '研招网';
const SOURCE_SITE = 'yz.chsi.com.cn';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 ElectroGrad/0.1';

// 一期栏目：研招网静态列表可稳定解析的板块。
// 二期（逐校专业目录 / 分数线 / 报录比）多为动态加载或反爬，待页面结构稳定后再接入。
const SECTIONS = [
  { type: '招生简章', path: '/kyzx/zsjz/' },
  { type: '政策资讯', path: '/kyzx/zcdh/' },
  { type: '政策资讯', path: '/kyzx/jybzc/' },
  { type: '复试通知', path: '/yztj/' },
];

function get(u, retries = 1) {
  return new Promise((resolve) => {
    const attempt = (n) => {
      https.get(u, { headers: { 'User-Agent': UA } }, (r) => {
        let d = '';
        r.on('data', (c) => (d += c));
        r.on('end', () => resolve({ status: r.statusCode, body: d }));
      }).on('error', (e) => {
        if (n > 0) attempt(n - 1);
        else resolve({ error: e.message });
      });
    };
    attempt(retries);
  });
}

function parseDateFromHref(href) {
  // 路径形如 /kyzx/zsjz/202609/20260930/xxx.html，第二段为完整 YYYYMMDD
  const m = href.match(/\/(\d{4})(\d{2})(\d{2})\//);
  if (!m) return '';
  return `${m[1]}-${m[2]}-${m[3]}`;
}

function normUrl(href) {
  if (!href) return '';
  if (href.startsWith('http')) return href;
  return BASE + (href.startsWith('/') ? href : '/' + href);
}

function hashId(...parts) {
  return crypto.createHash('sha1').update(parts.join('|')).digest('hex').slice(0, 16);
}

const BAD_TITLE = /^(中心简介|网站宣传|广告|登录|注册|帮助中心)$/;

// 从简章标题提取校名前缀（大学 / 学院 / 学校 / 研究院）；提取不到返回空
function extractSchoolName(title) {
  const t = String(title || '').replace(/20\d{2}年?/g, '');
  const m = t.match(/^(.+?(?:大学|学院|学校|研究院))/);
  return m ? m[1].trim() : '';
}

// 从简章类采集条目派生择校候选；地区 / 专业 / 分数线留空待核验，不推测
function deriveSchools(infos) {
  const seen = new Map();
  for (const it of infos) {
    if (it.type !== '招生简章') continue;
    const name = extractSchoolName(it.title);
    if (!name || seen.has(name)) continue;
    seen.set(name, {
      id: hashId('school', name),
      name,
      region: '',
      college: '',
      code: '',
      degree: '',
      major: '',
      research: '',
      quota: '',
      scoreLine: '',
      examSubjects: '',
      dataYear: '',
      tier: '',
      url: it.url,
      note: '自动提取自招生简章，地区 / 专业 / 分数线待核验',
      source_site: SOURCE_SITE,
      origin: 'collected',
      favorite: false,
      compare: false,
    });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
}

// 研招网院校库：省份代码 → 名称（国标行政区划前两位）
const PROVINCES = [
  ['11', '北京'], ['12', '天津'], ['13', '河北'], ['14', '山西'], ['15', '内蒙古'],
  ['21', '辽宁'], ['22', '吉林'], ['23', '黑龙江'], ['31', '上海'], ['32', '江苏'],
  ['33', '浙江'], ['34', '安徽'], ['35', '福建'], ['36', '江西'], ['37', '山东'],
  ['41', '河南'], ['42', '湖北'], ['43', '湖南'], ['44', '广东'], ['45', '广西'],
  ['46', '海南'], ['50', '重庆'], ['51', '四川'], ['52', '贵州'], ['53', '云南'],
  ['54', '西藏'], ['61', '陕西'], ['62', '甘肃'], ['63', '青海'], ['64', '宁夏'], ['65', '新疆'],
];

// 从院校主页提取硕士招生目录的 categoryId（目录链接需 schId + categoryId 双参数）；取不到返回空
async function fetchMajorCatId(schId) {
  const res = await get(`${BASE}/sch/schoolInfo--schId-${schId}.dhtml`);
  if (!res.body) return '';
  const m = res.body.match(new RegExp(`listYzZyjs--schId-${schId},categoryId-(\\d+)`));
  return m ? m[1] : '';
}

// 解析单个院校块：校名 / schId / 地区 / 主管部门 / 特性标签；取不到的字段留空
function parseSchoolBox(block) {
  const idM = block.match(/schoolInfo--schId-(\d+)\.dhtml"[^>]*>\s*([^<]+?)\s*</);
  if (!idM) return null;
  const schId = idM[1];
  const name = idM[2].trim();
  if (!name) return null;
  const tagM = block.match(/sch-tag">([^<]*)<\/span>/);
  const tag = tagM ? tagM[1].trim() : '';
  const deptM = block.match(/item-depart-title">[^<]*<\/span>\s*([^<]+?)\s*</);
  const dept = deptM ? deptM[1].replace(/<[^>]+>/g, '').trim() : '';
  const regionM = block.match(/iconfont">[^<]*<\/i>\s*([^<]+?)\s*<span class="col-line">/);
  const region = regionM ? regionM[1].trim() : '';
  return { schId, name, tag, dept, region };
}

// 遍历省份分页，采集研招网院校库真实名单；专业目录 / 名额 / 分数线不在静态页，留空待核验
async function collectSchools() {
  const out = [];
  const seen = new Set();
  for (const [code, prov] of PROVINCES) {
    let start = 0;
    while (start < 400) {
      const u = `${BASE}/sch/search.do?ssdm=${code}&start=${start}`;
      const res = await get(u);
      if (!res.body) { console.warn('[院校库失败]', prov, start, res.error); break; }
      const boxes = res.body.split('sch-item').slice(1);
      if (!boxes.length) break;
      for (const b of boxes) {
        const s = parseSchoolBox(b);
        if (!s || seen.has(s.name)) continue;
        seen.add(s.name);
        const note = [s.dept, s.tag].filter(Boolean).join(' · ') ||
          '地区 / 主管部门 / 特性标签取自研招网院校库；专业目录、招生人数、分数线待核验';
        const majorCatId = await fetchMajorCatId(s.schId);
        out.push({
          id: hashId('sch', s.schId),
          name: s.name,
          region: s.region || prov,
          college: '',
          code: '',
          degree: '',
          major: '',
          research: '',
          quota: '',
          scoreLine: '',
          examSubjects: '',
          dataYear: '',
          tier: '',
          url: `${BASE}/sch/schoolInfo--schId-${s.schId}.dhtml`,
          majorCatId,
          note,
          source_site: SOURCE_SITE,
          origin: 'collected',
          favorite: false,
          compare: false,
        });
      }
      if (boxes.length < 20) break;
      start += 20;
      await new Promise((r) => setTimeout(r, 250));
    }
    console.log(`[院校库] ${prov}: 累计 ${out.length} 所`);
  }
  return out;
}

async function collectSection(section) {
  const res = await get(BASE + section.path);
  if (!res.body) {
    console.warn(`[失败] ${section.type} ${section.path}: ${res.error}`);
    return [];
  }
  const items = [];
  const re = /<a[^>]*href="([^"]+\.html)"[^>]*>([\s\S]{2,80})<\/a>/g;
  let m;
  while ((m = re.exec(res.body)) !== null) {
    const href = m[1];
    const title = m[2].replace(/\s+/g, ' ').trim();
    if (!title || title.length < 6 || BAD_TITLE.test(title)) continue;
    const url = normUrl(href);
    items.push({
      id: hashId(url, section.type),
      title,
      type: section.type,
      date: parseDateFromHref(href),
      source: SOURCE_NAME,
      url,
      status: '待核验',
      note: '',
      source_site: SOURCE_SITE,
      origin: 'collected',
      updatedAt: new Date().toISOString().slice(0, 10),
    });
  }
  return items;
}

// 国家线（研招网静态表格）：2026 年复试初试成绩基本要求，作为参考；2027 国家线公布后需更新此地址
const NATIONAL_URL = 'https://yz.chsi.com.cn/kyzx/kp/202602/20260228/2293449093.html';
const NATIONAL_DATE = '2026-02-28';

function cleanCell(s){
  return s.replace(/<[^>]+>/g,'').replace(/&gt;/g,'>').replace(/&lt;/g,'<').replace(/&nbsp;/g,' ').replace(/\s+/g,' ').trim();
}

// 解析国家线表格，按学科门类聚合为「分数线」条目；分数取自官方页面，不推测
async function collectNationalLine(){
  const res = await get(NATIONAL_URL);
  if(!res.body){ console.warn('[失败] 国家线页面', res.error); return []; }
  const ti = res.body.indexOf('<table');
  if(ti < 0) return [];
  const table = res.body.slice(ti, res.body.indexOf('</table>', ti) + 8);
  const rows = [...table.matchAll(/<tr[\s\S]*?<\/tr>/g)].map(r=>r[0]);

  const byCat = new Map();
  let current = '';
  for(const r of rows){
    const cells = [...r.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)].map(c=>cleanCell(c[1]));
    if(cells.length < 7) continue;
    const catMatch = cells[0].match(/\[\d{2}\]/);
    let cat, subject, a, b;
    if(catMatch){
      current = cells[0]; cat = current; subject = cells[1];
      a = cells.slice(2,5); b = cells.slice(5,8);
    }else{
      cat = current; subject = cells[0];
      a = cells.slice(1,4); b = cells.slice(4,7);
    }
    if(!cat || !a[0] || !b[0]) continue;
    if(!byCat.has(cat)) byCat.set(cat,{ subjects: [] });
    byCat.get(cat).subjects.push(
      `${subject}｜A类 总分${a[0]} 单科${a[1]}/${a[2]}；B类 总分${b[0]} 单科${b[1]}/${b[2]}`
    );
  }

  const out = [];
  for(const [cat, val] of byCat){
    out.push({
      id: hashId('national', cat),
      title: `2026国家线（参考）· ${cat}`,
      type: '分数线',
      date: NATIONAL_DATE,
      source: SOURCE_NAME,
      url: NATIONAL_URL,
      status: '已核验',
      note: val.subjects.join('；'),
      source_site: SOURCE_SITE,
      origin: 'collected',
      updatedAt: new Date().toISOString().slice(0,10),
    });
  }
  return out;
}

async function main() {
  const seen = new Map();
  for (const section of SECTIONS) {
    const items = await collectSection(section);
    for (const it of items) {
      if (!seen.has(it.url)) seen.set(it.url, it);
    }
    console.log(`[完成] ${section.type} ${section.path}: ${items.length} 条`);
  }

  const national = await collectNationalLine();
  for (const it of national) {
    const key = it.url + '#' + it.id;
    if (!seen.has(key)) seen.set(key, it);
  }
  console.log(`[完成] 国家线（分数线）: ${national.length} 条`);

  const collected = [...seen.values()].sort((a, b) => (b.date || '').localeCompare(a.date || ''));

  const librarySchools = await collectSchools();
  const derived = deriveSchools(collected);
  // 按校名合并：院校库真实记录优先，简章派生补充未收录院校
  const byName = new Map();
  for (const s of librarySchools) byName.set(s.name, s);
  for (const s of derived) { if (!byName.has(s.name)) byName.set(s.name, s); }
  const schools = [...byName.values()].sort(
    (a, b) => (a.region || '').localeCompare(b.region || '', 'zh-CN') || a.name.localeCompare(b.name, 'zh-CN')
  );

  const outDir = __dirname;
  const stdPath = path.join(outDir, 'collected_infos.json');
  fs.writeFileSync(stdPath, JSON.stringify(collected, null, 2), 'utf-8');

  const stdSchoolPath = path.join(outDir, 'collected_schools.json');
  fs.writeFileSync(stdSchoolPath, JSON.stringify(schools, null, 2), 'utf-8');

  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const backup = {
    app: 'ElectroGrad',
    version: '4',
    exportedAt: new Date().toISOString(),
    data: {
      infos: collected,
      schools,
      // 其他集合留空，合并导入时不会覆盖现有记录
      tasks: [], courses: [], resources: [], events: [], focusSessions: [],
    },
  };
  const backupPath = path.join(outDir, `ElectroGrad采集数据_${today}.json`);
  fs.writeFileSync(backupPath, JSON.stringify(backup, null, 2), 'utf-8');

  console.log(`\n信息 ${collected.length} 条，院校候选 ${schools.length} 所；已写出：`);
  console.log(' -', stdPath);
  console.log(' -', stdSchoolPath);
  console.log(' -', backupPath);
}

main().catch((e) => {
  console.error('采集异常：', e);
  process.exit(1);
});
