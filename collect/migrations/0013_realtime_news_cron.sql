-- ElectroGrad 增量迁移 0013：热点 Realtime 推送 + 热点采集频率（幂等，可重复执行）
-- 原则：只做必要的增量配置，不新增 / 删改既有业务数据；不改 admission_infos /
--       admission_schools / workspaces / admission_info_versions 的任何内容。
-- 执行顺序：0001 … 0012 → 0013。

-- ============ 1. 将 hot_news 加入 Realtime 发布 ============
-- 前端订阅 public.hot_news 的 INSERT 事件；未加入 publication 时 Realtime 收不到推送。
-- 幂等：已在发布中则跳过。
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename  = 'hot_news'
  ) then
    alter publication supabase_realtime add table public.hot_news;
  end if;
end $$;

-- ============ 2. 热点采集定时频率：由每 6 小时调整为每 1 小时 ============
-- 理由：7 个官方栏目页每小时轮询一次足以满足「新信息自动发现」；过频（30 分钟内）
--       更易触发目标站点反爬，且历史云端出口稳定性未按 30 分钟粒度验证。
-- 招生采集（jobid=1 collect-admission-daily）维持每日一次，不在此改动。
update cron.job
   set schedule = '0 * * * *'
 where jobid = 2
   and jobname = 'collect-news-every-6h';

-- 核对：
--   select jobid, jobname, schedule, active from cron.job order by jobid;
--   select tablename from pg_publication_tables where pubname='supabase_realtime';
