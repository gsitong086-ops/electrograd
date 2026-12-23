-- ElectroGrad 增量迁移：院校专业科目 / 数据年份字段 + 定时调度（可选）
-- 在 Supabase 后台 SQL 编辑器执行；与 0001 顺序执行，不改动现有数据。

-- ============ 1. 院校表补充：专业课科目、数据年份 ============
alter table public.admission_schools
  add column if not exists exam_subjects text not null default '',
  add column if not exists data_year      text not null default '';

-- ============ 2. 信息条目补充：数据年份 ============
alter table public.admission_infos
  add column if not exists data_year text not null default '';

-- ============ 3.（可选）定时调度：用 pg_cron 定期调用采集 Function ============
-- 前提：Supabase 项目已启用 pg_cron（Database → Extensions → 开启 pg_cron）。
-- 说明：定时任务以 service_role 绕过 RLS；Function 侧再用 MANAGEMENT_SECRET 校验调用方。
-- 下面把 <FUNCTION_URL> 与 <MANAGEMENT_SECRET> 替换为实际值后再执行。
--
-- create extension if not exists pg_cron;
--
-- select cron.schedule(
--   'collect-admission-daily',
--   '0 6 * * *',            -- 每天 06:00（服务器时区）；可按需要改
--   $$
--   select net.http_post(
--     url     := '<FUNCTION_URL>',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-management-secret', '<MANAGEMENT_SECRET>'
--     ),
--     body    := jsonb_build_object('trigger', 'cron')
--   );
--   $$
-- );
--
-- 查看 / 移除定时任务：
--   select * from cron.job;
--   select cron.unschedule('collect-admission-daily');
--
-- 注意：net.http_post 依赖 pg_net 扩展（Database → Extensions 开启 pg_net）。
-- 若项目未开放 pg_cron / pg_net，可改用 Supabase 后台的 Edge Function 定时触发器，
-- 或在本地用计划任务运行 collect/collect.mjs，口径与本 Function 一致。
