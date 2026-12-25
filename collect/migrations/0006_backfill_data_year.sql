-- 0006：存量采集条目 data_year 增量回填
-- 原则：只 UPDATE 补 data_year，不删除、不改写标题 / 日期 / URL / 备注等其它字段；可重复执行。
-- 口径与 collect-admission 函数 inferAdmissionYear 保持一致：
--   - 标题在“招生/硕士/研究生/研考/考研/简章/统考”语境下出现显式年份，取该年份；
--   - 否则退回发布日期年份；政策类无强届别，按发布年归档；
--   - 院校候选按简章 URL 路径中的年份归档。
-- data_year 记录归档依据年份（入学年份 YYYY），不等于“本届”；28 届 = 2028 级，由前端按 data_year 判定。

-- 1) 资讯条目
update public.admission_infos
set data_year = coalesce(
  case when title ~ '招生|硕士|研究生|研考|考研|简章|统考'
       then (regexp_match(title, '20[0-9]{2}'))[1]
       else null end,
  to_char(publish_date, 'YYYY')
)
where coalesce(data_year, '') = '';

-- 2) 院校候选：按简章 URL 路径年份归档
update public.admission_schools
set data_year = coalesce(
  (regexp_match(url, '/(20[0-9]{2})'))[1],
  ''
)
where coalesce(data_year, '') = '';

-- 3) 复核查询（执行后可跑，不计入迁移）：
-- select data_year, count(*) from admission_infos group by data_year order by data_year desc;
-- select data_year, count(*) from admission_schools group by data_year order by data_year desc;
