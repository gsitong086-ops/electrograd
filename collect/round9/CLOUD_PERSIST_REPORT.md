# ElectroGrad 云端数据持久化与自动备份专项 · 最终验收报告

> 日期：2026-12-31
> 基线：`db95c312ff71cbe47eb5c8aac1b8cde805073198`
> 代码提交：`01be74cb76739f0470d691c887c275f78d5f7c95`（main，普通快进推送，未重写历史）
> 含报告最终 HEAD：`b20401fbe663388c3f60f3fe1aabc325d767e689`
> 线上：https://gsitong086-ops.github.io/electrograd/
> Supabase project：`lwnbkndxgduitkxnscqx`

## 一、总体结论

在既有定版基线上做增量补全，未重建项目、未重写前端、未改动已通过功能。

- **已落地**：登录后以云端 `workspaces` 为准自动同步；应用级云端历史备份（表 `workspace_backups`）已建表、授权、RLS 隔离并接入前端备份视图；离线显式提示；文档口径同步；既有云端数据全部保留未动。
- **当前可正式使用**：未登录为本地离线模式；登录后个人数据自动同步到云端，LocalStorage 仅作缓存/离线辅助。
- **仍受外部条件阻塞、未做浏览器实测的项**：登录态读写链路、跨设备/跨浏览器一致性、清缓存恢复、备份创建与恢复实测、跨账号 RLS 隔离实测、手机真机。原因见第六节，均未伪造通过。

> 判定：在当前账号条件与套餐权限内，云端持久化架构与应用级云端备份已达到可长期使用的交付标准；剩余阻塞项均为"缺测试账号/缺第二设备/真机条件/官方数据尚未发布"，不阻塞其他交付。

## 二、云端数据存储结构与覆盖范围

### 2.1 个人数据（按账号隔离，RLS `auth.uid()=user_id`）

| 云端对象 | 内容 | 说明 |
| --- | --- | --- |
| `public.workspaces` | 当前工作区全量个人数据：任务、课程、学习资料、日程、信息、院校、专注记录、回收站、画像、个人设置 | 登录态以云端为准，自动同步；乐观锁按 `updated_at`、并发锁、冲突保留本地救援副本 |
| `public.workspace_backups` | 工作区历史快照（jsonb）+ 类型 + 条数摘要 + 状态/错误 + 时间戳 | 应用级云端备份，每账号保留最近 10 份，RLS 同口径隔离 |

### 2.2 只读采集段（不进个人工作区/个人备份）

`admission_schools`、`admission_infos`、`admission_school_notices`、`admission_colleges`、`admission_majors`、`admission_directions`、`admission_sources`、`admission_info_versions`、`hot_news`、批次表。由后端定时函数采集入库，前端只读展示；其备份以库内快照表为准。

### 2.3 本地 LocalStorage 定位（缓存/离线辅助，非唯一数据源）

- 主数据键 `electrograd_workspace_2027_v2`（version 4）
- 救援副本 `electrograd_rescue_v1`（`_<tag>` 分标签）
- 专注会话 `electrograd_focus_session_v1`

## 三、本轮实施清单（最小改动）

### 3.1 数据库迁移 `collect/migrations/0023_workspace_backups.sql`（已在云端执行，幂等可重跑）

1. 先 CTAS 现有 `workspaces` 快照到 `public.workspaces_backup_20261231`（回滚依据，未删除原表）。
2. 建 `public.workspace_backups`：`id uuid PK`、`user_id uuid references auth.users(id) on delete cascade`、`data jsonb`、`version integer`、`backup_type text`、`summary jsonb`、`status text`、`error text`、`created_at timestamptz`。
3. 索引 `workspace_backups_user_created_idx(user_id, created_at desc)`。
4. RLS 开启，三策略：读 / 插入 / 删除均 `auth.uid()=user_id`。
5. 表级授权：`authenticated` 仅 `select/insert/delete`；`anon` 不授权。

### 3.2 前端（index.html，增量插入）

- 备份服务函数：快照构建、完整性校验、摘要、取当前用户、创建备份、超量清理、列表加载/渲染、恢复。
- 备份视图新增「云端历史备份」卡片：手动备份按钮、刷新、列表容器；进入备份视图挂载 `loadCloudBackups()`。
- 触发时机：`on-login`（登录加载成功后一次）、`auto`（页面期间定时，已登录且有未同步修改且距上次 ≥30 分钟）、`manual`（手动）、`restore-point`（恢复前自动留底）。
- 账号切换时重置登录备份标志与自动备份时间戳。
- 补充 `offline` 事件显式离线提示；`online` 恢复后按既有逻辑回写同步。
- 备份面板与云端状态文案改为"登录后以云端为准 + 云端历史备份"口径。

### 3.3 文档同步

`README.md`、`docs/USER_GUIDE.md`、`docs/MAINTENANCE.md`、`docs/BACKUP_RECOVERY.md`：云端优先、LocalStorage 定位、云端备份章节、迁移编号 0023、备份表登记。

## 四、已验证项（通过，附证据）

### 4.1 数据库结构与权限（Management API 只读回读）

| 校验项 | 结果 |
| --- | --- |
| `workspace_backups` 列齐全 | 9 列：id/user_id/data/version/backup_type/summary/status/error/created_at ✓ |
| RLS 开启 | `relrowsecurity = true` ✓ |
| RLS 策略 | 读 / 插入 / 删除 三条，条件 `auth.uid()=user_id` ✓ |
| `authenticated` 授权 | select=true、insert=true、delete=true ✓ |
| `anon` 授权 | select=false、insert=false、delete=false ✓ |
| 匿名直连 REST | 401 `permission denied for table workspace_backups`（表级授权 + RLS 双保险）✓ |
| 备份表现有数据 | 0 行，无脏备份 ✓ |
| 回滚快照表 | `workspaces_backup_20261231` 1 行 ✓ |
| 既有工作区 | `workspaces` 1 行，uid 前缀 `701d65ea`，`updated_at 2026-12-21 07:50:26`，本轮未改动 ✓ |

### 4.2 既有采集数据未被改动（回读计数）

| 表 | 基线 | 本轮回读 |
| --- | --- | --- |
| admission_schools | 70 | 70 ✓ |
| admission_infos | 224 | 224 ✓ |
| admission_school_notices | 572 | 572 ✓ |
| hot_news | 513 | 513 ✓ |
| admission_colleges | 76 | 76 ✓ |
| admission_majors | 400 | 400 ✓ |
| admission_directions | 930 | 930 ✓ |
| 2028 目录 | 0 | 0（官方未发布，未伪造）✓ |

### 4.3 前端本地与线上回归

| 校验项 | 结果 |
| --- | --- |
| 内联脚本语法（3 个 script 块） | 0 语法错误 ✓ |
| 本地静态页加载 | 无 error；备份按钮/列表容器就位 ✓ |
| 未登录防护分支 | 手动备份按钮点击后状态"仅本地保存，未登录"，无 ReferenceError、无 error 日志 ✓ |
| 备份视图未登录提示 | "登录后可查看云端历史备份。" ✓ |
| 前端无 service_role / 服务端密钥 | 0 命中 ✓ |
| 线上 `index.html` SHA256 | 本地 `2B86DCD8B2ED5EE21B3FD42511B430070889DDF81D415092EB9A2CC15A3169EF` = 线上 `2b86dcd8…` ✓ |
| 线上 `vendor/supabase.min.js` SHA256 | 本地 `CD6B2C20…` = 线上 `cd6b2c20…`，223362 字节，200 可达 ✓ |
| 线上备份面板回归 | 按钮就位、未登录提示正确、无 error ✓ |

### 4.4 后端函数与采集批次

| 函数 | 版本 | 状态 |
| --- | --- | --- |
| collect-admission | v8 | ACTIVE ✓ |
| collect-school-notices | v12 | ACTIVE ✓ |
| collect-news | v7 | ACTIVE ✓ |

- 批次状态分布：admission / notices / news 均无 `running` 卡死批次（状态仅 success / partial / failed，`finished_at` 均已收尾）。
- notices 历史 failed/partial 批次均已带 `finished_at` 收尾；墙钟兜底与终态幂等已在 v12 代码内。

## 五、未通过 / 未完成项（如实标注，非代码缺陷部分单列）

### 5.1 受账号/设备条件限制，未在浏览器做登录态实测（代码与 SQL 层已就绪）

下列链路已在前端实现并通过静态校验，但因当前无法登录有效账号，未做浏览器端真实读写验证：

1. 登录后读取云端工作区数据并恢复。
2. 新增 / 编辑 / 删除条目后，云端 `workspaces` 与页面一致。
3. 云端备份真实创建、列表回显、条目数量摘要展示。
4. 从历史备份真实恢复（含恢复前 `restore-point` 留底）。
5. 清除 LocalStorage / 换浏览器 / 新环境重新登录后从云端恢复。
6. 跨账号 RLS 隔离（策略与表级授权已 SQL 层验证；缺第二账号做跨用户读取实测）。
7. 断网编辑 → 恢复网络 → 安全回写、冲突不被旧缓存覆盖（既有 online/scheduleCloudSync 逻辑保留，本轮补 offline 提示）。

### 5.2 采集入口缺口（维持现状，不猜域名）

- `website` 56 条、`grad_site` 20 条、`notice_url` 33 条缺失；均保留空值，未编造链接。后续由采集回填。

### 5.3 2028 招生目录

- 官方 2028 目录尚未发布，`admission_majors` 中 2028 为 0；年份口径与 2027 隔离展示，未伪造。官方发布后由采集函数并入。

## 六、外部条件阻塞项（不阻塞交付，待条件具备后补测）

| 阻塞项 | 客观原因 | 补齐方式 |
| --- | --- | --- |
| 独立测试账号 / 双账号隔离实测 | 项目注册要求邮箱验证（`mailer_autoconfirm=false`、`allow_unverified_email_sign_ins=false`），当前无可用 SMTP/验证邮件通道；Management API 无创建已确认用户端点（404） | 具备可收信邮箱或后端 admin 创建权限后，用隔离测试账号验证跨账号隔离 |
| 第二设备 / 跨设备同步实测 | 无第二台设备与第二账号；不能用同一浏览器本地缓存冒充双设备 | 拿到第二设备后，同账号登录验证读取/修改/自动保存/重登一致性 |
| 手机真机测试 | 未真机；不用模拟视口替代 | 真机浏览器验证登录、院校筛选、任务编辑、日历、资讯、备份面板、字体/触控/弹窗/横向溢出 |
| 平台级自动备份 / PITR | 后台显示 No backups，套餐/后台未提供数据库引擎层定时快照与点级恢复 | 在 Supabase 后台升级套餐或开通外部存储快照；当前以应用级云端历史备份替代 |
| notices v12 下一真实批次终态观察 | 最新一轮为旧版本挂起后补终态；下一 cron 周期（每 6 小时）未到 | 到下一周期回读 `collection_runs`，确认 v12 真实 success/partial 与无 running |

## 七、最终交付信息

- **本地 Git 基线**：`db95c312ff71cbe47eb5c8aac1b8cde805073198`
- **代码提交**：`01be74cb76739f0470d691c887c275f78d5f7c95`
- **含报告最终 HEAD**：`b20401fbe663388c3f60f3fe1aabc325d767e689`
- **远端一致性**：本地 `HEAD` = `origin/main` = `b20401fbe663388c3f60f3fe1aabc325d767e689`，工作区干净；普通 push，未强制、未重写历史。
- **线上地址**：https://gsitong086-ops.github.io/electrograd/
- **线上版本核对**：`index.html` 与 `vendor/supabase.min.js` SHA256 均与本地一致；线上资源由 GitHub Pages 提供，不依赖 D 盘本地文件、VS Code、Live Server 或本地服务。
- **数据库状态**：`workspaces` 1 个正式工作区（未改动）；`workspace_backups` 0 行；回滚快照表 `workspaces_backup_20261231` 1 行；采集段计数同 4.2。
- **函数版本**：admission v8、news v7、school-notices v12，均 ACTIVE；Cron 未改（admission `0 22 * * *`、news `*/5 * * * *`、notices `0 */6 * * *`）。
- **备份位置**：云端 `public.workspace_backups`（按账号隔离，最近 10 份）；本地 JSON 导出与 LocalStorage 救援副本仅作补充留底。
- **源码仓库**：https://github.com/gsitong086-ops/electrograd

## 八、停止规则遵守说明

- 未清空、重建、覆盖现有数据库；未删除或重置用户工作区与账号；未覆盖既有正确关联。
- 未为追求 100% 完成而扩大范围；未重写已正常工作的模块；未把未发布的官方数据当作开发缺陷。
- 未把"代码已部署""函数 ACTIVE"当作数据持久化与备份成功的证据；登录态/备份实测未在浏览器验证的，已在第五节如实标注为待条件补测。
- 本轮不主动开启新的全面整改轮次。
