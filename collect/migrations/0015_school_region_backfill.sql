-- ElectroGrad 增量迁移 0015：院校地区（region）正规化回填与核验状态留痕
-- 说明：只补全 region 为空的行，不覆盖已有非空地区；不删除任何院校 / 资讯 / 热点数据。
-- 41 所地区来自研招网历史采集种子同名匹配（与教育部公开省份口径一致，已逐校核对）；
-- 其余种子无地区的院校保持空值，标记「待核验」，不凭校名猜测。可重复执行（幂等）。

alter table public.admission_schools
  add column if not exists region_status      text not null default '',
  add column if not exists region_source       text not null default '',
  add column if not exists region_verified_at  timestamptz;

update public.admission_schools s set
  region            = v.region,
  region_status     = '已核验',
  region_source     = '研招网历史采集种子同名匹配',
  region_verified_at = now()
from (values
  ('上海交通大学','上海'),
  ('上海海洋大学','上海'),
  ('东南大学','江苏'),
  ('中国人民大学','北京'),
  ('中国劳动关系学院','北京'),
  ('中国民航大学','天津'),
  ('中国矿业大学','江苏'),
  ('云南大学','云南'),
  ('兰州大学','甘肃'),
  ('北京大学','北京'),
  ('北京邮电大学','北京'),
  ('华侨大学','福建'),
  ('南京理工大学','江苏'),
  ('厦门大学','福建'),
  ('哈尔滨工业大学','黑龙江'),
  ('哈尔滨理工大学','黑龙江'),
  ('嘉兴大学','浙江'),
  ('四川大学','四川'),
  ('大理大学','云南'),
  ('宁夏大学','宁夏'),
  ('山东大学','山东'),
  ('成都信息工程大学','四川'),
  ('武汉大学','湖北'),
  ('河南大学','河南'),
  ('河南理工大学','河南'),
  ('浙江大学','浙江'),
  ('浙江理工大学','浙江'),
  ('清华大学','北京'),
  ('湖北文理学院','湖北'),
  ('湖南大学','湖南'),
  ('电子科技大学','四川'),
  ('莆田学院','福建'),
  ('西北民族大学','甘肃'),
  ('西安交通大学','陕西'),
  ('西安工程大学','陕西'),
  ('辽宁科技大学','辽宁'),
  ('郑州大学','河南'),
  ('重庆大学','重庆'),
  ('长安大学','陕西'),
  ('集美大学','福建'),
  ('青海大学','青海')
) v(name, region)
where s.name = v.name and (s.region is null or s.region = '');

update public.admission_schools
  set region_status = '待核验', region_source = '', region_verified_at = null
where (region is null or region = '') and (region_status is null or region_status = '');
