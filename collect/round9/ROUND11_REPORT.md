# ElectroGrad round11 全站最终整改交付报告

> 口径：只记录本轮真实改码、真实浏览器实测、真实云端回读结果；代码存在 ≠ 功能已实现，数据已解析 ≠ 已入库，函数 ACTIVE ≠ 自动更新成功，静态检查 ≠ 浏览器通过。本轮以 round10 提交 `a5c5bdf` 为基线，未重启项目、未重做 UI。

## 一、版本与基线

| 项 | 值 |
| --- | --- |
| 起手基线 | `a5c5bdf`（round10） |
| 本轮提交 | `ea0b455`（已推送 main，socks5h://127.0.0.1:7897） |
| 远端 main | `ea0b455` |
| 线上地址 | https://gsitong086-ops.github.io/electrograd/ |
| 本地 deploy/index.html SHA256 | `B952CF13759153D65AA84811A4EA6BAD46036FEBCEBB96476DF5D7C4E1998E96` |
| 线上 index.html SHA256（arrayBuffer digest） | `b952cf13759153d65aa84811a4ea6bad46036febcebb96476df5d7c4e1998e96`，与本地一致 |

## 二、云端真实回读（Management 通道，非凭写入提示判定）

| 表 | round10 基线 | 本轮回读 | 说明 |
| --- | --- | --- | --- |
| admission_schools | 70 | 70 | 未变 |
| admission_infos | 224 | 224 | 未变 |
| admission_school_notices | 569 | 570 | +1 |
| hot_news | 510 | 558 | +48 |
| admission_colleges | 76 | 76 | 未变 |
| admission_majors | 400 | 400 | 未变 |
| admission_directions | 930 | 930 | 未变 |
| majors.data_year=2028 | 0 | **0** | 无 2028 冒充 |

### 院校官方入口非空统计（`is not null and <> ''`）

| 入口 | 已填 | 缺口 |
| --- | --- | --- |
| website 学校官网 | 14 | 56 |
| grad_site 研究生院/招生网 | 50 | 20 |
| notice_url 招生公告栏目 | 37 | 33 |

### 专业目录覆盖

- 有结构化目录共 **3 校**：北京师范大学 180 专业、江苏师范大学 119、安徽师范大学 101。
- 400 条专业 `data_year` 全部为 **2027（往届）**，2028 为 0；目录未用往届冒充 2028。

## 三、后端采集函数加固（本轮直接改码并部署）

### 改动根因

round10 观测到 collect-school-notices v8 两批（2026-12-31 00:00、06:00）永久 `running`、`finished_at=null`、`item_count=0`。排查确认：三个函数内部的 PostgREST REST/RPC 调用（restGet/restUpsert/restPatch/restInsert/restInsertRun/restPatchRun/rpcFetch）全部为裸 `fetch`，**无 AbortController 超时兜底**；一旦内部连接挂起（TCP 半开/慢响应），await 永久阻塞，`finishRun` 无法执行，批次卡在 running。

### 本轮加固内容（三函数一致）

1. 新增统一 `restFetch`：AbortController 超时（REST 10s）+ 有限重试 1 次（300ms 退避），超时 abort 抛带分类错误。
2. 全部内部 REST/RPC 调用改走 `restFetch`；外部直连分支保留原有 AbortController 超时。
3. 批次 `finishRun` 加 `runFinished` 幂等标记：正常 / 异常 / 超时路径只 PATCH 一次终态，不重复写库。
4. 单源失败隔离、409/23505 重复 url 按幂等去重不计错误（沿用既有逻辑，未回退）。
5. 未改动 Cron 频率、未改动采集来源清单、未清空任何表。

### 部署后版本回读（GET /functions，持久化确认，非 bundleOnly）

| 函数 | 旧版本 | 部署版本 | 状态 | 加固源码校验 |
| --- | --- | --- | --- | --- |
| collect-school-notices | v8 | **v9** | ACTIVE | hasFix=true（restFetch + REST_TIMEOUT_MS） |
| collect-admission | v7 | **v8** | ACTIVE | hasFix=true |
| collect-news | v4 | **v5** | ACTIVE | hasFix=true |

### 卡死批次归档

- 两条旧 v8 残留 running 记录（`faf718da…`、`742961f7…`）已补终态：`status=failed`、`finished_at=2026-12-31 10:46:12 UTC`、`item_count=0`，error 标注旧版无超时兜底。
- 回读 `collection_runs where status='running'` = **0**，无残留挂起批次。

### Cron 调度（回读，未改动）

| job | schedule | active |
| --- | --- | --- |
| collect-admission-daily | `0 22 * * *` | true |
| collect-news-every-5m | `*/5 * * * *` | true |
| collect-school-notices-6h | `0 */6 * * *` | true |

### 真实批次终态观察

- **collect-news v5**：已观察 10:50:03 UTC 批次，各来源 10:50:05~09 全部 `success`、`finished_at` 非空、`inserted=0/skipped`（无新内容时增量去重正常，不报假新增）。
- **collect-admission v8**：下一批 22:00 UTC，本轮窗口内未到，**待下一次 cron 自然回读**，不计为已验证终态。
- **collect-school-notices v9**：下一批 12:00 UTC，本轮窗口内未到，**待下一次 cron 自然回读**，不计为已验证终态。函数 ACTIVE 不等于本批次已跑成功。

## 四、前端手动刷新（本轮补全并实测）

### 现状与补全

- 热点（时政）：既有手动刷新 + Realtime 订阅 + 1 分钟静默轮询，失败保留旧数据，新条数提示（沿用，未改）。
- 本轮新增/升级统一刷新函数 `refreshCloudCollection(module)`，覆盖资讯与通知、院校库、专业目录三个模块：
  - 刷新前按 ID 快照各表（infos/schools/notices/colleges/majors/directions）。
  - 加载期间禁用按钮防重复点击，文案「⟳ 刷新中…」；完成后恢复。
  - 完成反馈：「已是最新数据」或「本次新增 N 条」+ 刷新时间；失败保留旧数据并提示可重试。
  - 刷新后按模块重渲染：schools→renderSchools，catalog→renderCatalog+renderMajorsRef，info→renderInfo。
- 新增按钮：`infoRefreshBtn`（资讯与通知）、`schoolRefreshBtn`（院校库）、`catalogRefreshBtn`（专业目录）。

### 浏览器实测（内置浏览器 bib，窄视口 512 宽）

| 模块 | 实测结果 |
| --- | --- |
| 院校库刷新 | 点击后按钮禁用、「正在拉取云端最新公开数据…」→ 完成「已是最新数据 · 刷新于 10:47」，按钮恢复；列表仍 70 所 / 7 页，未丢数据 |
| 专业目录刷新 | 点击 → 完成「已是最新数据 · 刷新于 10:47」，目录正常渲染 |
| 资讯/通知刷新 | 点击 → 完成「已是最新数据 · 刷新于 10:47」，资讯列表保留 |
| 热点刷新 | 既有功能，本轮未改 |

## 五、2028 届口径（核对，未用往届冒充）

- 后端：`admission_majors` 无 data_year=2028；院校/资讯/通知的 2028 字段未回填 2027 数据。
- 前端 `cohortOf`：后端 data_year 与标题年份冲突判 `pending`；2027 归「27级（往届）」，≤2026 归「往届」，2028 归「28」。
- 资讯页：当前无 2028 分组；往届 89 条标注「往届历史参考 · 仅供对照，非本届招生口径」。
- 院校详情：缺失招生字段显示「官方暂未公布」；非 28 届信息标「招生信息（往届参考 · 非 28 届口径）」；目录无 28 时提示「2028 级官方硕士专业目录尚未公布；下方为往届/待核验条目，不冒充 2028 届目录」。
- 2028 初试日期官方未公布，倒计时标注「初试日期待官方公布」，未把旧年份日期当正式日期。

## 六、本地备考模块（代码核对，未对正式账号做破坏性 CRUD）

| 模块 | 现状 | 本轮 |
| --- | --- | --- |
| 备考总览 | 统计来自 db 真实计数，非固定假数字 | 未改 |
| 任务管理 | 新建/编辑/删除/状态（待办·进行中·已完成）/科目/优先级/截止日期/关联课程/备注；已完成单独页签 | 代码存在，未破坏性实测 |
| 课程与学习 | 增删改、进度、外部链接识别（B站/百度网盘/夸克/阿里云盘） | 代码存在 |
| 学习资料库 | 分类/搜索/编辑/删除/外链；失效链接不伪造 | 代码存在 |
| 日历倒计时 | 月历/日期切换/重要节点/倒计时；可编辑官方日期 | 代码存在 |
| 专注计时 | 开始/暂停/结束/记录/备注/历史统计 | 代码存在 |
| 备份恢复 | 导出 JSON；导入校验 required 字段为数组；预览 confirm；覆盖前 stashLocalRescue 救援备份；解析失败 alert 不破坏原数据 | 代码存在 |

浏览器逐页打开 tasks/courses/resources/calendar/focus/stats/backup 均正常渲染，控制台无本轮引入的脚本错误。

## 七、登录 / 云端保存 / 跨设备同步（代码存在，未做双设备实测）

- 既有：登录态恢复、workspaces 表云端读写、workspaces Realtime 订阅、本设备上传事件按时间戳忽略、本地有未同步修改时进入冲突保护、断网回退本地。
- **未验证（外部条件阻塞）**：无独立测试账号，未做双设备读写、Realtime 跨设备推送、冲突合并、断网恢复、重连同步的实测；未对正式账号做破坏性测试。本地 localStorage 保存成功不等同云端同步成功。

## 八、手机端布局

- 窄视口 512 宽：`documentElement.scrollWidth=512`，无整页横向横向溢出；筛选下拉、搜索框、分页、详情卡片可渲染；顶部导航横向可滚动。
- **真机未测**：窄视口模拟不等于手机真机；真机窄屏下筛选器/弹窗/按钮遮挡情况待真机验收。

## 九、数据安全核对

- 前端仅含 anon publishable key（`sb_publishable_…`），**未出现** service_role、MANAGEMENT_SECRET 或其他密钥。
- 本轮未清空数据库、未删现有院校、未重置 workspace、未覆盖用户任务/课程/资料/日历/专注、未删账号、未重建 Supabase、未改 Cron、未把测试数据写入正式库。
- 卡死批次归档为 UPDATE 补终态，未删除记录。

## 十、本轮修改文件

| 文件 | 改动 |
| --- | --- |
| `collect/supabase/functions/collect-school-notices/index.ts` | 超时兜底 + 批次终态幂等（v9） |
| `collect/supabase/functions/collect-admission/index.ts` | 超时兜底 + 终态幂等（v8） |
| `collect/supabase/functions/collect-news/index.ts` | 内部 REST 超时兜底（v5） |
| `index.html` | 院校库/目录/资讯手动刷新入口 + 统一增量刷新函数与反馈 |
| `collect/round9/ROUND11_REPORT.md` | 本报告 |

## 十一、确未完成 / 外部条件阻塞项（不虚报通过）

1. **院校官网/研究生院/公告栏目回填**：website 缺 56、grad 缺 20、notice 缺 33。前端浏览器直连国内 .edu.cn 被 CORS 拦截（控制台可见批量 CORS），需后端合法采集或官方公开附件来源；本轮未新增回填，也未猜域名。
2. **专业目录扩充**：仍仅 3 校有结构化目录；其余院校缺公开静态官方目录源，本轮未新增覆盖院校。
3. **admission v8 / notices v9 真实批次终态**：待下一次 cron 自然执行后回读 collection_runs 确认 started_at/finished_at/status/item_count/error。
4. **登录/云端/跨设备**：需独立隔离测试账号做双设备、Realtime、冲突、断网实测；当前为代码存在。
5. **手机真机验收**：窄视口未溢出，真机布局待验。
6. **通知噪声过滤**：校院通知列表仍混入本科招生、港澳台、招生宣传活动等非硕士条目；后端解析规则待扩充，本轮未改解析器。
7. **2028 招生数据**：官方尚未公布，相关字段保持「官方暂未公布」，待官方发布后由采集流程增量写入并保留来源/年份/采集时间/核实状态。
