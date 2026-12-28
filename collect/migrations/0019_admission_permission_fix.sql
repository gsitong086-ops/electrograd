-- =============================================================================
-- ElectroGrad 增量迁移 0019：admission 采集权限与约束修复（幂等，不改写既有数据）
-- 原则：
--   * 只补授权 / 放宽残留唯一约束 / 补齐外键，不删除、不改写任何既有业务行；
--   * 可重复执行（幂等）：grant 重复执行无害；drop constraint if exists；
--     create index / foreign key 先 drop if exists 再 add；
--   * 执行顺序：0001 … 0018 → 0019。
--
-- 修复背景（来自 collection_runs 真实错误，2026-12-25 / 12-26）：
--   1) admission_info_versions INSERT 403：permission denied for sequence
--      admission_info_versions_id_seq —— bigserial 的 nextval 需要序列 USAGE/SELECT，
--      0012 只授了表级权限，漏了序列；导致历史版本快照一直写不进去（versions 表 0 行）。
--   2) admission_infos UPSERT 409：duplicate key admission_infos_url_key ——
--      国家线按学科门类聚合出多条条目、共享同一页面 URL；url 列不应保留唯一约束。
--      0005 脚本意图放宽，但云端疑似残留约束，本条再次幂等放宽为普通索引。
--
-- 回滚（仅在确需回退时，按反向顺序）：
--   revoke usage, select on sequence public.admission_info_versions_id_seq to service_role;
--   alter table public.admission_infos add constraint admission_infos_url_key unique (url);
--   alter table public.admission_infos drop constraint if exists admission_infos_college_fk;
-- =============================================================================

-- ============ 1. 历史版本表序列授权（service_role） ============
-- 直接授权已知 bigserial 序列名；再用 information_schema 兜底兼容其它命名。
grant usage, select on sequence public.admission_info_versions_id_seq to service_role;

do $$
declare s record;
begin
  for s in
    select sequence_name
    from information_schema.sequences
    where sequence_schema = 'public'
      and sequence_name like 'admission_info_versions%'
  loop
    execute format(
      'grant usage, select on sequence public.%I to service_role',
      s.sequence_name
    );
  end loop;
end $$;

-- ============ 2. admission_infos.url 放宽为普通索引（去掉唯一约束残留） ============
alter table public.admission_infos
  drop constraint if exists admission_infos_url_key;

create index if not exists admission_infos_url_idx on public.admission_infos (url);

-- ============ 3. 补齐 admission_infos.college_id 外键（关联 0017 学院表） ============
-- 既有行 college_id 默认 NULL，FK 对 NULL 放行，不回填虚假学院 ID。
alter table public.admission_infos drop constraint if exists admission_infos_college_fk;
alter table public.admission_infos
  add constraint admission_infos_college_fk
  foreign key (college_id) references public.admission_colleges(id) on delete restrict;

-- ============ 4. 复核（执行后在后台 SQL 编辑器跑，确认状态） ============
-- 序列授权：
--   select sequence_name, sequence_schema from information_schema.sequences
--     where sequence_name like 'admission_info_versions%';
--   select grantee, privilege_type from information_schema.role_usage_grants
--     where object_name = 'admission_info_versions_id_seq';
-- url 约束：应只剩普通索引 admission_infos_url_idx，无 admission_infos_url_key 唯一约束；
--   select conname, contype from pg_constraint where conrelid = 'public.admission_infos'::regclass;
-- college 外键：admission_infos_college_fk 存在。
