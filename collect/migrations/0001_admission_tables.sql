-- ElectroGrad 采集信息表迁移（一期：研招网公开栏目）
-- 说明：本脚本只新增 admission_* 表，不改动现有 workspaces 表及其数据。
-- 在 Supabase 后台 SQL 编辑器，或 `supabase db push` 时执行。

-- ============ 1. 采集信息条目 ============
create table if not exists public.admission_infos (
  id            text primary key,
  title         text not null default '',
  type          text not null default '招生简章',
  publish_date  date,
  source        text not null default '',
  url           text unique,
  status        text not null default '待核验',
  note          text not null default '',
  source_site    text not null default '',
  content_hash  text not null default '',
  fetched_at    timestamptz not null default now()
);

create index if not exists admission_infos_type_idx   on public.admission_infos (type);
create index if not exists admission_infos_date_idx   on public.admission_infos (publish_date desc);
create index if not exists admission_infos_url_idx    on public.admission_infos (url);

-- ============ 2. 采集院校信息 ============
create table if not exists public.admission_schools (
  id            text primary key,
  name          text not null default '',
  region        text not null default '',
  major         text not null default '',
  research      text not null default '',
  quota         text not null default '',
  score_line    text not null default '',
  url           text not null default '',
  note          text not null default '',
  source_site   text not null default '',
  fetched_at    timestamptz not null default now()
);

create index if not exists admission_schools_name_idx   on public.admission_schools (name);
create index if not exists admission_schools_region_idx  on public.admission_schools (region);

-- ============ 3. 采集批次记录 ============
create table if not exists public.collection_runs (
  run_id        uuid primary key default gen_random_uuid(),
  started_at    timestamptz not null default now(),
  finished_at   timestamptz,
  source        text not null default '',
  item_count    int  not null default 0,
  status        text not null default 'running',
  error         text not null default ''
);

-- ============ 4. RLS 策略 ============
-- 前端（匿名/已登录）只读；写入仅由 Edge Function 使用 service_role 完成（service_role 默认绕过 RLS）。
alter table public.admission_infos   enable row level security;
alter table public.admission_schools enable row level security;
alter table public.collection_runs   enable row level security;

drop policy if exists "admission_infos_read"   on public.admission_infos;
create policy "admission_infos_read"   on public.admission_infos   for select to anon, authenticated using (true);

drop policy if exists "admission_schools_read" on public.admission_schools;
create policy "admission_schools_read" on public.admission_schools for select to anon, authenticated using (true);

drop policy if exists "collection_runs_read"   on public.collection_runs;
create policy "collection_runs_read"   on public.collection_runs   for select to anon, authenticated using (true);

-- 注：不在此开放匿名/登录用户的 insert/update/delete；采集写入只走后端 service_role。
