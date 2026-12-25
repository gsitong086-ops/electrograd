-- ElectroGrad 增量迁移 0014：时政热点后台采集频率调整为每 10 分钟（幂等，可重复执行）
-- 原则：只调整 cron.job.schedule，不改既有业务数据、不改 RLS、不改表结构。
-- 执行顺序：0001 … 0013 → 0014。
--
-- 所需权限：本条为对 cron.job 的 UPDATE，需具备 pg_cron 作业管理权限的角色
--   （postgres / supabase_admin，或在 Supabase 后台 SQL Editor 以高权限角色执行）。
--   当前只读通道（supabase_read_only_user）对 cron.job 无 GRANT，执行会返回 42501 permission denied；
--   届时请勿绕过 RLS 或暴露密钥，由有权限的角色在后台执行本文件即可。
--
-- 说明：
--   - jobid=2 为热点采集（collect-news）；本条把调度改为每 10 分钟一次。
--   - command（后端鉴权调用、函数地址）保持不变，本条只改 schedule。
--   - jobid=1（collect-admission-daily 招生采集）维持每日一次，不在此改动。
--   - 前端 10 分钟轮询、后台 10 分钟采集、Realtime 推送是三个独立机制，本条只影响后台采集调度。

update cron.job
   set schedule = '*/10 * * * *'
 where jobid = 2
   and jobname = 'collect-news-every-6h';

-- 核对（执行后应看到 jobid=2 schedule = */10 * * * *，active = true）：
--   select jobid, jobname, schedule, active from cron.job order by jobid;

-- 回滚（如需要改回每 6 小时）：
--   update cron.job set schedule = '0 */6 * * *' where jobid = 2 and jobname = 'collect-news-every-6h';
