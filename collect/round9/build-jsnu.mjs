import fs from 'fs';
import path from 'path';

const base = process.argv[2];
const outJson = process.argv[3];

function decode(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#10;/g, '\n').replace(/&#xA;/g, '\n').trim();
}

const ssXml = fs.readFileSync(path.join(base, 'xl/sharedStrings.xml'), 'utf8');
const sis = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => {
  const ts = [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => decode(x[1]));
  return ts.join('');
});
const colIdx = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => colIdx[c] = i);
const colToIdx = c => c.length === 1 ? colIdx[c] : (colIdx[c[0]] + 1) * 26 + colIdx[c[1]];

const shXml = fs.readFileSync(path.join(base, 'xl/worksheets/sheet1.xml'), 'utf8');
const rows = [...shXml.matchAll(/<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)].map(m => {
  const cells = {};
  const cellRe = /<c\s+([^>]*?)\s*\/>|<c\s+([^>]*)>([\s\S]*?)<\/c>/g;
  for (const cm of m[2].matchAll(cellRe)) {
    const attrs = cm[1] || cm[2] || '';
    const inner = cm[3] || '';
    const rm = attrs.match(/r="([A-Z]+\d+)"/);
    if (!rm) continue;
    const ref = rm[1];
    const tm = attrs.match(/t="([^"]*)"/);
    const t = tm ? tm[1] : '';
    let v = '';
    const vm = inner.match(/<v>([\s\S]*?)<\/v>/);
    if (vm) v = t === 's' ? sis[Number(vm[1])] : decode(vm[1]);
    else {
      const im = inner.match(/<is>([\s\S]*?)<\/is>/);
      if (im) v = [...im[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => decode(x[1])).join('');
    }
    cells[colToIdx(ref.replace(/[0-9]/g, ''))] = decode(v);
  }
  return cells;
});

// 列：A学院 B代码 C专业名 D方向 E类型 F方式 G学制 H人数 I学费 J初试 K复试 L加试 M备注
const HEADER = 2; // 1-based 表头行
// 专业级字段做合并单元格向下继承：空值沿用上一非空；B代码/C名称/D方向不继承，避免方向行被误判为新专业
const INHERIT = [0, 4, 5, 6, 7, 8, 9, 10, 11, 12];
let lastCol = new Array(13).fill('');
let college = '';
let major = null;
const colleges = new Map();
const majors = [];
const dirs = [];
const seenMajor = new Set();

const degreeOf = t => /学术|学硕/.test(t) ? '学硕' : /专业|专硕/.test(t) ? '专硕' : '';
const cleanCollege = n => String(n || '').replace(/\s+/g, '').replace(/[（(].*$/, '').trim();

rows.forEach((c, i) => {
  if (i < HEADER) return;
  // 末尾说明行（备注/图例）：学院列不以 3 位编号开头，整行跳过
  if (c[0] && !/^\d{3}/.test(c[0])) return;
  for (const k of INHERIT) { if (!c[k]) c[k] = lastCol[k]; else lastCol[k] = c[k]; }
  const A = c[0] || '', B = c[1] || '', C = c[2] || '', D = c[3] || '';
  const E = c[4] || '', F = c[5] || '', G = c[6] || '', H = c[7] || '';
  const I = c[8] || '', J = c[9] || '', K = c[10] || '', L = c[11] || '', M = c[12] || '';
  if (A) college = cleanCollege(A);
  if (B) {
    const codeMatch = B.match(/\d{6}|\d{4}[A-Z0-9]{2}/);
    const cleanCode = codeMatch ? codeMatch[0] : B.trim();
    const cleanName = C.replace(/\s+/g, ' ').replace(/^（[^）]*硕士）/, '').replace(/[★▲]/g, '').trim();
    major = {
      code: cleanCode, name: cleanName, degree: degreeOf(E), study: F, years: G,
      quota: H, fee: I, initial: J, retest: K, extra: L, note: M,
      college, directions: [],
    };
    const key = college + '|' + cleanCode + '|' + cleanName;
    if (!seenMajor.has(key)) {
      seenMajor.add(key);
      majors.push(major);
      if (!colleges.has(college)) colleges.set(college, { name: college, majors: 0 });
      colleges.get(college).majors++;
    }
  }
  if (D && major) {
    const dirName = D.replace(/^\d{2}\s*/, '').trim();
    major.directions.push(dirName);
    dirs.push({ majorCode: major.code, majorName: major.name, name: dirName, college });
  }
});

const payload = {
  school: '江苏师范大学',
  code: '10320',
  region: '江苏',
  data_year: '2027',
  source_site: 'http://yjszs.jsnu.edu.cn/6f/a1/c8964a421793/page.htm',
  colleges: [...colleges.values()].map(x => ({ name: x.name, majors: x.majors })),
  majors: majors.map(m => ({ code: m.code, name: m.name, degree: m.degree, study: m.study, years: m.years, quota: m.quota, initial: m.initial, retest: m.retest, extra: m.extra, college: m.college, directions: m.directions })),
};

fs.writeFileSync(outJson, JSON.stringify(payload, null, 2), 'utf8');
console.error('colleges', payload.colleges.length, 'majors', majors.length, 'directions', dirs.length);
console.error('degree dist', JSON.stringify(majors.reduce((a, m) => { a[m.degree || '?'] = (a[m.degree || '?'] || 0) + 1; return a; }, {})));
console.error('colleges list:');
payload.colleges.forEach(x => console.error(' -', x.name, x.majors));
