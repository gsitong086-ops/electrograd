# ElectroGrad 最终综合整改 · 验收报告（A/B/C/D 分级）

> 日期：2027-01-01（本轮复核更新）
> 基线 HEAD（与 origin/main 一致）：`72eed8856b67eb8cc165ee6094ff99881fd360d7`
> 功能提交：`eb6e51cea6ae621cf9ed4f6ea29ef8778ec3fa6f`（其后为报告文档提交；main，普通快进推送，未重写历史、未强制推送）
> 线上：https://gsitong086-ops.github.io/electrograd/
> Supabase project：`lwnbkndxgduitkxnscqx`
> 本轮改动：新增迁移 `collect/migrations/0026_info_version_seq_auth.sql`（补齐版本表序列对 authenticated 的授权）；云端等价授权已执行并回读生效；前端源码本轮零改动。

## 一、分级口径

- **A. 已实际完成并有证据**：云端回读 / 本地浏览器实测 / 脚本干跑验证通过。
- **B. 已部署或代码就位，但未做真实用户态 / 真实数据验证**：逻辑已落地，受限于登录态、测试账号或数据尚未到达，不能判为已通过。
- **C. 因权限或外部条件无法完成**：受 CORS、运行规格、源页面结构、官方目录发布时间、设备/账号限制。
- **D. 唯一仍需用户提供**：373 条择校明细的逐条可读正文。

本轮在既有定版基线上做增量整改：未清库、未覆盖既有 workspace、未删既有功能与数据、未重写 Git 历史、未在前端写入任何密钥。

## 二、云端实测回读（2027-01-01，Management query read_only）

| 表 | 行数 | 说明 |
| --- | --- | --- |
| admission_schools | 936 | 高校 755 / 科研院所 181 |
| admission_infos | 224 | 来源全部 `yz.chsi.com.cn`（研招网单源） |
| admission_school_notices | 572 | 覆盖 25 个高校研招域名 |
| admission_colleges | 76 | 学院 |
| admission_majors | 400 | **全部 2027 口径，无 2028** |
| admission_directions | 930 | 研究方向 |
| admission_sources | 25 | active html 源 25 |
| hot_news | 514 | 7 站点来源（研招网/政府网/人民网×3/教育部/中科院） |
| workspaces | 1 | 个人工作区（仅 profile + examDate，个人业务数组为空） |
| workspace_backups | 0 | 受控写入/回读/清理已实测（见 A）；真实登录态自动备份待用户态验证（见 B） |
| admission_exam_subjects | 0 | 0025 新建，待明细导入 |
| admission_exam_subject_versions | 0 | 版本快照表，待留痕 |

批次回读（2027-01-01）：school-notices partial 5 / failed 3；yz.chsi.com.cn success 5 / partial 4；hot_news_runs success 12902 / failed 50（50 条 failed 均为早期链路超时历史批次，最近一轮 8 源全部 success）。
Edge Function 线上状态：collect-school-notices v12 ACTIVE、collect-news v7 ACTIVE、collect-admission v8 ACTIVE（GET `/functions` 回读版本与状态）。

## 三、A. 已实际完成并有证据

1. **择校数据层已在云端建好并回读验证**：`admission_exam_subjects`、`admission_exam_subject_versions`；RLS 启用、外键 `school_id→admission_schools(id) ON DELETE RESTRICT`、anon/authenticated 仅 SELECT、索引齐全、版本快照级联（迁移 0025）。
2. **前端「专业课择校」模块已上线**：按学校看科目 / 按科目找学校双视图，名称 / 代码 / 组合 / 校名 / 省份 / 单位类型 / 层次 / 届别 / 27 改考 / 核验状态筛选，反向找学校、多校对比、收藏组合、分页、跳转院校详情、空态提示。本地浏览器实测空态与控件渲染正常，控制台 **0 条 JS 错误**。
3. **院校详情页官方入口补齐渲染**（本轮前端增量）：
   - 原有：学校官网、研究生院/招生网、招生学院官网；
   - 新增渲染：研招办/通知入口、研招办、招生简章、招生目录、复试通知、复试线/院线；
   - 合法 http(s) 地址渲染为可点击链接，非法协议 / 空值统一标「待核验 / 官方暂未公布」，不猜域名。
   - 实测：本地打开上海交通大学详情，研招办/通知入口链接 `https://yzb.sjtu.edu.cn/` 正常可点，其余空值按规则标注，控制台 0 错误。
4. **届别隔离正确**：400 条 majors 全部 2027、无 2028；详情页招生信息标题按届别区分「往届参考 · 非 28 届口径」；择校表 `source_target_year=2028`、`year_status=待官方目录核验`，不把 2027 往届冒充 2028 官方数据。
5. **刷新链路已区分前端重读与后端采集**：
   - 前端刷新按钮（资讯 / 目录 / 院校 / 择校 / 热点）只重读云端只读表；刷新前后按 ID 快照比对新增条目，加载期禁用按钮防重复点击，失败保留现有数据不清空；
   - 后端重新采集由定时 Edge Function（pg_cron）执行，前端不持 service_role / 管理密钥，不暴露后端触发入口。
6. **资讯条目可追溯**：条目展示发布日期、届别标签、来源名、核验状态与「原文 ↗」链接；通知条目带来源站点与发布时间。
7. **择校导入执行器落地**（`collect/round11/import_exam_subjects.mjs`，无外部依赖、不直连数据库）：必填校验、按去重唯一键判重（重复标 `dup-suspect` 只留首条）、单科/两科/多科与按学校/状态/异常分布统计、生成幂等 `INSERT ... ON CONFLICT (id) DO NOTHING` 主表 SQL 与 `change_kind='import'` 版本快照 SQL。
   - 空输入干跑：0 候选、0 失败、空 SQL，不生成占位样例；
   - 临时样例验证：4 条解析 → 3 候选、1 重复跳过；组合门数推断正确（单科 2 / 两门 1）；缺代码标记 `missing-code`；`change_year=2027 / change_status=27改考` 保留；验证后临时样例与产物已删除，未入库、未进仓库。
8. **文档同步**：`MAINTENANCE.md` 补择校导入流程；`USER_GUIDE.md` 更新详情页入口口径。
9. **数据安全基线**：既有院校 / 专业 / 资讯 / 通知 / workspace / 个人学习记录未被清空、覆盖或删除；前端检索 `service_role / SERVICE_ROLE / MANAGEMENT_SECRET / JWT(eyJ…)` 0 命中，仅持匿名 publishable key。
10. **云端备份 DB 层受控写入/回读/清理实测**（本轮）：以 service_role 通道向 `workspace_backups` 插入一条标记 `__backup_test=true` 的受控快照（沿用既有真实 user_id，未触碰真实工作区数据），回读确认 JSON 快照完整、必备数组齐全、user_id 正确、status=ok；随后按测试标记删除，表计数回到 0，无残留。备份表 RLS 启用、authenticated SELECT/INSERT/DELETE、anon 不可读，策略在位。
11. **版本表序列授权补齐**（本轮，迁移 0026）：回读发现 `admission_info_versions_id_seq` 仅授 service_role、authenticated 缺 USAGE/SELECT（历史 403 根因之一）；已补授 `authenticated, service_role` 并回读 `auth_usage/auth_select/svc_usage = true`；脚本幂等可复现，未改写任何业务行。
12. **前端 14 个模块逐页走查**（本轮，本地浏览器实测）：总览/任务/课程/资料/专注/日历/统计/考研信息/百科/专业目录/院校库/专业课择校/画像/备份全部可切换、标题正确、空态与错误态文案在位；控制台 0 条 warn/error。各刷新按钮均真实重读云端只读表，不触发后端采集。
13. **线上版本一致性**（本轮）：本地 `index.html` SHA-256 与线上 Pages 实际下发 HTML 完全一致（`05a52faa…7308e0`）；线上院校库 936 所、分页 94 页、详情页入口与「往届参考·非 28 届口径」标注渲染正常。

## 四、B. 已部署或代码就位，未做真实用户态 / 真实数据验证

1. **择校模块交互的真实数据复核**：筛选、反向找学校、对比、收藏、分页在空表下仅验证空态与控件可用；待 373 条明细入库后，需用真实记录复核命中、对比、收藏持久化与分页。
2. **云端备份真实登录态创建 / 回读 / 恢复**：DB 层受控写入已实测（见 A10）；前端代码链路完备——定时调度（5 分钟轮询、30 分钟间隔、脏数据才备）、快照可用性校验、空内容跳过、按账号配额裁剪、回读列表、恢复前留 restore-point 快照、失败保留本地。但当前无登录态 / 受控测试账号，未实测真实账号下的自动备份、恢复覆盖、跨浏览器/跨设备恢复；`workspace_backups` 仍为 0。现有工作区个人业务数据为空，空快照被设计为跳过占位，故未产生登录基线备份。
3. **清缓存 / 重新登录 / 跨浏览器 / 跨设备恢复**：代码具备 rescue 多标签备份（导入前 / 云端覆盖前 / 切号前 / 冲突保留前 / 恢复前）、冲突处理 `enterCloudConflict`、账号切换前留存；未在第二浏览器 / 第二设备与真实账号下验证隔离与恢复。
4. **后端加固后的健康批次**：collect-news 最近一轮 8 源全部 success（本轮回读实证）；notices v12 的 body 读取超时兜底与终态幂等已部署，其加固后的完整健康批次需等待下一次调度跑完回读终态。
5. **刷新增量比对**：存量数据下刷新链路跑通；在云端发生真实新增 / 变更时的增量计数与回写表现未做触发式复核。

## 五、C. 权限或外部条件受限

1. **936 所官方入口逐条核验回填**：本轮回读非空填充率——`website` 14、`grad_site` 50、`notice_url` 37，`admission_office / brochure_url / catalog_url / reexam_url / scoreline_url` 均为 0。前端浏览器直连 `.edu.cn` 受 CORS 限制，不能凭校名 / 域名猜测官网；需后端采集通道合法抓取并核验页面归属后回填。空值统一保留「待核验 / 官方暂未公布」，未核实字段不填推测值。
2. **资讯多源后端接入**：`admission_infos` 224 条仍为研招网单源；综合热点 `hot_news` 已含研招网/政府网/人民网/教育部/中科院 7 站点。教育部招生栏目、省级教育考试院、高校研招网等增量来源需改造 `collect-admission` 并逐站解析页面结构、经实测后再部署。本轮未新增未经验证的采集源，避免噪声入库；来源表 `admission_sources` 已支持登记新源，notices 函数按表驱动可扩展。
3. **通知解析边缘噪声**：572 条通知中约 9 条为登录入口 / 第三方播放器链接被误采（标题含「考生登录」、url 含 videojs 等）；属页面结构适配问题，未做存量删除（避免误删既有记录），后续收紧解析规则时一并过滤。
4. **notices 失败 / partial 批次**：
   - 3 条 `failed` 均为旧版本实例挂起后补终态归档，错误说明已注明「非采集成功、item_count 未回填」，未标记 success；
   - `partial` 主因：Nano 规格下 25 个源串行 + 150s 墙钟预算，部分源预算内跳过（`skipped-budget`）；有限并发属结构重构，按保留可用版本、不做破坏性重构的原则未改动；
   - 2 个直连超时源（华侨大学、郑州大学）RPC 通道与直连均未在超时窗口内取到页面。
5. **2028 官方招生目录**：尚未公布；结构化目录保持 2027 口径，2028 留空待官方发布，不扩充、不冒充。
6. **真机手机测试 / 双设备冲突与断网同步**：缺真实移动设备与受控测试账号；现有视口模拟无横向溢出，真机字体、触控热区、离线恢复待补测。
7. **存量数据去重观察项**：hot_news 有 1 组重复 URL ×2；国家线 15 条同 URL 不同门类（不同条目，已判保留不误删）；未做批量删除。

## 六、D. 唯一仍需用户提供

**373 条初试专业课择校明细的逐条可读正文**。

- 当前会话历史、工程目录、各轮备份 / 缓存、下载 / 桌面 / 文档目录均未检索到原始 docx / xlsx 逐条正文；三份任务附件只含任务口径、统计线索与异常规则，不含逐条学校 / 专业 / 代码 / 组合。
- 取得方式（二选一即可）：
  1. 在本会话直接粘贴逐条正文（校名 / 层次 / 专业 / 科目组合 / 代码 / 备注等列）；
  2. 指明本机可读取的文件绝对路径（可读的 docx / xlsx / 纯文本 / JSON）。
- 明细到达前：`admission_exam_subjects` 与版本表保持 0 行；**不模拟、不猜测、不用搜索结果或总数线索冒充原表**。明细到达后走 `import_exam_subjects.mjs` 生成幂等 SQL，执行并回读核对解析总数、成功 / 失败 / 重复、按学校与组合分布、版本记录数。

## 七、回滚点与未做事项

- 改前前端快照：`backup_20261231_round11/index.html.before`；迁移 0025 之前快照见 `backup_20261231_round10/`。本轮仅新增 0026 授权迁移（可回滚：`revoke usage, select on sequence public.admission_info_versions_id_seq to authenticated;`），未改前端、未动既有数据。
- 未做：清库、覆盖 workspace、删除既有记录、改写 Git 历史、强制推送、把 2027 数据标为 2028、向前端注入密钥。
- 既有冻结项（沿前轮结论，不重复列为待开发）：激光原理 / 物理光学 / 数字图像处理等其他复习站不在本项目范围；本项目未上线功能以本报告 B/C 分级为准。
