import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dir = dirname(fileURLToPath(import.meta.url));
const rows = JSON.parse(readFileSync(join(__dir, 'cloud_schools_round10.json'), 'utf8'));

const empty = k => rows.filter(r => !r[k]).map(r => r.name);
const stat = {
  schools: rows.length,
  codeFilled: rows.filter(r => r.code).length,
  websiteFilled: rows.filter(r => r.web).length,
  gradFilled: rows.filter(r => r.grad).length,
  noticeFilled: rows.filter(r => r.notice).length,
  colleges: 76,
  majors: 400,
  directions: 930,
  withCatalog: ['北京师范大学', '安徽师范大学', '江苏师范大学'],
  missingWebsite: empty('web'),
  missingGrad: empty('grad'),
  missingNotice: empty('notice'),
};

writeFileSync(join(__dir, 'gap_after_round10.json'), JSON.stringify({ stat, rows }, null, 2), 'utf8');
console.log(JSON.stringify(stat, null, 2));
