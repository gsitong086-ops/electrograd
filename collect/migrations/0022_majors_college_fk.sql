-- =============================================================================
-- ElectroGrad 增量迁移 0022：补齐 admission_majors.college_id 外键约束
-- 原则：
--   * 幂等：drop constraint if exists 再 add；不删除、不改写任何既有业务行；
--   * college_id 允许 NULL，NULL 不参与 FK 校验；空值必须用 NULL，不用空串；
--   * 0017 已建 majors.school_id、colleges.school_id、directions.major_id 等约束，
--     唯 majors.college_id 列存在但未建外键，本条补齐，避免学院—专业错误映射；
--   * 三表当前 0 行，补 FK 不会有孤儿行阻塞。
--
-- 执行顺序：0001 … 0021 → 0022。
-- 回滚（仅在确需回退时）：
--   alter table public.admission_majors drop constraint if exists admission_majors_college_fk;
-- =============================================================================

alter table public.admission_majors
  drop constraint if exists admission_majors_college_fk;

alter table public.admission_majors
  add constraint admission_majors_college_fk
  foreign key (college_id) references public.admission_colleges(id) on delete restrict;

-- 复核（执行后跑）：
--   select conname, conrelid::regclass, confrelid::regclass
--     from pg_constraint where conname = 'admission_majors_college_fk';
