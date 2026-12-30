// 解析高校 xlsx 招生目录（无 npm 依赖，仅读解压后的 xl/sharedStrings.xml + sheet1.xml）
import fs from 'fs';
import path from 'path';

const base = process.argv[2];
const sheetFile = process.argv[3] || 'xl/worksheets/sheet1.xml';

function decode(s) {
  return String(s || '')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#10;/g, '\n').replace(/&#xA;/g, '\n').trim();
}

// shared strings: <si> 内可能一个或多个 <t>
const ssXml = fs.readFileSync(path.join(base, 'xl/sharedStrings.xml'), 'utf8');
const sis = [...ssXml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => {
  const ts = [...m[1].matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map(x => decode(x[1]));
  return ts.join('');
});

const colOf = ref => ref.replace(/[0-9]/g, '');
let colIdx = {};
'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').forEach((c, i) => colIdx[c] = i);
function colToIdx(c) {
  if (c.length === 1) return colIdx[c];
  return (colIdx[c[0]] + 1) * 26 + colIdx[c[1]];
}

const shXml = fs.readFileSync(path.join(base, sheetFile), 'utf8');
const rows = [...shXml.matchAll(/<row[^>]*r="(\d+)"[^>]*>([\s\S]*?)<\/row>/g)].map(m => {
  const n = Number(m[1]);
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
    cells[colToIdx(colOf(ref))] = decode(v);
  }
  return { n, cells };
});

const maxCol = Math.max(...rows.flatMap(r => Object.keys(r.cells).map(Number)));
const grid = rows.map(r => {
  const arr = [];
  for (let i = 0; i <= maxCol; i++) arr.push(r.cells[i] || '');
  return arr;
});

if (process.argv[4] === 'dump') {
  grid.slice(0, 45).forEach((r, i) => console.log(i + 1, JSON.stringify(r)));
}
console.error('rows', grid.length, 'cols', maxCol + 1);
export { grid, sis, base };
