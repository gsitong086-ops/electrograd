-- =============================================================================
-- ElectroGrad 增量迁移 0025：初试专业课择校数据库（考试科目数据层）
-- 原则（与既有迁移 0017/0023/0024 一致）：
--   * 只新增考试科目相关表，不删除、不改写任何既有 admission_* / workspaces 数据；
--   * 幂等：create if not exists / add column if not exists / drop policy if exists /
--     drop constraint if exists / create index if not exists；
--   * 关联走真实 ID 外键，school_id 可空（NULL），未唯一匹配院校时不丢弃记录；
--     空值统一用 NULL，不用空串 ''（'' 会被外键校验为找不到对应院校）；
--   * 年份隔离：资料面向 2028 考研（source_target_year='2028'），但未找到官方 2028 目录前，
--     official_verified_year 保持 NULL、year_status='待官方目录核验'；2027 改考标记单独保存；
--     不得把 2027 往届科目冒充 2028 官方数据；
--   * 前端（anon / authenticated）只读；写入仅由后端 Edge Function 使用 service_role；
--   * 原始资料整行文本、原始编号、原始校名/简称均完整保留，标准化字段另存，不覆盖原始值。
--
-- 执行顺序：0001 … 0024 → 0025。
-- 回滚（仅在确需回退时，按反向顺序）：
--   drop table if exists public.admission_exam_subject_versions cascade;
--   drop table if exists public.admission_exam_subjects cascade;
-- =============================================================================

-- ============ 1. 初试专业课择校记录（原始 + 标准化 + 匹配 + 组合 + 核验 + 追溯） ============
create table if not exists public.admission_exam_subjects (
  id                    text primary key,

  -- 学校匹配（真实外键；未唯一匹配时 school_id 为 NULL，记录进入待匹配列表，不丢弃）
  school_id             text,
  raw_school_name       text not null default '',   -- 原始校名 / 简称（如 北理工、北航，原样保留）
  std_school_name       text not null default '',  -- 标准化校名（唯一确认后填写）

  -- 专业 / 学院（资料有才填写，留空 NULL 不臆造）
  raw_major_name        text not null default '',   -- 原始专业 / 学院文本
  std_major_name        text not null default '',   -- 标准化专业 / 学院名

  -- 专业课（单科 / 组合拆分后）
  raw_subject_name      text not null default '',   -- 原始专业课名称（原样保留，含疑似错字）
  std_subject_name      text not null default '',   -- 标准化专业课名称（纠错/归一另存，不覆盖原始）
  subject_code          text,                       -- 专业课代码；资料未给出时 NULL，标记待核实
  subject_combo         text not null default '',   -- 完整初试科目组合（如 信号&数电；单科即单科名）
  combo_count           int  not null default 1,    -- 组合门数：1 单科 / 2 两门 / 3 三门 / 5 五门…

  -- 原始资料层次（单独保存，不覆盖院校库既有类型 / 官方属性）
  raw_tier              text not null default '',

  -- 年份口径（严格隔离，见文件头注释）
  source_target_year    text not null default '2028',  -- 资料面向的考研届别（参考目标）
  official_verified_year text,                          -- 官方目录核实届别；未核实为 NULL
  year_status           text not null default '待官方目录核验', -- 待官方目录核验 / 已核实 / 不一致

  -- 改考标记（27 改考等；不是专业课代码，单独存）
  change_year           int,                          -- 改考适用年份（如 2027）
  change_status         text not null default '',     -- 改考说明（如 27改考）

  -- 原始追溯信息
  raw_note              text not null default '',     -- 原始备注 / 说明
  raw_row_no            text not null default '',     -- 原始行号 / 编号（含缺号记录，如 数模电缺编号 1）
  source_doc            text not null default '',     -- 原始资料名称（如《28考研·全国…初试专业课汇总》）
  source_loc            text not null default '',     -- 页码 / 表格位置
  source_type           text not null default 'reference-doc', -- reference-doc 原始参考资料 / official-catalog 官方目录

  -- 核验状态（A–G，见下）
  -- A 原始资料记录 / B 已标准化 / C 已匹配院校 / D 已找到官方招生目录 /
  -- E 已核实官方考试科目 / F 官方与原始资料不一致 / G 暂时无法核实
  verify_status         text not null default 'A',
  verify_url            text not null default '',     -- 官方核验网址（待核实留空，不猜域名）
  verified_at           timestamptz,

  -- 异常 / 质量标记（可叠加，逗号分隔）：missing-code 缺代码 / typo-suspect 疑似错字 /
  -- missing-no 原始编号缺号 / unmatched-school 待匹配 / dup-suspect 疑似重复
  suspect_flag          text not null default '',

  content_hash          text not null default '',
  created_at            timestamptz not null default now(),
  updated_at            timestamptz not null default now()
);

-- 去重唯一索引：学校 + 专业 + 组合 + 代码 + 资料届别（school_id 可空；空值不参与唯一冲突判定）
create unique index if not exists admission_exam_subjects_dedupe_uniq
  on public.admission_exam_subjects (
    coalesce(school_id,''), coalesce(std_school_name,''), coalesce(std_major_name,''),
    subject_combo, coalesce(subject_code,''), source_target_year
  );
create index if not exists admission_exam_subjects_school_idx   on public.admission_exam_subjects (school_id);
create index if not exists admission_exam_subjects_subj_idx    on public.admission_exam_subjects (std_subject_name);
create index if not exists admission_exam_subjects_code_idx    on public.admission_exam_subjects (subject_code);
create index if not exists admission_exam_subjects_combo_idx   on public.admission_exam_subjects (subject_combo);
create index if not exists admission_exam_subjects_combo_cnt_idx on public.admission_exam_subjects (combo_count);
create index if not exists admission_exam_subjects_status_idx  on public.admission_exam_subjects (verify_status);
create index if not exists admission_exam_subjects_year_idx    on public.admission_exam_subjects (source_target_year);
create index if not exists admission_exam_subjects_change_idx  on public.admission_exam_subjects (change_year);

-- ============ 2. 版本 / 变更历史（追溯：官方更新不得覆盖原始资料） ============
create table if not exists public.admission_exam_subject_versions (
  id          text primary key,
  subject_id  text not null,
  snapshot    jsonb not null,                     -- 变更前完整记录快照
  change_kind text not null default 'import',     -- import / standardize / match-school / verify / official-update
  note        text not null default '',
  created_at  timestamptz not null default now()
);

create index if not exists admission_exam_subject_versions_subject_idx
  on public.admission_exam_subject_versions (subject_id);

-- ============ 3. 外键约束（NULL 不校验；ON DELETE RESTRICT 防误删连带） ============
alter table public.admission_exam_subjects drop constraint if exists admission_exam_subjects_school_fk;
alter table public.admission_exam_subjects
  add constraint admission_exam_subjects_school_fk
  foreign key (school_id) references public.admission_schools(id) on delete restrict;

alter table public.admission_exam_subject_versions drop constraint if exists admission_exam_versions_subject_fk;
alter table public.admission_exam_subject_versions
  add constraint admission_exam_versions_subject_fk
  foreign key (subject_id) references public.admission_exam_subjects(id) on delete cascade;

-- ============ 4. RLS：前端只读，后端 service_role 写入 ============
alter table public.admission_exam_subjects        enable row level security;
alter table public.admission_exam_subject_versions enable row level security;

drop policy if exists "admission_exam_subjects_read"       on public.admission_exam_subjects;
create policy "admission_exam_subjects_read"       on public.admission_exam_subjects       for select to anon, authenticated using (true);
drop policy if exists "admission_exam_subject_versions_read" on public.admission_exam_subject_versions;
create policy "admission_exam_subject_versions_read" on public.admission_exam_subject_versions for select to anon, authenticated using (true);

-- ============ 5. 表级 GRANT（RLS 不替代表级权限，幂等） ============
grant select, insert, update, delete on public.admission_exam_subjects        to service_role;
grant select, insert, update, delete on public.admission_exam_subject_versions to service_role;
grant select on public.admission_exam_subjects        to anon, authenticated;
grant select on public.admission_exam_subject_versions to anon, authenticated;

-- ============ 6. 复核（执行后在后台 SQL 编辑器跑） ============
-- 表与 RLS：
--   select relname, relrowsecurity from pg_class where relname like 'admission_exam%';
-- 初始应为空表（资料导入前 0 行）：
--   select count(*) from public.admission_exam_subjects;
-- 按状态 / 门数分布：
--   select verify_status, combo_count, count(*) from public.admission_exam_subjects group by 1,2 order by 1,2;
