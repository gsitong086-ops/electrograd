-- ElectroGrad 增量迁移：院校表补充学院 / 专业代码 / 学习方式 / 个人定位分层列
-- 顺序执行：0001 → 0002 → 0003；只新增列与索引，不改写现有数据，可重复执行。
-- 在 Supabase 后台 SQL 编辑器执行，或随 `supabase db push` 上线。

alter table public.admission_schools
  add column if not exists college       text not null default '',
  add column if not exists code         text not null default '',
  add column if not exists degree        text not null default '',
  add column if not exists tier_label    text not null default '';

create index if not exists admission_schools_code_idx on public.admission_schools (code);

-- 说明：
--   tier_label 为用户个人定位（冲刺 / 稳妥 / 保底），属本机账号数据；
--   后端采集行该列留空，个人分层通过本机 / 云端 workspace 记录，不在采集表内统一维护。
