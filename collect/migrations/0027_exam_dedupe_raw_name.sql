-- =============================================================================
-- ElectroGrad 增量迁移 0027：择校记录唯一索引纳入原始校名（raw_school_name）
-- 背景：《28考研·全国电子/通信/集成电路考研初试专业课汇总》中同一院校存在
--       简称条目（如 北航802）与全称条目（北京航空航天大学802）两条原始记录，
--       组合与代码相同但原始名称不同。按“原始每条独立保留、不按校名简单去重”口径，
--       两条都需入库并标 dup-suspect 待人工核验；旧唯一索引仅按 std_school_name
--       判定，会把这两条误判为唯一冲突。
-- 调整：唯一键学校维度改为 原始校名 + 标准化校名，其余维度不变；不删除、不改写既有数据。
-- 幂等：drop if exists 后重建；可回滚。
-- 回滚：
--   drop index if exists public.admission_exam_subjects_dedupe_uniq;
--   create unique index admission_exam_subjects_dedupe_uniq on public.admission_exam_subjects
--     (coalesce(school_id,''), coalesce(std_school_name,''), coalesce(std_major_name,''),
--      subject_combo, coalesce(subject_code,''), source_target_year);
-- =============================================================================

drop index if exists public.admission_exam_subjects_dedupe_uniq;

create unique index if not exists admission_exam_subjects_dedupe_uniq
  on public.admission_exam_subjects (
    coalesce(school_id, ''::text),
    coalesce(raw_school_name, ''::text),
    coalesce(std_school_name, ''::text),
    coalesce(std_major_name, ''::text),
    subject_combo,
    coalesce(subject_code, ''::text),
    source_target_year
  );
