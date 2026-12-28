-- =============================================================================
-- ElectroGrad 增量迁移 0017：院校 → 招生学院 → 专业 → 研究方向 → 招生信息/通知 关联模型
-- 原则（与既有迁移一致）：
--   * 只新增实体表与可选关联列，不删除、不改写现有 admission_schools / admission_infos /
--     admission_info_versions 及任何已有数据；
--   * 可重复执行（幂等）：create table if not exists / add column if not exists /
--     drop policy if exists / drop constraint if exists / create index if not exists；
--   * 关联走真实 ID 外键，不靠名称模糊匹配；关联 ID 列可空（NULL），空值不参与 FK 校验；
--     注意：空值统一用 NULL 表示，不要用空串 ''（'' 会被外键校验为找不到对应院校）；
--   * 年份隔离：专业 / 方向 / 通知均带 data_year（text），2027 级及以前历史数据不冒充 2028 级；
--   * 前端（anon / authenticated）只读；写入仅由后端 Edge Function 使用 service_role。
--
-- 执行顺序：0001 … 0016 → 0017 → 0018。
-- 回滚（仅在确需回退时，按反向顺序）：
--   drop table if exists public.admission_directions cascade;
--   drop table if exists public.admission_majors cascade;
--   drop table if exists public.admission_colleges cascade;
--   drop table if exists public.admission_school_notices cascade;
--   alter table public.admission_infos drop column if exists school_id;
--   alter table public.admission_infos drop column if exists college_id;
-- =============================================================================

-- ============ 1. 招生学院 ============
create table if not exists public.admission_colleges (
  id            text primary key,
  school_id     text,                            -- 关联 admission_schools.id，可空
  name          text not null default '',
  code          text not null default '',
  source_site   text not null default '',
  status        text not null default '待核验',   -- 已核验 / 待核验 / 采集失败
  verified_at   timestamptz,
  note          text not null default '',
  fetched_at    timestamptz not null default now()
);

create unique index if not exists admission_colleges_school_name_uniq
  on public.admission_colleges (school_id, name);
create index if not exists admission_colleges_school_idx on public.admission_colleges (school_id);

-- ============ 2. 招生专业（学硕 / 专硕） ============
create table if not exists public.admission_majors (
  id            text primary key,
  school_id     text,
  college_id    text,
  code          text not null default '',   -- 专业代码（如 085400 / 080900）
  name          text not null default '',
  degree        text not null default '',   -- 学硕 / 专硕
  data_year     text not null default '',   -- 适用届别（入学年份 YYYY），空=待核验
  source_site   text not null default '',
  status        text not null default '待核验',
  note          text not null default '',
  fetched_at    timestamptz not null default now()
);

create unique index if not exists admission_majors_school_code_year_uniq
  on public.admission_majors (school_id, college_id, code, name, data_year);
create index if not exists admission_majors_school_idx on public.admission_majors (school_id);
create index if not exists admission_majors_college_idx on public.admission_majors (college_id);
create index if not exists admission_majors_code_idx   on public.admission_majors (code);
create index if not exists admission_majors_year_idx    on public.admission_majors (data_year);

-- ============ 3. 研究方向 ============
create table if not exists public.admission_directions (
  id            text primary key,
  major_id      text,
  name          text not null default '',
  data_year     text not null default '',
  status        text not null default '待核验',
  fetched_at    timestamptz not null default now()
);

create unique index if not exists admission_directions_major_name_uniq
  on public.admission_directions (major_id, name, data_year);
create index if not exists admission_directions_major_idx on public.admission_directions (major_id);

-- ============ 4. 校院级招生通知（简章 / 目录 / 大纲 / 复试 / 调剂 / 拟录取 等） ============
create table if not exists public.admission_school_notices (
  id            text primary key,
  school_id     text,
  college_id    text,
  major_id      text,
  title         text not null default '',
  category      text not null default '',   -- 招生简章 / 专业目录 / 考试大纲 / 复试 / 调剂 / 拟录取 / 其他
  publish_date  date,
  url           text not null default '',
  summary       text not null default '',
  data_year     text not null default '',
  source_site   text not null default '',
  status        text not null default '待核验',
  content_hash  text not null default '',
  fetched_at    timestamptz not null default now()
);

create unique index if not exists admission_school_notices_url_uniq
  on public.admission_school_notices (url);
create index if not exists admission_school_notices_school_idx on public.admission_school_notices (school_id);
create index if not exists admission_school_notices_college_idx on public.admission_school_notices (college_id);
create index if not exists admission_school_notices_cat_idx    on public.admission_school_notices (category);
create index if not exists admission_school_notices_year_idx   on public.admission_school_notices (data_year);

-- ============ 5. 既有招生信息条目补可选关联列（默认 NULL，不回填、不改写既有行） ============
alter table public.admission_infos
  add column if not exists school_id  text,
  add column if not exists college_id text;

create index if not exists admission_infos_school_idx on public.admission_infos (school_id);

-- ============ 6. 外键约束（NULL 不校验；ON DELETE RESTRICT 防误删连带） ============
-- 约束名固定，先 drop if exists 再 add，保证迁移可重复执行（幂等）。
-- 学院 → 院校
alter table public.admission_colleges drop constraint if exists admission_colleges_school_fk;
alter table public.admission_colleges
  add constraint admission_colleges_school_fk
  foreign key (school_id) references public.admission_schools(id) on delete restrict;
-- 专业 → 院校
alter table public.admission_majors drop constraint if exists admission_majors_school_fk;
alter table public.admission_majors
  add constraint admission_majors_school_fk
  foreign key (school_id) references public.admission_schools(id) on delete restrict;
-- 方向 → 专业
alter table public.admission_directions drop constraint if exists admission_directions_major_fk;
alter table public.admission_directions
  add constraint admission_directions_major_fk
  foreign key (major_id) references public.admission_majors(id) on delete restrict;
-- 通知 → 院校
alter table public.admission_school_notices drop constraint if exists admission_school_notices_school_fk;
alter table public.admission_school_notices
  add constraint admission_school_notices_school_fk
  foreign key (school_id) references public.admission_schools(id) on delete restrict;
-- 既有信息条目 → 院校
alter table public.admission_infos drop constraint if exists admission_infos_school_fk;
alter table public.admission_infos
  add constraint admission_infos_school_fk
  foreign key (school_id) references public.admission_schools(id) on delete restrict;

-- ============ 7. RLS：前端只读，后端 service_role 写入 ============
alter table public.admission_colleges          enable row level security;
alter table public.admission_majors            enable row level security;
alter table public.admission_directions        enable row level security;
alter table public.admission_school_notices   enable row level security;

drop policy if exists "admission_colleges_read"        on public.admission_colleges;
create policy "admission_colleges_read"        on public.admission_colleges        for select to anon, authenticated using (true);
drop policy if exists "admission_majors_read"          on public.admission_majors;
create policy "admission_majors_read"          on public.admission_majors          for select to anon, authenticated using (true);
drop policy if exists "admission_directions_read"      on public.admission_directions;
create policy "admission_directions_read"      on public.admission_directions      for select to anon, authenticated using (true);
drop policy if exists "admission_school_notices_read"  on public.admission_school_notices;
create policy "admission_school_notices_read"  on public.admission_school_notices  for select to anon, authenticated using (true);

-- ============ 8. 表级 GRANT（RLS 不替代表级权限，幂等） ============
grant select, insert, update, delete on public.admission_colleges        to service_role;
grant select, insert, update, delete on public.admission_majors          to service_role;
grant select, insert, update, delete on public.admission_directions      to service_role;
grant select, insert, update, delete on public.admission_school_notices   to service_role;

grant select on public.admission_colleges        to anon, authenticated;
grant select on public.admission_majors          to anon, authenticated;
grant select on public.admission_directions      to anon, authenticated;
grant select on public.admission_school_notices  to anon, authenticated;
