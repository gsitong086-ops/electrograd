-- ElectroGrad 增量迁移 0012：28 届届别隔离配套 —— 信息变更历史版本表 + 院校官方入口字段
-- 原则：只新增表 / 列 / 索引 / 策略，不删除、不改写既有数据；可重复执行（幂等）。
-- 执行顺序：0001 … 0011 → 0012。

-- ============ 1. 招生信息变更历史版本表 ============
-- 采集到某条信息内容发生变化（content_hash 不同）时，先把旧快照写入本表，
-- 再 upsert 最新条目；历史版本保留，不静默覆盖。
create table if not exists public.admission_info_versions (
  id            bigserial primary key,
  info_id       text not null default '',
  title         text not null default '',
  type          text not null default '',
  data_year     text not null default '',
  publish_date  date,
  source        text not null default '',
  url           text not null default '',
  status        text not null default '',
  note          text not null default '',
  source_site   text not null default '',
  snapshot      jsonb,
  content_hash  text not null default '',
  change_reason text not null default 'updated',
  captured_at   timestamptz not null default now()
);

create index if not exists admission_info_versions_info_idx on public.admission_info_versions (info_id);
create index if not exists admission_info_versions_time_idx on public.admission_info_versions (captured_at desc);

alter table public.admission_info_versions enable row level security;

drop policy if exists "admission_info_versions_read" on public.admission_info_versions;
create policy "admission_info_versions_read" on public.admission_info_versions
  for select to anon, authenticated using (true);
-- 写入仅由后端 Edge Function 使用 service_role（绕过 RLS）完成，不开放匿名 / 登录写。

-- ============ 2. 院校表补充官方入口字段（本轮不回填，留空待官方来源核验） ============
-- website     学校官网
-- grad_site   研究生院 / 研究生招生网
-- notice_url  招生工作 / 招生公告栏目
-- 无可靠官方来源时留空字符串；前端显式提示「暂未找到官方页面」，不凭校名拼接域名。
alter table public.admission_schools
  add column if not exists website    text not null default '',
  add column if not exists grad_site text not null default '',
  add column if not exists notice_url text not null default '';

-- ============ 3. 状态口径（说明性，不加 CHECK 约束以兼容存量数据） ============
-- admission_infos.status 取值口径：
--   已发布        官方页面已发布、条目已核验（存量「已核验」前端按已发布展示）
--   待核验        已采集入库，内容 / 届别待人工对照官方公示
--   官方暂未公布  28 届对应栏目官方尚未发布（前端占位提示，不生成占位条目）
--   采集失败      后端本轮采集该来源 / 栏目失败，错误见 collection_runs.error
-- 历史年份（2027 级及以前）与当前目标届（2028 级）以前端 data_year + 标题年份双重判定，
-- 二者冲突归「届别待核验」，不得仅凭发布年份认定届别。

-- ============ 4. 表级 GRANT（RLS 不替代表级权限，幂等） ============
-- 后端 service_role 写入历史版本快照；前端匿名 / 登录只读。
grant select, insert, update, delete on public.admission_info_versions to service_role;
grant select on public.admission_info_versions to anon, authenticated;
