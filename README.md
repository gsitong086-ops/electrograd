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
    ├── migrations/                    # 数据库表、索引、RLS、Cron 迁移 SQL（0001–0023）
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
| admission_schools | 院校主表（名称、地区、官网/研究生院/通知链接、层次等） |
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

## 五、备份与恢复

见 [`docs/BACKUP_RECOVERY.md`](docs/BACKUP_RECOVERY.md)。登录后自动在云端留存历史备份（可查看/恢复）；前端面板另支持本地 JSON 导出、导入恢复、救援备份与回收站；采集数据的库内备份与回滚方式见该手册。

## 六、手册

- [`docs/USER_GUIDE.md`](docs/USER_GUIDE.md) — 使用手册：各视图操作、筛选收藏、同步与备份入口
- [`docs/MAINTENANCE.md`](docs/MAINTENANCE.md) — 维护手册：部署、调度、表结构、更新与排障
- [`docs/BACKUP_RECOVERY.md`](docs/BACKUP_RECOVERY.md) — 备份与恢复手册
