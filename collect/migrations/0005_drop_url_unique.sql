-- ElectroGrad 增量迁移：放宽 admission_infos.url 唯一约束
-- 说明：国家线按学科门类聚合出多条条目，共享同一页面 URL；
--       列级 unique 会导致这些条目 upsert 时 409 冲突。改为普通索引，不改动数据。

alter table public.admission_infos drop constraint if exists admission_infos_url_key;

create index if not exists admission_infos_url_idx on public.admission_infos (url);
