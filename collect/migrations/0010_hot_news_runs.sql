-- ElectroGrad 增量迁移：时政热点采集批次表（与招生资讯 collection_runs 分表）
-- 说明：只新增 public.hot_news_runs，不改动 admission_infos / admission_schools /
--       collection_runs / workspaces / hot_news 及其任何现有数据。可重复执行。
-- 用途：记录每次 collect-news 运行的采集 / 入库计数与错误，便于观测与排障；
--       前端不读取本表，仅后端 service_role 写入，匿名 / 登录用户只读。

create table if not exists public.hot_news_runs (
  run_id      uuid primary key default gen_random_uuid(),
  started_at  timestamptz not null default now(),
  finished_at timestamptz,
  source      text not null default 'yz.chsi.com.cn',
  collected   int  not null default 0,
  inserted    int  not null default 0,
  updated     int  not null default 0,
  skipped     int  not null default 0,
  status      text not null default 'running',
  error       text not null default ''
);

create index if not exists hot_news_runs_started_idx on public.hot_news_runs (started_at desc);

alter table public.hot_news_runs enable row level security;

drop policy if exists "hot_news_runs_read" on public.hot_news_runs;
create policy "hot_news_runs_read" on public.hot_news_runs for select to anon, authenticated using (true);

-- 注：不开放匿名 / 登录用户的 insert/update/delete；批次记录只走后端 service_role。

-- 表级授权（RLS 策略之外，仍需授予角色表级权限）
grant all on public.hot_news_runs to service_role;
grant select on public.hot_news_runs to anon, authenticated;
