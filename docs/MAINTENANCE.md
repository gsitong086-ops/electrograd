# ElectroGrad 维护手册

> 项目：ElectroGrad 电子类考研学习工作台
> 远端仓库：https://github.com/gsitong086-ops/electrograd（main，根目录部署，HTTPS）
> 线上地址：https://gsitong086-ops.github.io/electrograd/
> Supabase project ref：`lwnbkndxgduitkxnscqx`

## 一、架构概览

```
官方公开页面（研招网 / 学信网 / 院校官网）
        │  定时抓取（仅后端 Edge Function，不经浏览器，规避 CORS）
        ▼
Supabase Edge Function（Deno）── 解析 → 去重 → 写入采集表
        │  匿名/登录用户只读（RLS）；workspaces 按 user_id 隔离
        ▼
GitHub Pages 静态单页 index.html（本地优先 + 可选账号云端同步）
```

原则：前端只读采集表；收藏 / 已读等交互状态留在本机；不重建 `workspaces` 表、不换 Supabase URL/Key、不改本地存储键与认证体系、不破坏离线与 Realtime。

## 二、目录与代码

```
index.html                          # 前端单页（视图、交互、本地/云端数据层）
docs/                               # 使用/维护/备份恢复手册
collect/
  supabase/functions/<slug>/index.ts  # 三枚后端函数
  migrations/0001..0026*.sql         # 表、索引、RLS、Cron、RPC 迁移
  round9/                             # 各轮验收报告与历史 SQL 快照
  COLLECTION_PLAN.md                  # 采集方案与边界
```

前端本地存储键：
- 主数据 `electrograd_workspace_2027_v2`（数据 version 4）
- 救援备份 `electrograd_rescue_v1`（含 `_<tag>` 分标签）
- 专注会话 `electrograd_focus_session_v1`

云端个人数据：`workspaces`（当前工作区，RLS `auth.uid()=user_id`）；`workspace_backups`（应用级云端历史备份，每账号保留最近 10 份，RLS 同口径，authenticated 仅 select/insert/delete）。

## 三、后端函数与调度

| 函数 slug | 当前版本 | Cron | 职责与去重口径 |
| --- | --- | --- | --- |
| collect-admission | v8 | `0 22 * * *`（每日 22:00 UTC） | 研招网栏目、国家线等；按 id 去重；批次终态幂等；失败隔离 |
| collect-news | v7 | `*/5 * * * *`（每 5 分钟） | 政策/院校/行业热点；按 **URL 跨来源、跨批次**去重（existingByUrl + 历史 URL 入 seenUrl）；同链接复用既有行与 content_hash |
| collect-school-notices | v12 | `0 */6 * * *`（每 6 小时） | 逐校通知；按 URL 跨批次去重；多层超时（RPC/直连/REST/body）、REST 重试 1 次、单源回退直连、runFinished 终态幂等、150s 墙钟兜底、409/23505 判为重复、prev 命中走 PATCH 保留归属 |

批次记录：`collection_runs`（admission/notices）、`hot_news_runs`（news），含状态、起止时间、item_count、错误信息。

## 四、数据库表

| 表 | 说明 |
| --- | --- |
| admission_schools | 院校主表（名称、region、city、unit_type〔高校/科研院所〕、website / grad_site / admission_office / brochure_url / catalog_url / reexam_url / scoreline_url / notice_url、code、entry_status；0024 扩充） |
| admission_infos | 简章/目录/大纲/分数线/复试/调剂/政策资讯 |
| admission_school_notices | 逐校通知（url 唯一索引 `admission_school_notices_url_uniq`） |
| admission_colleges | 学院（关联院校） |
| admission_majors | 专业（关联学院，data_year 年份口径） |
| admission_directions | 研究方向（关联专业） |
| admission_sources | 采集来源登记 |
| admission_info_versions | 信息变更历史版本 |
| collection_runs | admission/notices 批次 |
| hot_news | 时政热点/政策资讯 |
| hot_news_runs | 热点批次 |
| workspaces | 登录用户云端个人数据，RLS 四策略均 `auth.uid()=user_id` |
| admission_exam_subjects | 初试专业课择校记录（原始/标准化校名与专业、专业课名称/代码、组合、门数、层次、source_target_year/official_verified_year/year_status、change_year/change_status、verify_status、suspect_flag、追溯字段；FK `school_id→admission_schools(id) ON DELETE RESTRICT`，school_id 可空） |
| admission_exam_subject_versions | 择校科目记录版本快照（jsonb，FK `subject_id` cascade） |

### 择校数据导入流程（0025 表）

- 导入执行器：`collect/round11/import_exam_subjects.mjs`（无外部依赖、不直连数据库）。
- 原始《28 考研·全国电子/通信/集成电路初试专业课汇总》逐条整理成与表列对齐的 `exam_subjects_input.json`（数组）后，运行：
  `node collect/round11/import_exam_subjects.mjs --input <input.json> --out collect/round11`
- 执行器做必填校验、按去重唯一键判重（重复标 `dup-suspect` 只留首条）、统计单科/两科/多科与按学校/状态/异常分布，并生成 `exam_subjects_insert.sql`（`ON CONFLICT (id) DO NOTHING` 幂等）与 `exam_subject_versions.sql`（`change_kind='import'` 快照）。
- SQL 经 Supabase SQL 编辑器 / Management query 执行后，必须回读云端两表计数、按学校与组合分布，与 `summary.json` 核对；未核实字段保留空值与「待核验」标记，不猜代码、不猜域名。
- 空输入只产出 0 统计与空 SQL，不生成占位样例；导入不清库、不覆盖既有院校/专业/资讯/通知/workspace 数据。

RLS 现状（已审计）：全部 14 张表 `relrowsecurity=true`；采集表 anon+authenticated 仅 SELECT；无 anon 写策略；workspaces 用户只能读写自己的行。

## 五、部署与更新流程

### 5.1 前端（静态页面）

1. 在仓库根目录修改 `index.html`（前端唯一入口）。
2. 本地核对：浏览器打开 `index.html`，检查视图、筛选、备份、同步链路。
3. 普通 Git 提交并快进推送 `main`：
   - 代理（如直连超时）：`git config --global http.proxy socks5h://127.0.0.1:7897`
   - `git add -A` → `git commit -m "..."` → `git push origin main`
4. GitHub Pages 自动发布；拉取线上 `index.html` 比对 SHA256 与本地一致。

### 5.2 后端函数（Edge Function）

> 本机未安装 supabase CLI / psql / deno；当前通过 Supabase Management API（浏览器内 Dashboard 会话 JWT）部署。

1. 修改 `collect/supabase/functions/<slug>/index.ts`，提交并推送 main。
2. 从 main 分支 raw URL 取最新源码（避免手抄 base64 截断）。
3. 先 `?bundleOnly=1` 打包探测（201、无编译错误），**不算持久化**。
4. 去掉 `bundleOnly` 正式部署（multipart：`file=Blob(index.ts)`、`metadata={entrypoint_path:"index.ts"}`）。
5. GET `/functions` 回读：版本号递增且状态 `ACTIVE`，才算部署成功。
6. 不重写 Git 历史、不强制推送；函数密钥（`SUPABASE_SERVICE_ROLE_KEY`）仅后端 `Deno.env.get`，不得入前端。

### 5.3 数据库变更

- 新增表 / 索引 / RLS / Cron / RPC 一律写新的迁移 SQL（顺延 `0026_*.sql`），在 Supabase SQL 编辑器或管理查询执行。
- 线上数据修复前先建备份表（CTAS 快照），删除 / 更新后复核计数与外键完整性。

## 六、日常排障

| 现象 | 排查 |
| --- | --- |
| 资讯 / 院校不刷新 | 前端"刷新云端资讯"按钮；检查对应函数是否 ACTIVE、最近批次 `collection_runs`/`hot_news_runs` 是否 success |
| 批次一直 running | 查批次起止时间与错误信息；函数有墙钟兜底与终态幂等；若仍挂起，核对函数日志与预算 |
| 重复条目 | news 已按 URL 去重；若再出现，核对是否跨批次 URL 规范不一致（http/https、尾斜杠、参数） |
| 某院校链接为空 | 属未核验缺口，保留空值；由后端采集通道核验页面归属后回填，不在前端猜域名 |
| 前端 401 / 登录异常 | 检查 anon key 与 Supabase URL；账号数据受 RLS 隔离，新账号看不到他人 workspaces |

## 七、边界与禁止事项

- 不编造招生信息、官方链接、分数线；取不到留空并标注待核验。
- 不把 2027 目录冒充 2028；官方未发布前 2028 为空态。
- 不把本科目录冒充硕士目录。
- 不清库、不重置正式用户数据、不覆盖已有正确关联、不改 Cron 频率。
- 不泄露 service_role / 管理密钥 / JWT。
- 未实测项不得标记通过；受外部条件限制的事项列入待办，不阻塞整体交付。
