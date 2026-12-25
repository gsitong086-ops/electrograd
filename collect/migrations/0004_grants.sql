-- ElectroGrad 增量迁移：采集表表级 GRANT
-- 说明：RLS 策略不替代表级权限。0001 仅建表与 RLS，未授予表级 GRANT，
--       导致 service_role 写入、anon/authenticated 读取均 403。本脚本补齐授权，不改动数据。

-- 后端采集函数（service_role）：读写删
grant select, insert, update, delete on public.admission_infos   to service_role;
grant select, insert, update, delete on public.admission_schools to service_role;
grant select, insert, update, delete on public.collection_runs  to service_role;

-- 前端（匿名 / 已登录）：只读
grant select on public.admission_infos   to anon, authenticated;
grant select on public.admission_schools to anon, authenticated;
grant select on public.collection_runs  to anon, authenticated;
