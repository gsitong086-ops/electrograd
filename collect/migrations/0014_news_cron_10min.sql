-- ElectroGrad 增量迁移 0014：时政热点后台采集频率调整为每 10 分钟（幂等，可重复执行）
-- 原则：只调整 cron.job.schedule，不改既有业务数据、不改 RLS、不改表结构。
-- 执行顺序：0001 … 0013 → 0014。
--
-- 权限实测（2026-12-25，Supabase 托管项目）：
--   - cron.job 表 owner / 超级用户为 supabase_admin；托管 postgres 角色 rolsuper=false，
--     对 cron.job 无 UPDATE 授权，直接 `update cron.job ...` 返回 42501 permission denied。
--   - 但 pg_cron 的受权函数 cron.alter_job(...) 对 postgres 可执行，应通过该函数改调度，
--     不要直接写表、不要绕过 RLS、不要使用 service_role 或暴露密钥。
--
-- 说明：
--   - jobid=2 为热点采集（collect-news）；本条把调度改为每 10 分钟一次。
--   - command（后端鉴权调用、函数地址）保持不变，本条只改 schedule。
--   - jobid=1（collect-admission-daily 招生采集）维持每日一次，不在此改动。
--   - 前端 10 分钟轮询、后台 10 分钟采集、Realtime 推送是三个独立机制，本条只影响后台采集调度。

select cron.alter_job(
  job_id  => 2,
  schedule => '*/10 * * * *'
);

-- 核对（执行后应看到 jobid=2 schedule = */10 * * * *，active = true）：
--   select jobid, jobname, schedule, active from cron.job order by jobid;

-- 回滚（如需要改回每 6 小时）：
--   select cron.alter_job(job_id => 2, schedule => '0 */6 * * *');
