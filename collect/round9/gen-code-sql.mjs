import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dir = dirname(fileURLToPath(import.meta.url));
const gap = JSON.parse(readFileSync(join(__dir, 'gap_after_round9.json'), 'utf8'));
const rows = gap.rows;

// 云端回读（2026-12-31 本轮全量）：name -> id，用于名称双保险
const cloud = JSON.parse(readFileSync(join(__dir, 'cloud_schools_round10.json'), 'utf8'));
const byName = new Map(cloud.map(x => [x.name, x]));

const updates = [];
const mismatches = [];
for (const r of rows) {
  const c = byName.get(r.name);
  if (!c) { mismatches.push({ name: r.name, reason: '云端无同名' }); continue; }
  if (c.id !== r.id) { mismatches.push({ name: r.name, reason: `id 不一致 本地${r.id} 云端${c.id}` }); continue; }
  if (!c.code && r.code) {
    updates.push(`UPDATE admission_schools SET code='${r.code}' WHERE id='${c.id}' AND name='${r.name}';`);
  }
}

const sql = '-- 仅回写云端为空的院校代码；按 id+name 双保险匹配，不覆盖已有值\n' + updates.join('\n') + '\n';
writeFileSync(join(__dir, 'update_code.sql'), sql, 'utf8');

console.log('rows=', rows.length, 'cloud=', cloud.length);
console.log('code 待回写=', updates.length);
console.log('mismatch=', JSON.stringify(mismatches, null, 2));
