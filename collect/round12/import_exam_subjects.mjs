// =============================================================================
// ElectroGrad 初试专业课择校记录 · 幂等导入执行器（无外部依赖、不直连数据库）
//
// 用途：原始《28考研·全国电子/通信/集成电路考研初试专业课汇总》逐条内容整理成
//       exam_subjects_input.json 后，由本脚本做校验、去重、统计并生成可在
//       Supabase SQL 编辑器 / Management query 执行的幂等 INSERT SQL。
//
// 职责边界（与原始列解析分离）：
//   * 本脚本只做字段映射、去重、哈希、SQL 生成与失败记录；不臆造学校 / 专业 / 代码 / 科目。
//   * 原始表格的列拆分（校名、层次、专业、组合、备注）由整理阶段在生成 input JSON 时完成；
//     本脚本不假设原始表格长什么样，只消费与 0025 表列对齐的结构化 JSON。
//   * 空输入 / 缺文件时输出 0 统计与空 SQL，不生成任何占位样例。
//
// 输入 JSON（exam_subjects_input.json）：对象数组，键名对齐 admission_exam_subjects 列：
//   raw_school_name*   原始校名 / 简称（原样保留）
//   std_school_name    标准化校名（未确认可留空）
//   raw_major_name / std_major_name   原始 / 标准化专业（学院）文本
//   raw_subject_name / std_subject_name   原始 / 标准化专业课名
//   subject_code       专业课代码；未给出留 null / 空串（标记待核实，不推断）
//   subject_combo*     完整初试科目组合；单科即单科名
//   combo_count        组合门数；缺省按分隔符推断（1 单科 / 2 两门 / 3+ 多门）
//   raw_tier           原始层次（原样保留，不覆盖院校库官方属性）
//   change_year / change_status   27 改考等标记；不是代码，单独保存
//   raw_note / raw_row_no / source_doc / source_loc / source_type / verify_status /
//   verify_url / suspect_flag / school_id   其余可追溯与匹配字段（可缺省）
//
// 输出（--out 目录）：
//   exam_subjects_insert.sql     主表 INSERT ... ON CONFLICT (id) DO NOTHING
//   exam_subject_versions.sql    版本快照表 INSERT（change_kind='import'）
//   summary.json                 解析 / 成功 / 失败 / 分布 / 疑似重复核对结果
//
// 幂等保证：
//   * 主键 id 由内容哈希派生；重复执行 ON CONFLICT (id) DO NOTHING 不重复插入。
//   * 本地按去重唯一键先做一次疑似重复判定，重复条目标 dup-suspect 并只保留首条。
//   * 不删除、不覆盖既有院校 / 专业 / 资讯 / 通知 / workspace 数据。
// =============================================================================

import fs from 'node:fs';
import path from 'node:path';

// ---------- 参数 ----------
const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const inputPath = opt('--input', path.join(process.cwd(), 'exam_subjects_input.json'));
const outDir = opt('--out', process.cwd());

// ---------- 与既有 Edge Function 一致的 djb2 哈希 ----------
function hashId(...parts) {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381;
  for (let i = 0; i < data.length; i++) h = ((h << 5) + h + data[i]) & 0x7fffffff;
  return h.toString(16).padStart(8, '0') + parts.length.toString(16);
}
function contentHash(...parts) {
  const data = new TextEncoder().encode(parts.join('|'));
  let h = 5381, h2 = 52711;
  for (let i = 0; i < data.length; i++) {
    h = ((h << 5) + h + data[i]) & 0x7fffffff;
    h2 = ((h2 << 6) + h2 + data[i]) & 0x7fffffff;
  }
  return h.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

const esc = (v) => String(v ?? '').replace(/'/g, "''");
const sqlStr = (v) => (v === null || v === undefined || v === '' ? 'NULL' : `'${esc(v)}'`);
// NOT NULL 文本列：空值存空串，不能给 NULL（否则违反 not-null 约束）
const sqlStrNN = (v) => `'${esc(v)}'`;
const sqlNum = (v) => (v === null || v === undefined || v === '' ? 'NULL' : Number(v));

function inferComboCount(combo) {
  const c = String(combo || '');
  if (!c) return 1;
  // 按 & 、；、;、+、／、/ 等组合分隔符计数；未出现分隔符即单科
  const parts = c.split(/[&＆;；+／/]/).map(s => s.trim()).filter(Boolean);
  return parts.length >= 2 ? parts.length : 1;
}

// ---------- 读取输入（缺文件 / 空数组视为 0 条，不造数据） ----------
let rows = [];
let readError = '';
if (fs.existsSync(inputPath)) {
  try {
    const parsed = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
    rows = Array.isArray(parsed) ? parsed : (parsed.records || []);
    if (!Array.isArray(rows)) rows = [];
  } catch (e) {
    readError = String(e?.message || e);
    rows = [];
  }
} else {
  readError = `输入文件不存在：${inputPath}`;
}

const failures = [];
const records = [];
const seenKey = new Map();

for (let i = 0; i < rows.length; i++) {
  const r = rows[i] || {};
  const rawSchool = String(r.raw_school_name ?? '').trim();
  const combo = String(r.subject_combo ?? '').trim();
  // 必填校验：校名与组合缺一不可；其余缺失保留空值并标记待核验
  if (!rawSchool || !combo) {
    failures.push({ row: i + 1, reason: '缺少 raw_school_name 或 subject_combo', raw: r });
    continue;
  }

  const stdSchool = String(r.std_school_name ?? rawSchool).trim();
  const stdMajor = String(r.std_major_name ?? r.raw_major_name ?? '').trim();
  const code = String(r.subject_code ?? '').trim();
  const year = String(r.source_target_year ?? '2028').trim();
  const comboCount = Number(r.combo_count) || inferComboCount(combo);

  const uniqueKey = [
    r.school_id || '', rawSchool, stdSchool, stdMajor, combo, code, year,
  ].join('|');

  // round12 口径：源表重复条目仍全部保留（dup-suspect 标记由输入侧写入），不再本地跳过。
  if (seenKey.has(uniqueKey)) {
    failures.push({ row: i + 1, reason: '内容哈希键重复（仍保留，未跳过）', raw: r });
  }
  seenKey.set(uniqueKey, true);

  const id = hashId('exam-subject', uniqueKey);
  const hash = contentHash(rawSchool, stdMajor, combo, code, year);

  const suspect = new Set(String(r.suspect_flag ?? '').split(',').filter(Boolean));
  if (!code) suspect.add('missing-code');
  if (!r.subject_code && String(r.raw_note ?? '').includes('缺号')) suspect.add('missing-no');

  records.push({
    id,
    school_id: r.school_id || null,
    raw_school_name: rawSchool,
    std_school_name: stdSchool,
    raw_major_name: String(r.raw_major_name ?? '').trim(),
    std_major_name: stdMajor,
    raw_subject_name: String(r.raw_subject_name ?? '').trim(),
    std_subject_name: String(r.std_subject_name ?? '').trim(),
    subject_code: code || null,
    subject_combo: combo,
    combo_count: comboCount,
    raw_tier: String(r.raw_tier ?? '').trim(),
    source_target_year: year,
    official_verified_year: r.official_verified_year ?? null,
    year_status: String(r.year_status ?? '待官方目录核验').trim(),
    change_year: r.change_year ?? null,
    change_status: String(r.change_status ?? '').trim(),
    raw_note: String(r.raw_note ?? '').trim(),
    raw_row_no: String(r.raw_row_no ?? '').trim(),
    source_doc: String(r.source_doc ?? '').trim(),
    source_loc: String(r.source_loc ?? '').trim(),
    source_type: String(r.source_type ?? 'reference-doc').trim(),
    verify_status: String(r.verify_status ?? 'A').trim(),
    verify_url: String(r.verify_url ?? '').trim(),
    verified_at: r.verified_at ?? null,
    suspect_flag: [...suspect].join(','),
    content_hash: hash,
  });
}

// ---------- 统计 ----------
const byComboCount = {};
const bySchool = {};
const byStatus = {};
const bySuspect = {};
for (const rec of records) {
  byComboCount[rec.combo_count] = (byComboCount[rec.combo_count] || 0) + 1;
  bySchool[rec.std_school_name] = (bySchool[rec.std_school_name] || 0) + 1;
  byStatus[rec.verify_status] = (byStatus[rec.verify_status] || 0) + 1;
  if (rec.suspect_flag) bySuspect[rec.suspect_flag] = (bySuspect[rec.suspect_flag] || 0) + 1;
}

const summary = {
  generated_at: new Date().toISOString(),
  input: inputPath,
  read_error: readError,
  parsed_total: rows.length,
  inserted_candidates: records.length,
  failed: failures.length,
  failure_details: failures,
  distribution: {
    by_combo_count: byComboCount,
    by_school: bySchool,
    by_verify_status: byStatus,
    by_suspect_flag: bySuspect,
  },
  note: '候选记录仅在 SQL 经数据库执行后才真正入库；执行后须回读云端表计数与本 summary 核对。',
};

// ---------- 生成 SQL ----------
const COLUMNS = [
  'id', 'school_id', 'raw_school_name', 'std_school_name', 'raw_major_name', 'std_major_name',
  'raw_subject_name', 'std_subject_name', 'subject_code', 'subject_combo', 'combo_count',
  'raw_tier', 'source_target_year', 'official_verified_year', 'year_status', 'change_year',
  'change_status', 'raw_note', 'raw_row_no', 'source_doc', 'source_loc', 'source_type',
  'verify_status', 'verify_url', 'verified_at', 'suspect_flag', 'content_hash',
];

// 允许 NULL 的文本列；其余文本列均 NOT NULL，空值用空串
const NULLABLE_TEXT = new Set(['school_id', 'subject_code', 'official_verified_year', 'verified_at']);
const insertLines = records.map((rec) => {
  const vals = COLUMNS.map((col) => {
    if (col === 'combo_count' || col === 'change_year') return sqlNum(rec[col]);
    if (NULLABLE_TEXT.has(col)) return sqlStr(rec[col]);
    return sqlStrNN(rec[col]);
  });
  return `INSERT INTO public.admission_exam_subjects (${COLUMNS.join(', ')}) VALUES (${vals.join(', ')}) ON CONFLICT (id) DO NOTHING;`;
});

const versionLines = records.map((rec) => {
  const snap = JSON.stringify(rec).replace(/'/g, "''");
  const vid = hashId('exam-version', rec.id);
  return `INSERT INTO public.admission_exam_subject_versions (id, subject_id, snapshot, change_kind, note) VALUES ('${vid}', '${rec.id}', '${snap}'::jsonb, 'import', '初始参考资料导入') ON CONFLICT (id) DO NOTHING;`;
});

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2), 'utf8');
fs.writeFileSync(path.join(outDir, 'exam_subjects_insert.sql'),
  `-- 初试专业课择校主表幂等导入（${records.length} 条候选）\n` + insertLines.join('\n') + '\n', 'utf8');
fs.writeFileSync(path.join(outDir, 'exam_subject_versions.sql'),
  `-- 版本快照（${records.length} 条，change_kind=import）\n` + versionLines.join('\n') + '\n', 'utf8');

console.log(JSON.stringify({
  parsed_total: summary.parsed_total,
  inserted_candidates: summary.inserted_candidates,
  failed: summary.failed,
  by_combo_count: byComboCount,
  outDir,
}, null, 2));
