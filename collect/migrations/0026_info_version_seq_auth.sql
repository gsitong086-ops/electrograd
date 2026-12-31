-- =============================================================================
-- ElectroGrad 增量迁移 0026：补齐历史版本表序列对 authenticated 的授权（幂等）
-- 原则：只补授权，不删除、不改写任何既有业务行；grant 重复执行无害。
--
-- 背景：
--   0019 已为 service_role 补授 admission_info_versions_id_seq 的 USAGE/SELECT，
--   但漏授 authenticated；早期批次曾出现
--   403 permission denied for sequence admission_info_versions_id_seq。
--   本轮（2027-01-01）回读核验：service_role 已有权限，authenticated 仍缺。
--   本迁移把 authenticated 一并补齐，与表级 SELECT/INSERT/DELETE 授权口径对齐。
--
-- 执行顺序：0001 … 0025 → 0026。
-- 回滚（仅在确需回退时）：
--   revoke usage, select on sequence public.admission_info_versions_id_seq to authenticated;
-- =============================================================================

-- ============ 1. 历史版本表序列授权（authenticated + service_role 兜底） ============
grant usage, select on sequence public.admission_info_versions_id_seq to authenticated, service_role;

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
      'grant usage, select on sequence public.%I to authenticated, service_role',
      s.sequence_name
    );
  end loop;
end $$;

-- ============ 2. 复核（执行后在后台 SQL 编辑器跑） ============
-- select has_sequence_privilege('authenticated','admission_info_versions_id_seq','usage')  as auth_usage,
--        has_sequence_privilege('authenticated','admission_info_versions_id_seq','select') as auth_select,
--        has_sequence_privilege('service_role','admission_info_versions_id_seq','usage')  as svc_usage;
-- 期望：auth_usage = true, auth_select = true, svc_usage = true。
