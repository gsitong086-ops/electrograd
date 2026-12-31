-- =============================================================================
-- ElectroGrad 增量迁移 0024：全国院校库扩充 —— 快照 + 院校信息扩充字段
-- 原则：
--   * 不清库、不删除既有院校、不覆盖既有行；先 CTAS 快照现有 admission_schools；
--   * 新增列全部允许 NULL，空值用 NULL，不用空串冒充已核验；
--   * 幂等：列存在不重复添加；可回滚（见末尾）；
--   * RLS 隔离沿用既有 admission_schools 策略，不因本次扩充改变；
--   * 新增院校在官方招生资格 / 官网链接核验前，entry_status 标 'pending'，
--     不得视为已核验。
--
-- 执行顺序：0001 … 0023 → 0024。
-- 回滚（仅在确需回退时）：
--   alter table public.admission_schools drop column if exists city, drop column if exists unit_type,
--     drop column if exists admission_office, drop column if exists brochure_url,
--     drop column if exists catalog_url, drop column if exists reexam_url,
--     drop column if exists scoreline_url, drop column if exists entry_status,
--     drop column if exists entry_source, drop column if exists entry_verified_at;
--   （快照表 admission_schools_backup_20261231 保留作回滚依据，确认稳定后可手动删除）
-- =============================================================================

-- 1. 既有院校快照（回滚依据，不删除原表）
create table if not exists public.admission_schools_backup_20261231 as
select * from public.admission_schools;

-- 2. 扩充字段（存在则跳过）
alter table public.admission_schools add column if not exists city               text;
alter table public.admission_schools add column if not exists unit_type        text;  -- 高校 / 科研院所（待核实）
alter table public.admission_schools add column if not exists admission_office text;  -- 研招办 / 研究生招生网
alter table public.admission_schools add column if not exists brochure_url     text;  -- 招生简章
alter table public.admission_schools add column if not exists catalog_url      text;  -- 硕士专业目录
alter table public.admission_schools add column if not exists reexam_url        text;  -- 复试录取办法 / 公告
alter table public.admission_schools add column if not exists scoreline_url    text;  -- 历年复试分数线
alter table public.admission_schools add column if not exists entry_status     text;  -- verified / pending
alter table public.admission_schools add column if not exists entry_source     text;
alter table public.admission_schools add column if not exists entry_verified_at timestamptz;

-- 3. 名称索引，便于应用层按名称去重查询（非唯一约束：同名候选以核验为准）
create index if not exists admission_schools_name_idx on public.admission_schools(name);

-- 4. 复核：
--   select count(*) total, count(city) has_city, count(unit_type) has_unit,
--          count(website) has_website, count(grad_site) has_grad, count(code) has_code
--     from public.admission_schools;
