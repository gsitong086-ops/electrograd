-- ElectroGrad 增量迁移（阶段十）：时政热点补充来源站内标识列
-- 说明：仅为 public.hot_news 增加可空的 source_id 列，用于去重依据（URL + 来源ID + 内容指纹）。
--       不删除、不改写任何现有记录；不影响 admission_infos / admission_schools / workspaces。可重复执行。

alter table public.hot_news
  add column if not exists source_id text not null default '';

-- 来源站内标识索引（普通索引，不建唯一约束，避免多栏目共享同一标识时冲突）
create index if not exists hot_news_source_id_idx on public.hot_news (source_site, source_id);

-- 既有授权保持不变：source_id 为普通列，无需额外表级授权。
