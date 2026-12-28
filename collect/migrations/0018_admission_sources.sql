-- =============================================================================
-- ElectroGrad 增量迁移 0018：校院级招生通知「来源登记」表
-- 配套 0017 关联模型：为每所院校 / 招生学院登记可追踪的官方公开入口与采集方式。
-- 原则：
--   * 只新增来源登记表，不改动既有表与数据；幂等可重复执行；
--   * method 取值：rss / html / api / page-watch；
--     - rss：稳定 RSS 源；api：官方公开接口；html：静态栏目页解析；
--       page-watch：仅做页面更新检测（标题/链接/指纹变化），不保证正文解析；
--     - manual-only：暂无法稳定自动采集，前端保留人工核验入口，不伪造采集成功；
--   * status：active / manual-only / failed / disabled；
--   * 前端（anon / authenticated）只读；写入仅由后端 Edge Function 使用 service_role；
--   * 单个来源失败隔离，错误记入 last_status / error，并在 collection_runs 留批次。
--
-- 回滚：drop table if exists public.admission_sources cascade;
-- =============================================================================

create table if not exists public.admission_sources (
  id              text primary key,
  school_id       text,                            -- 关联 admission_schools.id，可空
  college_id      text,
  label           text not null default '',   -- 栏目名称，如「研究生院招生公告」
  source_type     text not null default '',   -- 官网 / 研究生院 / 招生网 / 学院栏目
  method          text not null default 'html', -- rss / html / api / page-watch / manual-only
  url             text not null default '',
  selector        text not null default '',   -- html/page-watch 用的列表选择器（可空）
  status          text not null default 'manual-only',
  last_checked_at timestamptz,
  last_status     text not null default '',
  collected_count int  not null default 0,
  error           text not null default '',
  verified_at     timestamptz,
  note            text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);

create unique index if not exists admission_sources_url_uniq
  on public.admission_sources (url);
create index if not exists admission_sources_school_idx  on public.admission_sources (school_id);
create index if not exists admission_sources_college_idx on public.admission_sources (college_id);
create index if not exists admission_sources_status_idx  on public.admission_sources (status);

-- 来源 → 院校（非空才校验）
alter table public.admission_sources drop constraint if exists admission_sources_school_fk;
alter table public.admission_sources
  add constraint admission_sources_school_fk
  foreign key (school_id) references public.admission_schools(id) on delete restrict;

alter table public.admission_sources enable row level security;

drop policy if exists "admission_sources_read" on public.admission_sources;
create policy "admission_sources_read" on public.admission_sources for select to anon, authenticated using (true);

grant select, insert, update, delete on public.admission_sources to service_role;
grant select on public.admission_sources to anon, authenticated;
