-- 0007：阶段七届别口径修正——清歧义回填的入学年份
-- 原则：只 UPDATE data_year，不删除条目、不改写标题 / 日期 / URL / 备注等其它字段；可重复执行。
-- 口径：入学年份只能由标题中的显式年份（招生/硕士/研究生/简章等语境）确定；
--   标题无显式年份的条目，届别存疑，不凭发布日期回填 data_year，前端归入“届别待核验”。
--   国家线派生条目标题含确定年份，予以保留。

-- 1) 资讯条目：标题不含显式 4 位年份的，清空 data_year（待核验）
update public.admission_infos
set data_year = ''
where title !~ '20[0-9]{2}';

-- 2) 院校候选：名称与简章链接都不含年份的，清空 data_year（待核验）
update public.admission_schools
set data_year = ''
where name !~ '20[0-9]{2}'
  and coalesce(url, '') !~ '20[0-9]{2}';

-- 3) 复核查询（执行后可跑，不计入迁移）：
-- select data_year, count(*) from admission_infos group by data_year order by data_year desc nulls last;
-- select data_year, count(*) from admission_schools group by data_year order by data_year desc nulls last;
-- 标题无年份但 data_year 非空的残留（应为 0）：
-- select count(*) from admission_infos where title !~ '20[0-9]{2}' and coalesce(data_year,'') <> '';
