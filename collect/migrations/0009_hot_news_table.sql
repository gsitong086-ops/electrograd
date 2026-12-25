-- ElectroGrad 增量迁移：首页时政热点表（与招生资讯分表管理）
-- 说明：本脚本只新增 public.hot_news 表，不改动 admission_infos / admission_schools /
--       collection_runs / workspaces 及其任何现有数据。可重复执行。
-- 前端（匿名 / 已登录）只读；写入仅由 Edge Function 使用 service_role 完成（service_role 默认绕过 RLS）。

-- ============ 1. 时政热点条目 ============
create table if not exists public.hot_news (
  id            text primary key,
  title         text not null default '',
  summary       text not null default '',
  category      text not null default '政策资讯',
  publish_date  date,
  source        text not null default '',
  source_site   text not null default '',
  url           text not null default '',
  content_hash  text not null default '',
  status        text not null default '待核验',
  fetched_at    timestamptz not null default now()
);

create index if not exists hot_news_date_idx   on public.hot_news (publish_date desc);
create index if not exists hot_news_url_idx   on public.hot_news (url);
create index if not exists hot_news_cat_idx    on public.hot_news (category);

-- ============ 2. RLS 策略 ============
alter table public.hot_news enable row level security;

drop policy if exists "hot_news_read" on public.hot_news;
create policy "hot_news_read" on public.hot_news for select to anon, authenticated using (true);

-- 注：不在此开放匿名 / 登录用户的 insert/update/delete；时政热点采集写入只走后端 service_role。

-- ============ 3. 表级授权（RLS 策略之外，仍需授予角色表级权限） ============
grant all on public.hot_news to service_role;
grant select on public.hot_news to anon, authenticated;
