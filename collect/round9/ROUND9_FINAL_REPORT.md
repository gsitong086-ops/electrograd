# ElectroGrad round9 院校库专项整改 · 最终交付报告

> 报告口径：只记录本轮实际完成与实际观测到的结果；计划项、静态推断项与未执行的实测项分别标注，不把模拟/代码审查当作浏览器实测。

## 一、基线与交付版本

| 项 | 值 |
| --- | --- |
| 起始基线 | round9，HEAD `4f7a6db` |
| 本轮交付提交 | `7be46cd`（main，已推送远端） |
| 远端 main | `7be46cd41b4db5a6fa78aa2ff6d175de0970a945` |
| 线上地址 | https://gsitong086-ops.github.io/electrograd/ |
| 本地根 index.html | 531571 字节，SHA256 `C9D0FC566DBF77E3502050E80E77478502EBD820B7F783D6D2D517296CC67E1E` |
| deploy 副本 index.html | 531571 字节，SHA256 `C9D0FC566DBF77E3502050E80E77478502EBD820B7F783D6D2D517296CC67E1E` |
| 线上 index.html | 531571 字节，SHA256 `C9D0FC566DBF77E3502050E80E77478502EBD820B7F783D6D2D517296CC67E1E` |

三端 SHA256 与字节数一致；线上已带本轮标题口径改动（已回读校验标识存在）。

## 二、云端数据回读（保护前后对比，只读 anon 通道）

| 表 | 基线（round9 前） | 本轮回读 | 是否变动 |
| --- | --- | --- | --- |
| admission_schools | 70 | 70 | 未变 |
| admission_infos | 224 | 224 | 未变 |
| admission_school_notices | 569 | 569 | 未变 |
| hot_news | 510 | 510 | 未变 |
| admission_colleges | 57 | 57 | 未变 |
| admission_majors | 281 | 281 | 未变 |
| admission_directions | 686 | 686 | 未变 |

未执行清库、重置 workspace、删除院校/资讯/通知/热点、覆盖既有入口或修改 Cron 频率。majors 中 `data_year=2028` 为 0。

## 三、本轮实际修改文件清单

deploy 仓库（`.tools/deploy/`）：

1. `index.html`：院校详情页“招生信息”标题由固定“2028 届”改为按该校届别口径区分——28 届仍显示“招生信息（2028 届）”，其余显示“招生信息（往届参考 · 非 28 届口径）”，避免往届数据被当作 2028 届。
2. `collect/round9/gen-jsnu-payload.mjs`：修复江苏师范大学目录方向 id 生成，由 8 位 FNV 哈希改为 `major_id + 方向序号`，消除同 major 下哈希碰撞导致的 id 重复。
3. `collect/round9/jsnu_payload.json`：按修复后逻辑重新生成的结构化载荷。
4. `collect/round9/colleges.sql` / `majors.sql` / `directions.sql`：重新生成的幂等 INSERT（`on conflict(id) do update`），执行顺序 colleges → majors → directions。
5. `collect/round9/gap_after_round9.json`：70 校三官方入口 + 三表专业目录逐校缺口清单。
6. `collect/round9/build-gap.mjs`、`collect/round9/check-js.mjs`：缺口统计与内联 JS 语法校验脚本。

## 四、江苏师范大学目录（待入库，已就绪）

来源：`http://yjszs.jsnu.edu.cn/6f/a1/c8964a421793/page.htm`（官方研招网 2027 硕士目录附件），school_id `2a29e0e52`，code 10320。

| 项 | 解析条数 | 去重后入库口径 |
| --- | --- | --- |
| 学院 colleges | 19 | 19 |
| 专业 majors | 119 | 119 |
| 方向 directions | 258 | 244（同一专业下同名方向重复 14 条，由唯一索引 `major_id,name,data_year` 去重） |

本地校验：
- 主键 id 全部唯一：colleges 19 / majors 119 / directions 258，0 重复。
- 外键链完整：majors.college_id → colleges.id 悬空 0；directions.major_id → majors.id 悬空 0。
- 年份：全部 `data_year=2027`，无 2028 冒充。
- 执行顺序：colleges → majors → directions；SQL 幂等可重复执行。

入库后云端三表预期：colleges 76、majors 400、directions 930（686+244）。
> 注意：此前预估的 944 方向按 258 全量计算，实际去重后为 244，预期 930，以本报告为准。

## 五、官方入口完整性统计（云端只读回读，70 校）

| 字段 | 已核实 | 待核实/空值 |
| --- | --- | --- |
| website 学校官网 | 14 | 56 |
| grad_site 研究生院 | 50 | 20 |
| notice_url 招生公告栏目 | 37 | 33 |
| 有结构化专业目录（三表 majors>0） | 2（北师大、安徽师大） | 68（含待入库的江苏师大） |

逐校缺失名单与现有 URL、三表计数见 `collect/round9/gap_after_round9.json`（`missingWebsite` / `missingGrad` / `missingNotice` / `missingCatalog`，rows 内逐校标注）。

规则执行：未猜域名；未把学校主页冒充研究生院；未把研究生院首页冒充公告栏目；已有正确链接未覆盖；空值保留并标注“待核实”。本轮入口回填未落地，原因见第七节“外部访问受限 / 需用户条件”。

## 六、自动采集批次回读（真实记录，不以函数 ACTIVE 判定成功）

最新 `collection_runs`（按 started_at 倒序前 3 条 notices + admission）：

| source | status | started_at (UTC) | item_count | error 摘要 |
| --- | --- | --- | --- | --- |
| school-notices | partial | 2026-12-30 18:00:04 | 282 | 批次墙钟预算 110000ms 内未处理全部来源 |
| yz.chsi.com.cn | success | 2026-12-29 22:00:01 | 0 | 无 |
| school-notices | partial | 2026-12-29 05:24:46 | 526 | 部分来源信号中断；个别 URL 唯一约束 409 |

- notices 函数云端版本为 v8；上表 18:00 批次仍带旧版“110000ms 墙钟预算”错误，v8 下一批次调度为 UTC 00:00（北京时间 08:00），本轮尚未到点，**running → 终态（success/failed）的完整状态变化尚未在真实批次上观测到**。
- Cron 频率未改：admission `0 22 * * *`；news `*/5 * * * *`；notices `0 */6 * * * *`。

## 七、问题分类（按任务要求）

### A. 已完成（本轮可直接落地并已验证）
1. 前端静态审计：列表/详情/筛选/搜索/排序/分页/重置/专业代码 4 位前缀匹配/三表层级/资讯与通知届别隔离/字段映射，未发现假分页、字段映射错误或对已入库 70 校的硬编码剔除。
2. 修复详情页招生信息标题届别口径，避免往届冒充 2028 届。
3. 修复江苏师大目录方向 id 碰撞，重生成幂等 SQL/载荷并通过外键链、年份、唯一性本地校验。
4. 生成 70 校入口与目录缺口逐校清单。
5. 三端 index.html 一致性核对（本地根 = deploy = 线上，SHA256 一致）。
6. 云端只读回读确认现有数据未被改动。

### B. 等待定时批次（外部时间触发，不重复失败探测）
1. notices v8 下一批次（UTC 00:00）后，需回读 `collection_runs`：run_id/started_at/finished_at/status/item_count/error，确认 running → 终态，且 item_count 与错误信息可追溯。
2. 若 v8 批次仍 partial，需结合实际日志定位是单源超时、反爬中断还是写入 409，再决定是否调整；本轮未改动函数代码与 Cron。

### C. 等待官方公布
1. 2028 级招生目录：当前 majors 中 2028 数据为 0；未公布的学校前端保持“待公布/官方暂未公布”，不用 2027 或本科目录冒充。
2. 其余 67 校结构化目录：优先等高校研招网公开静态页或官方 PDF/XLSX 附件；无公开官方源的不填充虚假数据。

### D. 外部访问受限（本轮阻塞项）
1. 内置浏览器（bib）通道卡死：`listBrowsers` 存活，但 `listTabs/evaluate/导航/新建标签` 全部 TASK_TIMEOUT。浏览器真实回归（70 校展示、地区/代码/专业/年份筛选、详情进入、三表层级、资讯跳转、通知届别、刷新保留、移动端窄屏）**本轮未执行**；仅完成前端静态代码审计。
2. 写库通道不可用：本地 REST 以 anon key 只读，三表 INSERT 返回 42501（anon 只读）；本地无 Supabase CLI / psql / deno；无 service_role key、无 MANAGEMENT_SECRET；Management API 用 anon 返回 401。江苏师大目录入库、入口回填因此未落地。
3. 研招网动态目录未登录需签名；多数高校目录为 JS 渲染 / PDF / Excel 附件，无公开静态接口，批量自动解析受限。

### E. 需要用户提供的测试条件
1. 合法写库/管理授权（二选一）：
   - 在内置浏览器登录 Supabase Dashboard 恢复会话，使浏览器通道可经 Management `/database/query` 执行 SQL；或
   - 提供仅用于脚本执行的合法 service_role（不得入前端、仓库、聊天记录；经后台 Secrets 配置）。
2. 独立隔离测试账号：用于双设备登录、同步、Realtime、冲突保护、断网恢复、跨设备读取验收；本轮未用正式账号做破坏性测试。
3. 浏览器通道恢复后，需补做一轮真机/浏览器回归与手机窄屏布局验收。

## 八、阻塞时的入库与回填步骤（待授权恢复后执行）

### 江苏师大目录入库
1. 按顺序执行 `colleges.sql` → `majors.sql` → `directions.sql`（幂等）。
2. 执行后重新只读查询三表计数，预期 76 / 400 / 930。
3. 校验：majors.college_id、directions.major_id 悬空为 0；无错误院校归属；无重复键；江苏师大 data_year=2027。
4. 回读三表后再更新前端展示，不凭 INSERT 成功提示判定入库完成。

### 入口回填（按 gap 清单逐校）
1. 学校官网 / 研究生院 / 公告栏目三个字段分别独立核实，优先学校官方域名与研招网实际入口。
2. 公告栏目指向招生公告栏目，不用研究生院首页或学校首页替代。
3. 空值保护 + 精确 school_id 匹配；已有正确链接不覆盖；无法核实的保留空值并记录原因、核实时间与验证方式。

## 九、未验证 / 失败项（如实记录）

- 浏览器端真实回归：未执行（通道卡死），不能据此判定前端功能在真机/浏览器下全部通过。
- 双设备同步、Realtime、冲突、断网恢复、移动端真机布局：未验证（无独立测试账号 + 浏览器通道不可用）。
- 三表写入：未在正式库执行（42501 只读），入库结果以授权恢复后的回读为准。
- v8 真实批次终态：待下一批次观测。

## 十、最终结论

**基础版本是否达到交付标准：部分达到。**

- 已达到：70 校名单在前端可检索、筛选、分页的代码路径健全；现有数据完整未被改动；专业目录与入口清单已盘点到校；采集记录可回读；前端口径不会把往届当作 2028 届。
- 尚未达到“可长期使用的完整院校数据库”的剩余缺口：
  1. 浏览器/真机回归未跑通，列表与详情的实际交互尚未在真实环境验收；
  2. 写库授权未恢复，江苏师大目录与 56/20/33 个官方入口缺口尚未回填；
  3. 仅 2 校有结构化目录，其余学校待官方公开目录后增量导入；
  4. v8 采集尚未经真实批次终态验证。
- 本轮未把计划、代码审查或模拟结果写成已完成；未清库、未改 Cron、未伪造官方数据、未泄露密钥。
