-- 0008：阶段八数据质量修正——对齐标题年份，隔离跨度年份与脏标题
-- 原则：只 UPDATE data_year，不删除条目、不改写标题 / 日期 / URL / 备注等其它字段；可重复执行。
-- 口径：
--   1) 标题为“单一年份”且与回填 data_year 不一致：以标题显式年份为准回填（可靠口径）；
--   2) 标题为年份跨度（如 2024－2035）或 HTML 锚点噪声片段：届别存疑，清空 data_year 归“待核验”；
--   国家线派生条目标题含确定年份且一致，予以保留。

-- 1) 单年标题：回填标题显式年份（跳过年份跨度）
update public.admission_infos
set data_year = substring(title from '20[0-9]{2}')
where title ~ '20[0-9]{2}'
  and title !~ '20[0-9]{2}\s*[-－—~至到]\s*20[0-9]{2}'
  and coalesce(data_year, '') <> substring(title from '20[0-9]{2}');

-- 2) 年份跨度 / HTML 标签噪声：清空 data_year（待核验）
update public.admission_infos
set data_year = ''
where title ~ '<[^>]+>'
   or title ~ '20[0-9]{2}\s*[-－—~至到]\s*20[0-9]{2}';

-- 复核查询（执行后可跑，不计入迁移）：
-- 仍与标题单年不一致的冲突残留应为 0：
-- select id, title, data_year from admission_infos
-- where title ~ '20[0-9]{2}' and title !~ '20[0-9]{2}\s*[-－—~至到]\s*20[0-9]{2}'
--   and coalesce(data_year,'') <> substring(title from '20[0-9]{2}');
-- 脏标题：
-- select id, title, data_year from admission_infos where title ~ '<[^>]+>';
-- 届别分布：
-- select data_year, count(*) from admission_infos group by data_year order by data_year nulls last;
