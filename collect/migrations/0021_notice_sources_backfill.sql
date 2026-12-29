-- =============================================================================
-- ElectroGrad 增量迁移 0021：校院通知来源登记（第二批 19 所）
-- 原则：仅登记本机实测 HTTP 200、标题与域名归属一致的官方研招/招生栏目页。
--   * method=html，status=active，source_type='招生网'；
--   * 幂等：on conflict (id) do update，重复执行不重复插入；
--   * 失败来源由 collect-school-notices 单源隔离写回 last_status/error；
--   * 不改动既有 6 条来源与任何招生资讯/热点数据。
-- 回滚：delete from public.admission_sources where id like 'src_%_yz' and id in (...本批 id...);
-- 核验时间：2026-12-29
-- =============================================================================

insert into public.admission_sources
  (id, school_id, label, source_type, method, url, status, last_status, verified_at, note)
values
  ('src_30094cd22_yz','30094cd22','东南大学研究生招生网','招生网','html','https://yzb.seu.edu.cn/','active','', now(), '2026-12-29 实测 200，标题=研究生招生网'),
  ('src_781460722_yz','781460722','中国矿业大学研究生招生网','招生网','html','https://yz.cumt.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_02ae1ad42_yz','02ae1ad42','中国农业大学研招网','招生网','html','https://yz.cau.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_22919f5b2_yz','22919f5b2','华侨大学研究生招生信息网','招生网','html','http://yjszs.hqu.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_5152b6722_yz','5152b6722','厦门大学招生网','招生网','html','https://zs.xmu.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_39c8f3082_yz','39c8f3082','郑州大学研究生招生网','招生网','html','https://yz.zzu.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_20353d152_yz','20353d152','西南财经大学研究生招生网','招生网','html','https://yz.swufe.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_154b807e2_yz','154b807e2','西安交通大学研招网','招生网','html','https://yz.xjtu.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_356796d92_yz','356796d92','浙江理工大学研招网','招生网','html','https://gradadmission.zstu.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_1dfdbe692_yz','1dfdbe692','安徽师范大学研招网','招生网','html','https://yz.ahnu.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_2a29e0e52_yz','2a29e0e52','江苏师范大学研招网','招生网','html','http://yjszs.jsnu.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_6a9ecc3f2_yz','6a9ecc3f2','山东财经大学研招网','招生网','html','https://yjszs.sdufe.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_0ce20cda2_yz','0ce20cda2','南方医科大学研招网','招生网','html','https://portal.smu.edu.cn/yzw/','active','', now(), '2026-12-29 实测 200'),
  ('src_1d279cce2_yz','1d279cce2','集美大学研招网','招生网','html','https://zsb.jmu.edu.cn/yjszs.htm','active','', now(), '2026-12-29 实测 200'),
  ('src_7dfc7b052_yz','7dfc7b052','兰州大学研招网','招生网','html','https://yz.lzu.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_213a74da2_yz','213a74da2','哈尔滨工业大学研招网','招生网','html','https://yzb.hit.edu.cn/','active','', now(), '2026-12-29 实测 200'),
  ('src_13627f822_yz','13627f822','南京理工大学研招网','招生网','html','https://gs.njust.edu.cn/zsw/','active','', now(), '2026-12-29 实测 200'),
  ('src_7b296fd82_yz','7b296fd82','西北民族大学研招网','招生网','html','https://www.xbmu.edu.cn/yz/','active','', now(), '2026-12-29 实测 200'),
  ('src_3ee777752_yz','3ee777752','嘉兴大学研招网','招生网','html','https://yzw.zjxu.edu.cn/index.htm','active','', now(), '2026-12-29 实测 200')
on conflict (id) do update
  set label       = excluded.label,
      source_type = excluded.source_type,
      method      = excluded.method,
      url         = excluded.url,
      status      = excluded.status,
      note        = excluded.note,
      updated_at  = now();
