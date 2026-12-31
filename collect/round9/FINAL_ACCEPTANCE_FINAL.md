# ElectroGrad 最终验收与定版报告（定版收口 · 2026-12-31）

> 本报告为最终收口版，衔接 `FINAL_ACCEPTANCE_REPORT.md` / `ROUND14_REPORT.md`，不推翻其结论。
> 本轮在既有上线版本上增量核验与最小修复：不重建项目、不重写 `index.html`、不重新设计、不大规模重构。
> 数据安全：不清库、不删 70 所正式院校、不删个人 workspace、不删任务/课程/资料/日历/专注、不覆盖已有正确招生数据、不编造 2028 信息、不把 service_role / 管理密钥写入前端、不改 Cron 频率、不重写 Git 历史、不强制推送。

## 一、定版结论

**结论：达到可正式使用、可长期维护的定版基线，予以定版；本轮完成后停止全面整改。**

- 作为个人学习工作台（本地优先、可选云端同步），核心功能完整可用；本轮静态核验 + 浏览器模拟验收通过，线上无控制台报错、无失败请求、四档模拟视口无横向溢出。
- 数据边界清晰：不伪造 2028 招生目录、不猜域名回填官网、待审核热点默认隐藏、未核实字段留空。
- 剩余未通过项均属 **B（外部条件未验证）/ C（官方未发布或无合法来源）/ D（当前权限通道无法完成）**，不影响当前本地可正式使用，列为外部待办，不在本轮开启新一轮整改。
- 需如实说明：**云端双端同步链路代码齐备，但尚未在独立账号/第二设备下隔离实测通过**；"可长期维护"指代码与数据结构可维护，不等同于多端同步已验证通过。

## 二、验收分类口径

| 类别 | 含义 |
| --- | --- |
| **A** | 已实现，并有本轮真实证据（代码 / 库内回读 / 线上请求 / 控制台） |
| **B** | 代码或链路已具备，但受外部条件限制未完成隔离实测 |
| **C** | 官方尚未发布，或当前无合法可核验来源；不算开发缺陷 |
| **D** | 当前权限、通道或环境无法落地完成 |

## 三、项目快照（本轮实时回读）

| 项 | 值 |
| --- | --- |
| 本地工程根 | `D:\Fighting\ElectroGrad_MVP_0.1\ElectroGrad` |
| Git 跟踪/部署仓库根 | `D:\Fighting\ElectroGrad_MVP_0.1\ElectroGrad\.tools\deploy`（根目录旧 `index.html` 为历史残留，不入库、非部署源） |
| 远端 | `https://github.com/gsitong086-ops/electrograd.git`（main，根目录部署，HTTPS） |
| 线上地址 | https://gsitong086-ops.github.io/electrograd/ （子路径 `/electrograd/`） |
| 平台 / 计算 | Supabase，West EU（Ireland），Nano；project ref `lwnbkndxgduitkxnscqx` |

### 数据库状态（Management query 只读回读，清理后口径）

| 表 / 指标 | 数量 / 口径 |
| --- | --- |
| admission_schools | 70 所；website 缺 56、grad_site 缺 20、notice_url 缺 33 |
| admission_infos | 224 条 |
| admission_school_notices | 572 条 |
| hot_news | **513 条**：待核验 509、待审核 4（本轮去重清理后） |
| admission_colleges | 76 |
| admission_majors | 400（全部 `data_year='2027'`） |
| admission_directions | 930 |
| admission_majors 2028 | **0 条**（未用 2027 冒充 2028） |
| workspaces | 1 行（既有正式数据，本轮未触碰） |
| 外键完整性 | orphan_majors / orphan_dirs / orphan_colleges 全 0 |
| 热点重复 | 按 `(url,title)` 重复组 0；仅 1 组同 URL 标题不同（2 条保守保留） |
| 年份隔离 | infos / notices / majors 均无 2028 条目 |

### 后端函数版本（GET `/functions` 回读，均 ACTIVE）

| 函数 | 版本 | 状态 | 调度 | 本轮改动 |
| --- | --- | --- | --- | --- |
| collect-school-notices | v12 | ACTIVE | `0 */6 * * *` | 否 |
| collect-news | **v7** | ACTIVE | `*/5 * * * *` | 是：跨来源跨批次按 URL 去重 |
| collect-admission | v8 | ACTIVE | `0 22 * * *` | 否 |

### 备份位置

- 前端主数据 localStorage：`electrograd_workspace_2027_v2`（version 4）；救援备份 `electrograd_rescue_v1`（及 `_<tag>`）；专注会话 `electrograd_focus_session_v1`。
- 云端 `workspaces`：1 行既有数据，未清空/未覆盖。
- 库内备份表：`public.hot_news_backup_20261231`（559 行热点去重前快照，回滚依据）。
- 平台级自动备份：后台 **LAST BACKUP No backups**，未启用。

## 四、A 类：已实现并有真实证据

| # | 功能 / 项 | 证据 |
| --- | --- | --- |
| A1 | 登录 / 注册 / 退出链路 | 前端 auth 面板、注册/登录/登出入口齐备；会话与 RLS 隔离代码在（多端一致性见 B1） |
| A2 | 本地 Workspace 自动保存与恢复 | 主数据读写、救援备份、`normalizeData` 归一化、导入前 stashLocalRescue 代码链路在；本地保存已验证 |
| A3 | 备考总览 | 倒计时、课程进度、节点、快捷入口正常渲染，无报错 |
| A4 | 任务管理 | 表单（名称/科目/优先级/截止日期/关联课程/状态/备注）、编辑、删除、收藏、已读可用 |
| A5 | 课程与学习 | 课程编辑、外链、删除可用 |
| A6 | 学习资料库 | 资料条目可浏览、编辑、删除 |
| A7 | 日历与倒计时 | 事件日历与倒计时正常 |
| A8 | 专注计时 | 番茄/倒计时/正计时，会话写入 `FOCUS_KEY` |
| A9 | 考研资讯与时政热点 | 采集条目 + 热点合并展示；类别/状态/届别/来源/日期筛选、搜索、收藏、刷新；待审核热点默认隐藏 + 人工开关；27/往届未混入 28 届 |
| A10 | 院校数据库 | 70 所展示、筛选、检索、详情、对比、收藏、编辑入口可用 |
| A11 | 地区筛选 / 分页 / 院校详情 | 25 地区 + 全部；分页导航正常；详情弹窗信息完整、可滚动 |
| A12 | 择校画像 | 画像保存与重置可用 |
| A13 | 数据备份与恢复 | 导出 JSON（含 app/version/exportedAt/data）、导入二次确认、采集导入、救援备份列表与恢复、回收站恢复 |
| A14 | 云端同步链路（代码层） | 乐观锁 `eq(updated_at)`、并发锁 `cloudSyncInProgress`、冲突处理（拉取前先 rescue）、Realtime、online/offline 回退、1 分钟轮询；迁移云端已有数据禁止覆盖 |
| A15 | 数据库安全 | 12 张表 RLS 开启；采集表 anon+authenticated 仅 SELECT；workspaces 四策略 `auth.uid()=user_id`；无 anon 写策略 |
| A16 | 后端去重 / 超时 / 重试 / 终态幂等 | notices v12：多层超时（RPC/直连/REST/body）、REST 重试 1 次、单源回退直连、150s 墙钟兜底、409/23505 判重、prev 命中 PATCH 保留归属；admission v8：按 id 去重、终态幂等、失败隔离 |
| A17 | 热点跨源跨批次去重（本轮修复） | collect-news v7：`existingByUrl` Map + 历史 URL 入 seenUrl；同链接跨类别/跨源复用既有行与 content_hash；部署后回读 v7 ACTIVE |
| A18 | 存量热点重复清理 | 去重前 559 行 → 清理后 513 行；`(url,title)` 重复组 0；待审核 4 条未误删；清理前已建 559 行备份表 |
| A19 | 年份隔离 | majors 全 2027、2028=0；infos/notices 无 2028；28 届筛选空态 + 详情"官方暂未公布"提示 |
| A20 | 线上一致性 | 线上 `index.html` SHA256 `45607B8F727A59B8589CB123023AB7DDC215F06E698F4096AAC441C038014DF0`（536124 字节）与本地 `Get-FileHash` 一致；196 个请求 0 失败；控制台无 error/warn |
| A21 | 前端凭证安全 | 前端仅含匿名 publishable key；无 service_role / secret / JWT；密钥仅后端 `Deno.env.get` |
| A22 | 移动端模拟布局 | 360/375/390/430 四档视口横向溢出为 0（真机见 B2） |

## 五、B 类：外部条件未完成隔离实测

| # | 事项 | 现状（代码/链路已具备） | 阻塞原因 |
| --- | --- | --- | --- |
| B1 | 双设备 / 冲突并发 / 断网恢复同步 | 注册/登录/登出、workspaces 读写、乐观锁防覆盖、冲突处理、Realtime、离线回退、轮询齐备 | 无独立测试账号、无第二真实设备；同一浏览器 localStorage 不能冒充双设备；本地保存成功 ≠ 云端同步成功 |
| B2 | 手机真机回归 | 四档模拟视口无溢出 | 缺真实移动设备；真机字体、触控热区、弹窗高度、键盘弹起布局、表格可读性待补测 |
| B3 | 后端函数运行时超时有效性 | notices v12 / admission v8 代码加固齐备；当前 collection_runs 无残留 running | 尚无 v12 部署后跑完的健康批次回读；需后续调度点后回读批次终态、run_id、item_count、error |

## 六、C 类：官方未发布 / 无合法来源（非缺陷）

| # | 事项 | 现状 | 说明 |
| --- | --- | --- | --- |
| C1 | 2028 招生目录 | majors 全 2027，2028=0；28 届空态提示等待官方发布 | 2028 级官方目录尚未公布；官方发布前不扩充、不把 2027 冒充 2028 |
| C2 | 院校官网 / 研究生院 / 通知链接缺口 | website 缺 56、grad_site 缺 20、notice_url 缺 33，保留空值 | 无合法可核验来源；前端浏览器直连 `.edu.cn` 受 CORS 限制，不能凭校名猜域名 |
| C3 | 更多院校结构化目录、历年分数线 / 录取名单 / 推免 / 初试科目 | 结构化目录仅覆盖部分院校；无数据表示尚未收录，不等于不招生 | 当前无合法官方来源；不以本科目录冒充硕士目录 |

## 七、D 类：当前权限 / 通道无法完成

| # | 事项 | 现状 | 所需条件 |
| --- | --- | --- | --- |
| D1 | 平台级自动备份 | 后台 No backups，无平台快照 | 需在 Supabase 后台或外部存储配置自动备份；当前管理权限未开通 |
| D2 | 后端采集通道扩充与链接回填 | 无 service_role 采集写入通道；浏览器 CORS 受限 | 需具备后端采集/写入通道，合法抓取并核验页面归属后回填，留痕核验时间 |
| D3 | 采集健康检查告警 / 通知 | 批次记录可在库内回读；无主动告警推送 | 需额外后端定时巡检与通知通道（邮件/IM/站内提醒） |
| D4 | 热点 300 条拉取上限 | 前端 `loadCloudNews` `limit=300`，待审核计数仅覆盖加载集 | 既有分页行为；是否放宽待评估，非本轮必修 |

## 八、本轮代码与文档改动清单

代码：
- `collect/supabase/functions/collect-news/index.ts`：新增 `existingByUrl` Map、历史 URL 入 seenUrl、按 URL 命中复用既有行与 content_hash（v7）。

文档（本轮新增）：
- `README.md`：项目说明、本地启动、目录结构、后端调度、数据库表、手册索引。
- `docs/USER_GUIDE.md`：使用手册。
- `docs/MAINTENANCE.md`：维护手册（部署、调度、表结构、更新流程、排障、边界）。
- `docs/BACKUP_RECOVERY.md`：备份与恢复手册。

未改动：数据库结构、Cron 频率、localStorage 键结构、已有题库/条目/图片/学习数据；前端 `index.html` 本轮无改动。

## 九、最终快照（提交推送后回读填入）

- 最终 HEAD（本地 = origin/main）：`5653468a0de30704927eb350cd53c51db8c53aa1`
- 提交链：`bfbeb55`（collect-news v7 跨源跨批次 URL 去重）→ `1576f98`（README + 三份手册 + 本报告初稿）→ `5653468`（本报告快照回填）
- 线上 `index.html` SHA256：`45607B8F727A59B8589CB123023AB7DDC215F06E698F4096AAC441C038014DF0`（536124 字节，本地一致；本轮前端无改动）
- 函数版本：collect-school-notices v12 / collect-news v7 / collect-admission v8，均 ACTIVE
- 数据库：70 / 224 / 572 / 513（热点 509 待核验 + 4 待审核）/ 76 / 400 / 930；2028 majors=0；workspaces=1
- 库内备份表：`hot_news_backup_20261231`（559 行）
- 线上请求：0 失败；控制台无 error/warn

## 十、后续外部待办（条件满足后再做，不得编造已完成）

1. 后续调度点后回读 `collection_runs`，确认 notices v12 / admission v8 无挂起、正常写 success/partial，记录 run_id、item_count、error（B3）。
2. 独立测试账号下完成双设备同步、冲突并发、断网恢复实测（B1）。
3. 真机移动端回归：触控热区、弹窗高度、表格可读性、字体、键盘弹起布局（B2）。
4. 后端采集通道补齐 website / grad_site / notice_url 缺口（56 / 20 / 33），回填前核验页面归属并留痕（C2 / D2）。
5. 2028 级官方目录公布后再扩充 majors/directions；目录覆盖前不补无目录校的专业（C1）。
6. 评估热点 300 条拉取上限是否放宽（D4）。
7. 按需在 Supabase 后台启用平台级自动备份，或定期由前端导出 JSON 离线留存（D1）。

## 十一、停止规则遵守声明

- 未为追求形式上 100% 完成而扩大范围；未把未发布的官方数据当作开发缺陷；未把未真实测试的功能标记为通过；未删除、清空或覆盖正式用户数据；未反复重构已正常工作的模块。
- B/C/D 类事项均如实分类，未伪装成 A；本轮验收后不主动开启新的全面整改轮次。
