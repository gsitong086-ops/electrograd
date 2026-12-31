import fs from 'fs';

const parsed = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const schoolId = '2a29e0e52'; // 江苏师范云 school_id（code 10320）
const sourceSite = parsed.source_site;
const year = parsed.data_year;

function h8(...parts) {
  let h = 5381;
  const enc = new TextEncoder().encode(parts.join('|'));
  for (const b of enc) h = ((h << 5) + h + b) & 0x7fffffff;
  return h.toString(16).padStart(8, '0');
}

const colleges = [];
const majors = [];
const directions = [];
const colByKey = new Map();
const dirSeen = new Set();

for (const m of parsed.majors) {
  const colCode = (m.college.match(/^\d{3}/) || [''])[0];
  const colName = m.college.replace(/^\d{3}/, '').trim();
  const colKey = colCode + '|' + colName;
  let colId = colByKey.get(colKey);
  if (!colId) {
    colId = 'clg_' + h8(schoolId, colCode, colName);
    colByKey.set(colKey, colId);
    colleges.push({
      id: colId, school_id: schoolId, name: colName, code: colCode,
      source_site: sourceSite, note: `江苏师范大学${year}硕士目录 · 院系代码 ${colCode}`,
    });
  }
  const majId = 'maj_' + h8(schoolId, colId, m.code, m.name);
  const noteParts = [];
  if (m.initial) noteParts.push('初试科目：' + m.initial.replace(/\s*\n\s*/g, ' '));
  if (m.retest) noteParts.push('复试科目：' + m.retest.replace(/\s*\n\s*/g, ' '));
  if (m.extra) noteParts.push('同等学力加试：' + m.extra.replace(/\s*\n\s*/g, ' '));
  majors.push({
    id: majId, school_id: schoolId, college_id: colId,
    code: m.code, name: m.name, degree: m.degree, data_year: year,
    source_site: sourceSite, note: noteParts.join(' | '),
  });
  let di = 0;
  for (const d of m.directions) {
    // 同一专业下同名方向去重，匹配唯一索引 (major_id,name,data_year)
    const dkey = majId + '|' + d + '|' + year;
    if (dirSeen.has(dkey)) continue;
    dirSeen.add(dkey);
    const dirId = 'dir_' + majId + '_' + di;
    const dnote = [m.study && '学习方式：' + m.study, m.years && '学制：' + m.years].filter(Boolean).join(' | ');
    directions.push({ id: dirId, major_id: majId, name: d, data_year: year, note: dnote });
    di++;
  }
}

const payload = {
  source: sourceSite,
  school_id: schoolId,
  school_code: parsed.code,
  year,
  colleges, majors, directions,
};
fs.writeFileSync(process.argv[3], JSON.stringify(payload, null, 2), 'utf8');
console.error('colleges', colleges.length, 'majors', majors.length, 'directions', directions.length);
