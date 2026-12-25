# ElectroGrad 信息库自动采集部署方案（Supabase Edge Functions）

> 状态：**采集脚本 / 迁移 SQL / Edge Function / 前端只读对接均已落地**；云端三表尚未在 Supabase 创建，需按第 7 节在后台执行。
> 本方案对应你选择的方向：部署到 Supabase Edge Functions；政策简章类与逐校目录/分数线/报录比两类都采（先做前者，后者作为二期）。
> 现有约束保持不变：不重建 `workspaces` 表、不换 Supabase URL/Key、不改本地存储键与认证体系、不破坏离线使用与 Realtime。

---

## 1. 现状与边界（已实测）

### 1.1 已验证的事实
- **纯浏览器页面抓不到官网**：在网页内 `fetch` 研招网 / 学信网被同源策略拦截，实测返回 `TypeError: Failed to fetch`。这是浏览器安全限制，前端无法绕过。
- **服务端直连可行**：本机 Node 内置 `https` 带 UA 头请求 `https://yz.chsi.com.cn/` 返回 200、HTML 约 88 KB；`https://www.chsi.com.cn/` 返回 200、约 42 KB。说明采集必须由后端/脚本发起，网页只做展示。
- **现有前端凭证受限**：页面里使用的是匿名 publishable key，受 RLS 保护，只能访问当前用户自己的 `workspaces` 行；**不能新建采集表、不能写入采集数据**。
- **本机环境**：Node v22.23.2；Supabase CLI **未安装**（需在上线阶段安装）。

### 1.2 为什么双击网页不能"自动出信息库"
自动采集需要一个**常驻运行的后端**按周期抓取、解析、入库。网页是静态文件，打开期间可交互，但关闭后没有进程在跑；浏览器又被 CORS 限制。因此必须把采集逻辑放到 Supabase Edge Function（云端定时函数）里。

### 1.3 现有数据结构（前端本地，方案对齐）
本地 `infos` 条目字段：`id, title, type, date, source, url, status, note, favorite, read, updatedAt`。
本地 `schools` 条目字段：`id, name, region, major, research, quota, scoreLine, url, note, favorite, compare`。
信息类别枚举：`招生简章 / 专业目录 / 考试大纲 / 报录比 / 分数线 / 复试通知 / 调剂信息 / 政策资讯 / 其他`。

---

## 2. 总体架构

```
官方公开页面（研招网 / 学信网 / 院校官网）
            │  定时抓取（仅后端，不经过浏览器）
            ▼
Supabase Edge Function（Deno）  ── 解析 → 去重 → upsert
            │
            ▼
采集表 admission_infos / admission_schools / collection_runs
            │  匿名/登录用户只读查询（RLS）
            ▼
index.html 信息中心 / 择校中心（云端采集区 + 本地录入区分区展示）
```

原则：
- **前端只读**：网页不直接爬官网，只从采集表读取；收藏、已读等交互状态仍保存在本地，不回写采集表。
- **新增表，不动旧表**：采集结果写入全新的 `admission_*` 表；现有 `workspaces` 表、本地 localStorage 结构、账号体系、Realtime 订阅一律不变。
- **不编造数据**：取不到的字段留空并标注"待人工核验"，绝不填充推测值或演示数据。

---

## 3. 数据库设计（新增表，后续用迁移 SQL 创建）

> 这些表当前**尚未在 Supabase 中创建**；代码实施阶段通过 SQL 迁移文件落地。现有 `workspaces` 表不做任何改动。

### 3.1 `admission_infos`（对应前端"考研信息"）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text PK | 采集主键，由 `来源URL + 类别` 哈希生成，保证稳定去重 |
| `title` | text | 标题 |
| `type` | text | 对齐前端类别枚举（招生简章/专业目录/考试大纲/报录比/分数线/复试通知/调剂信息/政策资讯/其他） |
| `publish_date` | date | 原文发布日期；取不到为空 |
| `source` | text | 来源站点名称（如"研招网""XX大学研究生院"） |
| `url` | text unique | 原文链接，唯一约束用于去重 |
| `status` | text | `待核验 / 已核验 / 第三方信息 / 待更新` |
| `note` | text | 摘要或备注 |
| `source_site` | text | 一级来源域名，便于排查 |
| `fetched_at` | timestamptz | 本次采集入库时间 |
| `content_hash` | text | 页面内容哈希，用于判断是否有更新 |

索引：`type`、`publish_date`、`url`（唯一）。

### 3.2 `admission_schools`（对应前端"择校中心"）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | text PK | 采集主键（院校名+专业方向哈希） |
| `name` | text | 院校名称 |
| `region` | text | 地区 |
| `major` | text | 专业方向 |
| `research` | text | 研究方向 |
| `quota` | text | 招生人数（口径以官网为准，取不到留空） |
| `score_line` | text | 近年复试线（取不到留空） |
| `url` | text | 官方招生链接 |
| `note` | text | 备注 / 待核验说明 |
| `source_site` | text | 来源域名 |
| `exam_subjects` | text | 专业课科目（如：信号与系统、模电数电；取不到留空） |
| `data_year` | text | 该条数据对应年份 / 采集口径年份 |
| `college` | text | 所在学院（取不到留空） |
| `code` | text | 专业代码（如 085403；取不到留空） |
| `degree` | text | 学习方式（全日制 / 非全日制；取不到留空） |
| `tier_label` | text | 用户个人定位（冲刺 / 稳妥 / 保底）；采集行留空，分层属本机账号数据 |
| `fetched_at` | timestamptz | 采集时间 |

索引：`name`、`region`、`code`。

### 3.3 `collection_runs`（采集批次记录，便于排查与重跑）

| 字段 | 类型 | 说明 |
|---|---|---|
| `run_id` | uuid PK | 批次号 |
| `started_at` | timestamptz | 开始时间 |
| `finished_at` | timestamptz | 结束时间 |
| `source` | text | 本次采集来源/栏目 |
| `item_count` | int | 入库条目数 |
| `status` | text | `success / partial / failed` |
| `error` | text | 失败原因摘要 |

### 3.4 RLS 权限策略
- 匿名 / 已登录用户：对 `admission_infos`、`admission_schools` **仅 SELECT**。
- 写入：仅由 Edge Function 使用 `service_role` 凭证完成（服务端密钥，绝不写进前端 HTML）。
- 不开放匿名写入采集表；采集表不纳入现有 `workspaces` 的按账号同步逻辑。

---

## 4. Edge Function 设计（后续实现）

### 4.1 目录结构（已落地的实际文件）
```
ElectroGrad/
  index.html
  vendor/
  collect/
    COLLECTION_PLAN.md                 ← 本方案
    collect.mjs                        ← 本地 Node 采集脚本（可手动跑 / 挂计划任务）
    collected_infos.json                ← 脚本产出：信息条目
    collected_schools.json              ← 脚本产出：院校候选
    ElectroGrad采集数据_<日期>.json      ← 前端可直接「导入采集数据」的备份格式
    migrations/
      0001_admission_tables.sql         ← 三张采集表 + 只读 RLS
      0002_school_fields_and_cron.sql   ← 院校科目/年份字段 + 可选 pg_cron 调度
      0003_school_more_fields.sql        ← 学院/代码/学习方式/定位分层列
    supabase/functions/
      collect-admission/index.ts        ← Edge Function：鉴权、栏目+国家线抓取、哈希去重、派生院校、入库
```

### 4.2 运行流程
1. 定时触发（或手动调用）。
2. 按来源列表发起 `fetch`，带浏览器 UA，控制单次请求间隔，遵守 `robots.txt`。
3. 解析 HTML，抽取标题 / 链接 / 日期 / 栏目类别；二级页面再抽招生人数、分数线等。
4. 内容哈希比对：无变化则跳过；有变化则更新 `fetched_at` 与摘要。
5. 写入 `collection_runs` 记录批次结果；出错只记日志，不中断其他来源。
6. 前端登录后只读拉取，按 `type`/`region`/关键词过滤。

### 4.3 采集源分层（稳定性不同，分两期落地）

**一期（较稳定，优先做）——研招网公开栏目静态列表**
- 政策资讯：`/kyzx/zcdh/`、`/kyzx/jybzc/`
- 招生简章：`/kyzx/zsjz/`
- 网报公告：`/sswbgg/`
- 复试调剂：`/yztj/`
- 可稳定抽取：标题、原文链接、发布日期、栏目类别、来源站点。

**二期（受限，作为增强）——逐校目录 / 分数线 / 报录比**
- 院校库 `/sch/`、硕士目录 `/zsml/`、各校研究生院 / 学院官网。
- 现实限制：大量内容为前端动态加载，或需会话/登录；各校页面结构差异大；部分存在反爬。
- 落地方式：能稳定解析的字段入库；解析不到的字段留空并标"待人工核验"；**不编造招生人数、分数线、报录比**。

### 4.4 调度方式
- 优先用 Supabase 项目内置定时（pg_cron 或 Edge Function schedule）按日触发一次；招生季可加密到每日。
- 函数须可被手动调用（`supabase functions invoke collect-admission`）用于上线验证与补跑。
- 若 Supabase 函数配额或地域受限，可把同一套抓取/解析脚本改部署到自有服务器定时运行。

---

## 5. 上线前需要准备的凭证与环境

| 项 | 位置 / 获取方式 | 用途 |
|---|---|---|
| Supabase service_role key | Supabase 后台 → Settings → API → `service_role` key | Edge Function 写入采集表；**属敏感凭证，只存在于后端与部署环境，绝不写进 `index.html`** |
| Supabase CLI | 本机安装（`npm i -g supabase` 或 scoop）后 `supabase login` | 登录项目、部署函数、执行迁移 |
| 项目关联 | `supabase link --project-ref lwnbkndxgduitkxnscqx` | 把本地函数与云端项目绑定 |
| 项目引用 | 现有 URL 前缀 `lwnbkndxgduitkxnscqx`（保持不变） | — |

> 说明：现有匿名 publishable key 继续用于前端登录与 `workspaces` 同步，不替换、不下发 service_role 到网页。

---

## 6. 前端对接（编码阶段，后续改动 `index.html`）

在现有"信息中心 / 择校中心"内做分区，不重设计：
1. **云端采集区**：从 `admission_infos` / `admission_schools` 只读拉取，展示标题、类别、来源、发布/抓取时间、核验状态、原文链接。
2. **我的录入区**：保留现有本地手动录入条目，与云端条目分开列示，避免混淆。
3. 收藏、已读、对比等交互只写本地状态，不同步到采集表。
4. 兜底：未登录、采集表不存在、查询失败或断网时，安静回退到本地录入，不弹错、不阻塞现有功能。
5. 现有搜索、分类、收藏、已读筛选在两个分区上保持一致。

---

## 7. 上线步骤（可照做）

### 7.1 本地闭环（无需 Supabase 授权，现在就能用）
1. 在 `collect/` 目录打开终端，运行 `node collect.mjs`。
2. 脚本抓取研招网简章 / 政策 / 复试调剂栏目，生成 `collected_infos.json`、`collected_schools.json` 与 `ElectroGrad采集数据_<日期>.json`。
3. 浏览器打开 `index.html` → 数据备份与恢复 →「导入采集数据（合并）」，选择生成的采集 JSON；信息与院校候选并入，不覆盖现有记录。
4. 想定期更新：在本机 Windows 计划任务里定时运行 `node collect.mjs`，再手动导入（本机关机期间不采集）。

### 7.2 云端自动采集（需要 Supabase 项目管理员授权）
**路径 A：后台手动执行 SQL（最简单，无需装 CLI）**
1. 登录 Supabase 后台 → SQL Editor → 新建查询，依次执行 `migrations/0001_admission_tables.sql`、`migrations/0002_school_fields_and_cron.sql`、`migrations/0003_school_more_fields.sql`：创建三张采集表、只读 RLS，并补齐院校科目/年份/学院/代码/学习方式/定位分层列。
2. 记录项目的 `service_role` 密钥：Settings → API → `service_role`（仅后端使用，不写进网页、不发到聊天窗口）。

**路径 B：CLI 部署 Edge Function（定时自动采集）**
1. 安装 Supabase CLI（`npm i -g supabase`），登录：`supabase login`。
2. 关联项目：`supabase link --project-ref lwnbkndxgduitkxnscqx`。
3. 部署函数：`supabase functions deploy collect-admission`（函数目录在 `collect/supabase/functions/collect-admission/`）。
4. 在后台为函数配置环境变量（Edge Functions → 函数名 → Secrets / Environment Variables）：
   - `SUPABASE_URL`：项目地址；
   - `SUPABASE_SERVICE_ROLE_KEY`：service_role 密钥；
   - `MANAGEMENT_SECRET`：建议配置一串随机密钥；配置后调用方必须在请求头带 `x-management-secret`，函数才会执行。**不要把该密钥写进前端 HTML。**
5. 配置定时调度：
   - 方式一（pg_cron + pg_net，见 `0002` 文件底部注释）：开启两个扩展后，把注释里的 SQL 替换函数地址与密钥后执行；
   - 方式二：Supabase 后台的 Edge Function 定时触发器；
   - 方式三：本地 Windows 计划任务定时跑 `node collect.mjs`（口径与函数一致，但本机关机期间不采集）。
6. 先手动 `supabase functions invoke collect-admission`（或带 `x-management-secret` 请求函数地址）验证一次，再看 `collection_runs` 与两张采集表。

### 7.3 验证
1. 手动触发一次函数，查 `collection_runs` 批次状态与 `admission_infos` / `admission_schools` 入库条数。
2. 浏览器登录账号，信息中心 / 择校中心出现「采集信息 / 采集候选」分区；未登录或表不存在时回退本地，不报错。
3. 回归：登录注册、云端工作区同步、Realtime、离线可用、本地增删改、JSON 导入导出、账号切换均不受影响。

### 7.4 二期（逐校目录 / 分数线 / 报录比）
研招网院校库、专业目录为前端动态加载，列表无公开静态接口；逐校复试线 / 报录比分散在各校官网。需先锁定目标院校名单，再为定向官网写解析规则；能取到的字段入库，取不到留空标「待核验」，不编造。

---

## 8. 风险、限制与合规

- **页面改版会导致解析失效**：官网栏目结构随时调整，选择器需要维护；批次记录用于发现解析为空或报错。
- **动态加载 / 反爬 / 登录墙**：服务端 fetch 同样可能拿不到部分内容；取不到就留空标注，不补假数据。
- **口径差异**：招生人数、分数线、报录比各校统计口径不同，采集结果仅作线索，关键决策需以官网原文和人工复核为准。
- **抓取频率**：控制请求间隔、不并发轰炸公开站点，遵守 `robots.txt` 与网站服务条款。
- **成本**：本方案不引入付费第三方 API；运行成本取决于 Supabase 函数与数据库配额。若配额不足，再评估自有服务器脚本。
- **数据安全**：采集表与个人 `workspaces` 隔离；前端不持有写入凭证。

---

## 9. 明确不做的事

- 不用假数据、示例数据填充统计图表或信息库。
- 不重建、不清空、不覆盖现有 Supabase `workspaces` 表与本地存储。
- 不更换 Supabase URL、匿名 key、存储键和现有账号体系。
- 不重写现有网站风格；新增内容沿用现有版式。
- 不把 service_role 等后端密钥下发到前端页面。

---

## 10. 当前落地状态分类

### 10.1 已完成（本机代码与脚本）
- 本地采集脚本 `collect.mjs`：研招网简章 / 政策 / 复试调剂栏目 + 国家线（参考）解析、去重、派生院校候选、产出可导入 JSON。
- 迁移 SQL：三表 DDL + 只读 RLS（0001）；院校科目/年份字段 + 可选 pg_cron 调度（0002）；学院/代码/学习方式/定位分层列（0003）。
- Edge Function：调用方鉴权、栏目 + 国家线抓取、`content_hash` 变更比对（新增/更新/跳过）、限速、错误隔离、批次记录、院校派生。
- 前端：信息中心 / 择校中心从 `admission_infos` / `admission_schools` 只读拉取，空表 / 表不存在 / 无权限 / 断网时安静回退本地；收藏、已读、对比等交互只写本地。

### 10.2 需要你在 Supabase 后台操作（本机无法代办）
1. 执行 0001、0002、0003 三段 SQL，创建采集表并补字段。
2. 部署函数（或由我在本机用 CLI 协助，但需要你先 `supabase login`）。
3. 在函数环境变量填入 `SUPABASE_URL`、`SUPABASE_SERVICE_ROLE_KEY`、`MANAGEMENT_SECRET`。
4. 选择定时调度方式（pg_cron / 后台触发器 / 本地计划任务）。
5. service_role 与 MANAGEMENT_SECRET 都只存在后端，**不要贴进聊天窗口或前端 HTML**。

### 10.3 受外部网站限制、暂无法自动取得
- 逐校专业目录、统考名额、复试线、报录比：研招网院校库 / 硕士目录为前端动态加载，部分页面需登录或有反爬；各校官网结构差异大。
- 这些字段在库里留空并标「待核验」，不编造；二期先锁定目标院校名单，再为定向官网写解析规则，关键数据以官方公示与人工复核为准。

---

## 11. 阶段七：2028 级（28 届）跟踪机制与届别口径

### 11.1 届别判定口径（后端 + 前端一致）
- **28 届 = 2028 级入学**，初试 2027 年 12 月；**27 级 = 2027 级入学**（往届参考）；`hist` = 2026 及更早往届；`pending` = 届别待核验。
- 入学年份只能由标题/正文中的**显式年份**确定；标题无显式年份，或后端回填年份与标题年份冲突时，统一归 `pending` 待核验，**不凭发布日期认定届别**。
- `data_year` 记录归档依据年份，不等于"本届"；前端分组优先后端 `data_year`，空值才用标题兜底，仍无法判定则标待核验。
- 历史届别数据全部保留，不删除、不覆盖；往届仅作对照，不伪装成 28 届招生信息。

### 11.2 2028 级跟踪优先内容（2027 年起逐步出现）
1. 2028 级招生简章 / 招生章程；
2. 硕士专业目录、研究方向与初试科目（含专业课大纲）；
3. 招生计划、推免（保送）名额与统考名额；
4. 2028 级复试线 / 报录比（公布后回填）。
跟踪顺序：先研招网统一栏目，再逐校研究生院 / 学院官网。

### 11.3 每条信息保留字段
原始链接（`url`）、发布日期（`publish_date`）、适用届别（`data_year` / 前端 cohort）、核验状态（`status`）、采集时间（`fetched_at`）、一级来源（`source_site`）。取不到的字段留空并标待核验，不编造招生人数、考试科目、分数线或录取信息。

### 11.4 信息来源扩展路线（分步落地，不采低质量信息）
- **现状来源**：研招网公开栏目（`yz.chsi.com.cn`），国家线为 2026 参考口径。
- **下一步**：按目标院校名单，逐站适配高校**研究生院官网**与**招生学院官网**的简章 / 目录页；每站单独写解析规则，先验证可稳定解析标题、链接、日期再入库。
- **质量门槛**：来源须为学校官方域名或研招网；聚合站、考研论坛、培训机构转载仅作线索，不作为正式来源；无法稳定解析的条目不入库充数。
- **限制**：高校官网结构不一、部分动态加载或有反爬；在逐站规则验证通过前，相关院校地区 / 专业 / 代码 / 科目 / 分数线字段保持留空待核验。

### 11.5 阶段七增量迁移
- `0007_clear_ambiguous_data_year.sql`：标题无显式年份的资讯、名称与链接均无年份的院校，清空 `data_year`，归入待核验；只 UPDATE，不删行，可重复执行。

---

## 12. 阶段八：数据质量核查、届别口径对齐与 2028 跟踪现状

### 12.1 本轮核查结论（2026-12-25 只读 + 增量 UPDATE）
- 资讯 `admission_infos` 222 条、院校 `admission_schools` 70 条、正式 `workspaces` 1 行；本轮未删行、未改院校表与工作区。
- **重复**：`content_hash` 无重复；同一国家线总览 URL 下 14 条分学科门类条目为设计内共享（各有独立分数摘要），另有 1 条泛化「2026考研国家线」为冗余候选（保留不删，待人工决定是否清理）。
- **来源有效性**：222 条 `source_site` 全部为 `yz.chsi.com.cn`（研招网官方），无聚合站、论坛或培训机构转载。
- **核验状态**：`已核验` 14 条（均为 2026 国家线分学科门类，分数取自官方页面）；`待核验` 208 条。除官方来源且数值已核对的国家线外，其余不得标记为已核验。
- **批次记录**：`collection_runs` 共 4 批，3 批 success、1 批 partial；partial 为历史 URL 唯一约束冲突（0005 已放宽为普通索引），本轮无新增 failed。

### 12.2 届别口径对齐（迁移 0008）
- 标题为**单一年份**且与回填 `data_year` 不一致：以标题显式年份为准回填（标题是可靠的内容年份证据）。
- 标题为**年份跨度**（如 `2024－2035`、`2025—2027`）或为 **HTML 锚点噪声片段**：届别存疑，清空 `data_year` 归待核验。
- 只 UPDATE `data_year`，不删行、不改标题/日期/URL/备注；可重复执行。
- 前端 `cohortOf` 优先后端 `data_year`，空值才用清洗后的标题兜底；标题经 `stripHtml` 剥离残留标签后再取年份，避免脏标题误判届别。

### 12.3 函数增量（collect-admission）
- 栏目标题先经 `cleanCell` 剥离 HTML 标签与实体；残留 `<a>` / `</a>` 文本视为解析噪声跳过。
- 国家线总览页已由 `collectNationalLine` 按学科门类派生，栏目列表不再重复抓取其泛化条目。
- 未引入新远程依赖；逐校目录 / 分数线 / 报录比仍按二期处理（见 4.3、10.3）。

### 12.4 2028 级跟踪现状（截至本轮）
- 库内 `data_year=2028` 条目为 **0**：当前时点（2026 年 12 月）2028 级简章 / 目录尚未发布，符合事实；前端 28 届分组在为空时显示空态提示，不把往届口径当作本届。
- 跟踪优先级不变：简章 → 专业目录与初试科目 → 招生计划与推免名额 → 复试线 / 报录比；2027 年起随官方发布陆续入库。
- 电子科学与技术及相关方向（0809 电子科学与技术、0854 电子信息各领域）在择校库保留电子类标签与相关性过滤；不排除其他院校，电子类仅作优先线索。

### 12.5 已知限制
- 逐校研究生院 / 学院官网尚未逐站适配；院校地区、专业代码、研究方向、初试科目、统考名额、复试线字段多为空，标待核验，未编造。
- 定时任务（pg_cron）命令内联携带鉴权头属现状设计；后端密钥不进入前端、仓库与聊天记录。后续如需轮换密钥，同步更新定时命令与函数 Secrets。
- 国家线为 2026 参考口径；2027 国家线公布后需更新函数内 `NATIONAL_URL` / `NATIONAL_DATE`。

---

## 13. 阶段九：首页时政热点（与招生资讯分表管理）

### 13.1 数据分离
- 时政热点写入全新表 `public.hot_news`（迁移 `0009_hot_news_table.sql`），与 `admission_infos` / `admission_schools` / `collection_runs` / `workspaces` 互不影响；现有表、字段、RLS 与个人工作区数据不改动。
- 字段：`id, title, summary, category, publish_date, source, source_site, url, content_hash, status, fetched_at`；前端匿名 / 登录只读，写入仅由后端 service_role 函数完成。

### 13.2 采集函数 collect-news
- 独立 Edge Function `collect-news`：复用既有鉴权（`x-management-secret`）、REST 写入、`content_hash` 去重、来源错误隔离模式，不引入远程依赖。
- 当前接入已验证可达的研招网政策 / 教育政策栏目；政府网、新华社、人民网等站点结构与云端可达性需逐站验证后再追加进 `SOURCES`，解析失败的来源单独隔离，不影响其余来源与已有数据。
- 列表页无独立摘要时 `summary` 留空，不编造；取不到的日期留空；条目状态标「待核验」。
- 历史条目保留不删；按 `content_hash` 比对，仅写入新增 / 内容变化条目；采集失败时前端保留已有热点与本地示例兜底。

### 13.3 前端展示
- 总览横幅优先读取云端 `hot_news` 最新一条；云端无记录 / 读取失败时回退本地示例池，并在 meta 行标注「本地示例，联网后自动更新官方热点」。
- 展示来源、发布日期、抓取时间与原文链接；正文 / 摘要 16–18px、加大行距；来源与时间为小字；窄屏自适应。

### 13.4 调度频率
- 招生资讯沿用既有每日 06:00（北京）采集任务；时政热点为独立 cron，每 6 小时检查一次（每日至少一次）。频率在评估服务器负载后调整，不重复创建无意义任务。

### 13.5 批次观测表与授权
- 批次记录表 `public.hot_news_runs`（迁移 `0010_hot_news_runs.sql`）：记录每次运行的 `collected/inserted/updated/skipped/status/error`，便于排障；前端不读取本表。
- 两张新表除 RLS 策略外，需显式 `grant all ... to service_role; grant select ... to anon, authenticated;`；缺表级授权会导致后端 upsert/insert 403 被静默捕获，表现为「函数运行但 0 条入库」。迁移文件已补齐授权，可重复执行。

### 13.6 本轮实测结果（2026-12-25）
- `collect-news` 已部署 ACTIVE v2；定时任务 `collect-news-every-6h`（pg_cron jobid=2，`0 */6 * * *` UTC，即北京 06/12/18/24 点），与招生资讯每日 06:00 任务（jobid=1）相互独立。
- 手动触发一次：`collected=114, inserted=114, status=success, errors=0`；`hot_news` 114 条，标题 / 链接 / 来源 / 日期无缺失，全部 `.html` 官方链接，状态「待核验」。
- 前端匿名 REST 可读 `hot_news=114`；`admission_infos=222`、`admission_schools=70`、`workspaces=1` 未变动。

### 13.7 已知限制
- 时政权威源（政府网 / 新华社 / 人民网等）的列表结构与云端可达性尚未逐站验证，当前先落地已验证来源；未验证源不入库充数。
- 时政摘要依赖原文页面摘要字段，取不到即留空，前端以「点击原文查看官方详情」引导，不生成推测摘要。

## 14. 阶段十：综合时政多源扩展与同步健壮性审查

### 14.1 多源配置（collect-news v3）
- 接入七源：研招网政策（考研政策）、研招网教育政策（教育政策）、中国政府网 `/zhengce/`（国内时政）、人民网国际（国际时政）、人民网教育（教育政策）、人民网经济（经济政策）、教育部 `/jyb_xwfb/`（教育政策）。
- 六分类：国内时政 / 国际时政 / 教育政策 / 科技动态 / 经济政策 / 考研政策。**科技动态**当前无稳定可解析的官方源，分类占位、不充数。
- 去重依据：原文 URL + `source_id`（来源站内标识）+ `content_hash`（标题 + URL + 分类内容指纹）；跨源按 URL 去重；`source_id` 由迁移 0011 新增列与普通索引承载。
- 每源独立 try/catch，独立向 `hot_news_runs` 写一行（`collected/inserted/updated/skipped/status/error`）；单源失败不影响其余来源与已有数据；列表页取不到摘要时 `summary` 留空，不编造。

### 14.2 增量迁移 0011
- 仅为 `public.hot_news` 增加可空 `source_id` 列，并建 `(source_site, source_id)` 普通索引；不删除、不改写任何现有记录；不影响 admission_infos / admission_schools / workspaces；幂等、可重复执行。

### 14.3 前端展示与空数据保护
- 热点面板：分类标签筛选、默认折叠 5 条、「查看更多 / 收起」；每条显示标题链接、来源、日期、分类标签与原文链接；总览横幅仍取云端最新一条。
- 空数据保护：登录后若云端工作区业务集合全空而本地非空，判定为异常空数据，保留本地并提示，不用空白默认数据覆盖本地。

### 14.4 本轮核实状态（2026-12-25 云端实测）
- 云端计数：`admission_infos=222`、`admission_schools=70`、`hot_news=256`（原 114 + 新入库 142）、`hot_news_runs` 新增七行；`workspaces` 正式账号 1 行（业务集合为空，本地预置未上传）。
- 经后端 `pg_net` 复用 `cron.job` 既有请求头触发一次 `collect-news`（未读取、未回显 `MANAGEMENT_SECRET`），七源独立批次全部 `success`：研招网政策 41 抓 / 39 新；研招网教育政策 85 抓 / 8 新 / 75 重复；中国政府网政策 5 / 5 新；人民网国际 16 / 14 新；人民网教育 14 / 13 新；人民网经济 19 / 16 新；教育部新闻 63 / 47 新。无 error。
- 分类分布：教育政策 143、考研政策 39、政策资讯 39（历史遗留旧分类，未回填新分类以免误判）、经济政策 16、国际时政 14、国内时政 5；**科技动态 0 条**。
- 触发 ≠ 长期运行：每 6 小时 cron 仍为正式定时链路；本次仅为一次后端手动触发验证。本机探测可达 ≠ 云端可达，历史跑不通源仍按 14.5 记录原因。

### 14.6 待部署：中科院动态源（科技动态）
- 科技部 most.gov.cn 首页为 JS 壳（响应 157B）、新闻动态 404；已识别替代官方源 **中国科学院 cas.cn**：本机可达（200），列表 `./kj|syky|cg/YYYYMM/t20261223_xxx.shtml` 稳定，解析正则与日期提取已在 `index.ts` 适配（parser `cas`，分类「科技动态」）。
- 该源代码已入仓库，但**本次未在云端部署启用**：Management 部署端点需 multipart 且当前会话无法在不触碰 service_role 的条件下完成编译上传；云端出口对 cas.cn 的可达性尚未验证。待后续在 Supabase CLI / 后台 `functions deploy collect-news` 上线后，再以 `hot_news_runs` 分源记录核实；上线前科技动态保持占位，不充数。

### 14.5 未接入源及本机探测原因
- 新华社 news.cn：列表 JS 渲染、链接模式不匹配；科技部 most.gov.cn：首页 JS 壳、新闻动态 404；人民网时政 politics 403、人民网科技列表 JS 渲染仅显许可证；人民网 RSS 502；gov.cn 要闻 JS 壳、国务院栏目 403。后续逐站适配，不拿聚合站 / 培训机构转载充数。

### 14.6 同步模块审查（尚未实测，待隔离测试账号）
- 跨设备自动保存、云端读取、Realtime、冲突保护、断网补同步的双端 A–F 实测，阻塞于尚无已确认的隔离测试账号；不得使用正式账号做破坏性测试。审查结论与防护点见阶段十验收报告。

## 15. 阶段十二：28 届届别隔离、变更历史版本与院校官方入口

### 15.1 届别口径（前端 + 后端一致）
- 当前目标届：**28 届 = 2028 级入学**（2027 年 12 月初试）；27 级及更早为历史参考，不与本届混合统计。
- 届别判定：以后端 `data_year`（入学年份）优先，标题显式年份为辅；二者冲突归「届别待核验」，**不得仅凭发布年份认定届别**。
- 状态枚举：`已发布`（存量「已核验」前端按已发布展示）、`待核验`、`官方暂未公布`、`采集失败`；不加 CHECK 约束以兼容存量数据。
- 28 届简章 / 专业目录 / 初试科目 / 招生计划 / 推免 / 学制 / 复试线 / 拟录取 / 调剂：2028 级官方尚未发布，前端空态显式提示「官方暂未公布」，不以 27 届口径冒充本届，不生成占位条目。

### 15.2 增量迁移 0012（幂等，已在云端执行）
- 新建 `admission_info_versions`：信息变更时留存旧快照（info_id / title / type / data_year / publish_date / source / url / status / note / source_site / snapshot / content_hash / change_reason / captured_at），历史版本保留，不静默覆盖。
- `admission_schools` 新增 `website / grad_site / notice_url` 三个官方入口列，默认空字符串；无可靠官方来源时留空，前端显式提示「暂未找到官方页面」，不凭校名拼接域名。
- 只新增表 / 列 / 索引 / 只读策略，不删除、不改写既有数据。

### 15.3 后端 collect-admission v3（已云端部署）
- 采集到内容变化（content_hash 不同）时，先把旧记录完整快照写入 `admission_info_versions`，再 upsert 最新条目；新增条目不写历史版本。
- 国家线条目状态由「已核验」改为「已发布」对齐口径；既有栏目（简章 / 政策资讯 / 复试通知）容错去重逻辑不变。
- 28 届信息待官方发布后由每日 cron 自动发现、去重入库；当前无 28 届官方内容，采集 0 条属正常，不判失败。

### 15.4 院校链接核查（2026-12-25 本机实测）
- 70 所院校现有简章链接全部 HTTP 200、标题命中校名，无失效 / 错误跳转；来源均为研招网官方域名 `yz.chsi.com.cn`。
- 其中 21 条为**博士招生简章**（标题含「博士」），前端打「博士简章」性质提示，硕士口径以院校官网为准；记录不删除。
- 学校官网 / 研究生院 / 招生公告栏目 / 学院 / 科目书目 / 复试线 / 拟录取等具体页面，需逐校访问官方站点核实；本轮无可靠来源，字段留空并在前端标注，不拼接域名、不填猜测值。
- 外链统一 `target="_blank" rel="noopener"`，不离开当前页面。
