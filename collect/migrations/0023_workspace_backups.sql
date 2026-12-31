-- =============================================================================
-- ElectroGrad 增量迁移 0023：个人工作区云端历史备份表（应用级备份）
-- 原则：
--   * 不删除、不清空、不改写任何既有业务行；先对现有 workspaces 做快照；
--   * 可重复执行（幂等）：create if not exists / policy 先 drop if exists；
--   * 备份按用户隔离：RLS 策略 auth.uid()=user_id，用户只能读写自己的备份；
--   * 不引入 service_role / 服务端密钥到前端；前端仅持 anon publishable key。
-- 执行顺序：0001 … 0022 → 0023。
--
-- 回滚（仅在确需回退时）：
--   drop table if exists public.workspace_backups;
--   （快照表 public.workspaces_backup_20261231 保留作为回滚依据，确认稳定后可手动删除）
-- =============================================================================

-- ============ 1. 现有 workspaces 快照（回滚依据，不删除原表） ============
create table if not exists public.workspaces_backup_20261231 as
select * from public.workspaces;

-- ============ 2. 备份表 ============
create table if not exists public.workspace_backups (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users(id) on delete cascade,
  data         jsonb not null,                 -- 完整工作区快照（剔除只读采集段）
  version      integer not null,              -- 快照对应的数据结构版本
  backup_type  text not null default 'auto', -- auto / manual / on-login / restore-point
  summary      jsonb not null default '{}'::jsonb, -- 各业务键条数摘要，便于列表展示与完整性校验
  status       text not null default 'ok',   -- ok / failed
  error        text,
  created_at   timestamptz not null default now()
);

create index if not exists workspace_backups_user_created_idx
  on public.workspace_backups(user_id, created_at desc);

-- ============ 3. RLS：仅本人可读写自己的备份 ============
alter table public.workspace_backups enable row level security;

drop policy if exists "Users can read own backups"   on public.workspace_backups;
drop policy if exists "Users can insert own backups" on public.workspace_backups;
drop policy if exists "Users can delete own backups" on public.workspace_backups;

create policy "Users can read own backups"
  on public.workspace_backups for select using (auth.uid() = user_id);
create policy "Users can insert own backups"
  on public.workspace_backups for insert with check (auth.uid() = user_id);
create policy "Users can delete own backups"
  on public.workspace_backups for delete using (auth.uid() = user_id);

-- ============ 4. 表级授权（RLS 不替代表级权限） ============
-- 前端已登录用户（authenticated）：读、写、删自己的备份；anon 不授予。
grant select, insert, delete on public.workspace_backups to authenticated;

-- ============ 5. 复核（执行后在后台 SQL 编辑器跑） ============
-- 表与 RLS：
--   select relrowsecurity from pg_class where relname='workspace_backups';
--   select polname, polcmd from pg_policy p join pg_class c on p.polrelid=c.oid
--     where c.relname='workspace_backups' order by polname;
-- 快照行数应与 workspaces 一致：
--   select (select count(*) from workspaces) ws, (select count(*) from workspaces_backup_20261231) snap;
