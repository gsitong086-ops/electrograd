# ElectroGrad｜电子类考研学习工作台

线上地址：https://gsitong086-ops.github.io/electrograd/

个人考研信息与备考工作台：登录后以 Supabase 云端为准自动同步，LocalStorage 仅作缓存与离线辅助；政策、简章、目录、分数线、院校通知与时政热点由 Supabase 定时函数采集入库，前端只读展示。

## 一、本地启动

本项目前端为纯静态页面，无构建步骤、无 npm 依赖。

- 直接打开：用浏览器打开 `index.html`（`file://` 可交互；采集数据需联网从 Supabase 读取）。
- 本地静态服务（可选）：在仓库根目录执行任意静态服务器，例如
  - `npx serve .` 或 `python -m http.server 8080`，再访问 `http://localhost:8080/`。
- 部署：GitHub Pages，仓库根目录发布，站点子路径 `/electrograd/`。

## 二、目录结构

```
deploy/
├── index.html                         # 前端单页应用（视图、交互、本地/云端数据层）
├── vendor/                            # 前端第三方静态资源（如需）
├── docs/                              # 使用手册、维护手册、备份恢复手册
└── collect/
    ├── supabase/functions/
    │   ├── collect-admission/          # 研招网栏目/国家线采集（v8）
    │   ├── collect-news/              # 政策/院校/行业热点采集（v7）
    │   └── collect-school-notices/    # 院校通知采集（v12）
    ├── migrations/                    # 数据库表、索引、RLS、Cron 迁移 SQL（0001–0025）
    ├── round9/                        # 各轮验收报告与历史 SQL 快照
    └── COLLECTION_PLAN.md             # 采集方案与边界说明
```

## 三、后端调度（Supabase Edge Functions + Cron）

| 函数 | 版本 | 调度 | 职责 |
| --- | --- | --- | --- |
| collect-admission | v8 | 每日 22:00 UTC（`0 22 * * *`） | 研招网栏目、国家线等公开信息采集入库 |
| collect-news | v7 | 每 5 分钟（`*/5 * * * *`） | 政策资讯、院校动态、行业热点采集，按 URL 跨源/跨批次去重 |
| collect-school-notices | v12 | 每 6 小时（`0 */6 * * *`） | 逐校通知采集，按 URL 去重，超时/重试/终态幂等 |

- 采集仅抓取官方公开页面；取不到的字段留空并标注"待核验"，不生成推测数据。
- 批次记录写入 `collection_runs` / `hot_news_runs`，含状态、时间、条目数、错误信息。
- 函数使用 `SUPABASE_SERVICE_ROLE_KEY`（平台注入，仅后端）写入；前端只持有匿名 publishable key，受 RLS 约束只读采集表、只访问自己的 `workspaces` 行。

## 四、数据库表

| 表 | 说明 |
| --- | --- |
| admission_schools | 院校主表（名称、地区、城市、单位类型〔高校/科研院所〕、官网/研究生院/研招办/简章/目录/复试/分数线链接、层次、核验状态） |
| admission_infos | 简章、目录、大纲、分数线、复试、调剂、政策资讯条目 |
| admission_school_notices | 逐校通知 |
| admission_colleges | 学院（关联院校） |
| admission_majors | 专业（关联学院，含年份口径） |
| admission_directions | 研究方向（关联专业） |
| admission_sources | 采集来源登记 |
| admission_info_versions | 信息变更历史版本 |
| collection_runs | admission/notices 采集批次 |
| hot_news | 时政热点/政策资讯 |
| hot_news_runs | 热点采集批次 |
| workspaces | 登录用户云端个人数据（RLS 按 `user_id` 隔离） |
| workspace_backups | 应用级云端历史备份（每账号保留最近 10 份，RLS 同口径隔离） |
| admission_exam_subjects | 初试专业课择校记录（原始/标准化校名、专业、专业课名称与代码、科目组合、门数、层次、年份、改考标记、核验状态、追溯信息；school_id 可空，未唯一匹配进待匹配列表不丢弃） |
| admission_exam_subject_versions | 择校科目记录的版本快照（jsonb，随官方目录核验变更留痕） |

### 院校库收录口径（0024 扩充后）

- 云端 `admission_schools` 共 **936** 所：原有 70 所（已含部分官网/研究生院/简章链接与院校代码）+ 增量 866 所；其中 **高校 755**、**科研院所 181**，覆盖 31 个省级行政区。
- 增量条目来源为研招网招生单位清单（2026-12 种子），`entry_status='pending'`，**招生资格、官网域名、院校代码、城市、简章/目录/复试/分数线链接均未逐条官方核验**；详情页空槽位统一显示"待核验"，不猜域名、不填推测值。
- 前端院校库支持地区、层次、**单位类型（高校/科研院所）**、定位、专业方向、考试科目、届别筛选与关键词检索；研招网入口（简章/硕士目录检索）为公开可点链接。
- 2028 级官方目录尚未公布，专业目录与届别口径保持 2027/往届隔离，不用往届数据冒充 2028。

### 初试专业课择校数据库（0025 新增）

- 前端「择校中心 → ✎ 专业课择校」为独立数据层，与既有 936 所院校库关联但不割裂：记录可按专业课名称、代码、科目组合、校名、省份、高校/院所、层次、届别、27 改考标记、核验状态筛选，支持「按学校看科目 / 按科目找学校」双视图、多校对比、收藏组合、分页与跳转既有院校详情。
- 核验状态分级：A 原始资料记录 / B 已标准化 / C 已匹配院校 / D 已找到官方目录 / E 已核实官方科目 / F 官方与原始不一致 / G 暂无法核实；A/B/C 不显示为官方已确认。
- 年份严格隔离：资料面向 2028 考研（`source_target_year='2028'`），未找到 2028 官方目录前 `official_verified_year=NULL`、`year_status='待官方目录核验'`；2027 改考单独存 `change_year=2027` 与 `change_status`，不冒充 2028 官方数据。
- 原始校名/简称、原始专业课名称（含疑似错字）、整行文本与编号完整保留，标准化字段另存，不覆盖原始值；无法唯一匹配院校的记录 `school_id` 为空、进入待匹配列表，不丢弃。
- 采集表前端只读，写入仅由后端 service_role 完成；当前记录待原始择校资料解析导入，空态明确标注"尚未导入"，不填演示数据。

## 五、备份与恢复

见 [`docs/BACKUP_RECOVERY.md`](docs/BACKUP_RECOVERY.md)。登录后自动在云端留存历史备份（可查看/恢复）；前端面板另支持本地 JSON 导出、导入恢复、救援备份与回收站；采集数据的库内备份与回滚方式见该手册。

## 六、手册

- [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) — 使用手册：各视图操作、筛选收藏、同步与备份入口
- [`docs/MAINTENANCE.md`](docs/MAINTENANCE.md) — 维护手册：部署、调度、表结构、更新与排障
- [`docs/BACKUP_RECOVERY.md`](docs/BACKUP_RECOVERY.md) — 备份与恢复手册
