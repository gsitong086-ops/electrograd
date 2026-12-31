# ElectroGrad round14 收尾报告（2026-12-31）

> 本轮在既有上线版本上增量修改：不重建项目、不重写 index.html、不输出纯报告。
> 数据安全：不清库、不删 70 所正式院校、不删个人 workspace、不删任务/课程/资料/日历/专注、不覆盖已有正确招生数据、不编造 2028 信息、不把 service_role / MANAGEMENT_SECRET 写入前端、不改 Cron 频率、不重写 Git 历史、不强制推送。

## 一、本轮 Git 提交链（本地 = 远端 main）

| 提交 | 说明 |
| --- | --- |
| 907edf6 | round13 基线（通知去噪 v11、窄屏模拟验收、入口/目录/同步阻塞项记录） |
| f924d16 | round14：通知批次防卡死加固 + 热点三级相关性过滤 + 前端待审核热点默认隐藏与开关 |

- 远端 main HEAD：`f924d16`（`907edf6..f924d16 main -> main`，已推送成功）。
- 前端 `index.html`、`collect-school-notices/index.ts`、`collect-news/index.ts` 三处改动均在该提交内。

## 二、云端基线（本轮结束时回读，不以旧快照为准）

| 表 | 数量 / 口径 |
| --- | --- |
| admission_schools | 70 所正式院校；website 缺 56、grad_site 缺 20、notice_url 缺 33 |
| admission_infos | 224 条 |
| admission_school_notices | 572 条 |
| hot_news | 558 条：待核验 554、待审核 4 |
| admission_colleges / majors / directions | 76 / 400 / 930 |
| admission_majors data_year=2028 | 0 条；400 条 majors 全部 data_year=2027 |

## 三、已完成项

### 1. 通知失效批次如实归档（只补终态，不伪造 success）

- `collection_runs` 中仅 1 条 `running`：`run_id=418d4a3f-ab0c-41de-8209-d92b691eb5d0`，source=school-notices，started_at `2026-12-31 12:00:03.619+00`，finished_at=null，item_count=0。
- 证据判定为失效旧批次：12:00–12:02:25 UTC 期间 25 个 `admission_sources` 的 `last_checked_at` 全部推进过，之后到 12:15 UTC 再无推进、无新通知入库；该批次由 v9 旧实例启动，v10/v11 已部署替换、旧实例下线。
- 已用 SQL 将该批次 UPDATE 为 `status='failed'`、`finished_at=now()`、item_count=0，error 注明「旧版本实例处理至 12:02:25 UTC 后挂起未收尾，v11 部署替换后补终态归档；非采集成功，item_count 未回填」。
- 归档后 collection_runs 无残留 running（partial 9、success 5、failed 3）。**未把该批次标记为 success，未回填 item_count。**

### 2. notices 后端防卡死加固（已部署 v12）

`collect-school-notices/index.ts` 原有 AbortController 10s 超时 + 重试 1 次 + `runFinished` 幂等收尾，但 `r.text()` / `r.json()` 的 body 流读取无独立超时，是潜在挂起点。本轮新增 `withTimeout<T>()` Promise 包装：

- `rpcFetch` 的 `r.json()`、`restGet` 的 `r.json()`、直连分支的 `r.text()` 分别包裹独立超时；
- 连接中断与 body 读取超时都能被兜底中断，不再拖住整个批次导致永久 running；
- 其余采集、去重、终态收尾逻辑未改。

部署：先 `bundleOnly=1` 探测打包通过（201），再正式部署；回读 GET `/functions` 确认 **collect-school-notices v12 ACTIVE**，updated_at 已更新。

### 3. hot_news 热点三级相关性过滤（已部署 v6）

`collect-news/index.ts` 新增 `classifyNewsRelevance(title)` 三级判定，`parseAnchorItems`、`parseGovItems` 两个解析器均接入：

- `drop`（明确文体/娱乐/营销，**不入库**）：晚会、音乐会、合唱团、交响乐、演唱会、综艺、电影、电视剧、影视、明星、粉丝、首映、颁奖典礼、球赛、篮球赛、足球赛、嘉年华、文艺汇演/演出、歌友会、选秀、歌舞、影讯、影展、签售、代言、促销、广告、展销会；
- `keep`（政策/会议/科技/教育/考研/法治/外交/国际/经济等）：入库 `status='待核验'`；
- `review`（语义词不足、归属存疑）：入库 `status='待审核'`，不与正式时政混排。

**保守口径**：KEEP 词表偏宽，含「教育/学生/学校/大学」等词，多数学校与科技动态判 keep；DROP 只挡明确的文体娱乐营销条目，避免误删有学习价值的内容。

部署：先 `bundleOnly=1` 探测通过，再正式部署；回读确认 **collect-news v6 ACTIVE**，updated_at 已更新。

### 4. 存量热点噪声标记（只打标、不删除行）

存量 558 条不批量删除。明确文体噪声 4 条已按 url 精确 UPDATE `status='待审核'`：中科院篮球嘉年华、中科院合唱团交响管乐大思政课、中科院合唱团新年音乐会、北航师生荣光晚会。其余模糊存量保守保留为待核验，未强行隐藏，避免误删。

处理后状态：待核验 554、待审核 4。

### 5. 前端待审核热点默认隐藏 + 人工开关（已随前端上线）

`index.html` 热点部分：

- 新增 `showPendingNews`（默认 false）；`filteredNews` 先按可见性过滤（`showPendingNews` 或 `status≠'待审核'`）再做分类/搜索；
- 新增 `pendingNews()` 取待审核集合；`renderNewsPanel` 分类计数改用可见集合；
- 工具栏新增 `#newsPendingBtn`（文案在「查看待审核热点 / 隐藏待审核热点」间切换，激活态高亮）与 `#newsPendingCount`（显示待审核条数）；
- 待审核条目原始记录保留在云端，仅前端默认隐藏，人工复核后可改回「待核验」。

线上实测：默认视图不显示待审核噪声；点击开关后待审核条目可见，再次点击恢复隐藏。

### 6. 既有手动刷新入口复核存在

- 资讯 `infoRefreshBtn` → `refreshCloudCollection('info')`；目录 `catalogRefreshBtn`；院校 `schoolRefreshBtn`。
- 热点 `refreshCloudNews()` 真实调 `loadCloudNews()` 拉云端；读取失败时保留现有热点，不清空已有数据。

## 四、自动更新批次观察（回读 collection_runs / hot_news_runs）

- Cron 调度本轮未做任何改动：admission 每日 22:00 UTC、news 每 5 分钟、notices 每 6 小时。
- **admission（yz.chsi.com.cn）**：最近 2026-12-30 22:00 UTC success，item_count=0（增量无新增，非失败）；2026-12-31 22:00 UTC 批次尚未到点。
- **news**：2026-12-31 12:20 UTC 各源全部 success（研招网政策/教育政策、中国政府网、人民网国际/教育/经济、中科院动态、**教育部新闻 collected 63**）。前轮 failed 的「教育部新闻」源本轮已恢复。inserted=0 系存量已存在、无新增。
- **notices**：06:00 / 12:00 两批为旧版挂起残留，已归档 failed（见三-1）；`admission_sources` 的 `last_checked_at` 停在 12:02:25 UTC。**v12 加固后的健康批次需等待下一批次调度（18:00 UTC / 北京 02:00 后）回读终态确认，本轮不判定为已修复成功。**

## 五、阻塞 / 未完成项（如实标注，不伪造完成）

| 事项 | 现状 | 阻塞原因 / 所需条件 |
| --- | --- | --- |
| 院校官方入口回填 | website 缺 56、grad_site 缺 20、notice_url 缺 33；`admission_sources` 中已绑定 school_id 的研招网 URL 与 schools.notice_url 已对齐，无错配 | 前端浏览器直连 .edu.cn 受 CORS 限制，不能凭校名/域名猜官网；需后端在采集通道合法抓取并核验页面归属后回填，未核实字段保留空值 |
| 2028 招生目录 | 400 条 majors 全为 2027，2028=0；colleges 76 / directions 930 | 2028 级官方目录尚未公布；无新官方数据前不扩充、不把 2027 冒充 2028 |
| 双设备 / 冲突 / 断网同步 | 代码侧具备：auth 注册/登录/登出、workspaces 表读写、乐观锁 `eq(updated_at)` 防覆盖、`enterCloudConflict` 冲突处理、Realtime 订阅、online/offline 回退、1 分钟轮询 | 无独立测试账号、无第二真实设备；未做双会话隔离实测。localStorage 保存成功不等同云端同步成功 |
| 真机手机测试 | 浏览器模拟视口 360/375/390/430 四档无横向溢出 | 缺真实移动设备；真机字体、触控热区、弹窗高度待补测 |
| notices 健康批次 | v12 已部署，但本轮结束前无新批次跑完 | 需 18:00 UTC 后回读 collection_runs，确认 v12 无挂起、能正常写 success/partial |
| 热点 300 条拉取上限 | 前端 `loadCloudNews` `limit=300`（按发布日期 desc） | 待审核计数仅覆盖当前加载集，300 条之外的存量条目既不显示也不隐藏；属既有分页行为，本轮未改动 |

## 六、线上一致性核验

- 线上 `index.html`（`/electrograd/index.html`，no-store + `?v=<ts>` 拉取）：SHA256 `1EB482CA8FD85BFA991A536A0411689FEC0574AEEE90373BE058876EE78DDA24`，与本地文件一致；源码含 `togglePendingNews` / `newsPendingCount` 标记。
- 函数版本（GET `/v1/projects/lwnbkndxgduitkxnscqx/functions` 回读）：
  - collect-school-notices **v12** ACTIVE
  - collect-news **v6** ACTIVE
  - collect-admission v8 ACTIVE（本轮未改动）

### 窄屏模拟验收（浏览器视口，非真机）

四档视口（360 / 375 / 390 / 430，纵向滚动条占宽后 cw 略小）逐项检测：

| 检查项 | 结果 |
| --- | --- |
| 四档横向溢出（document scrollWidth - clientWidth） | 均为 0，无内部宽元素 |
| 院校详情弹窗（基本信息、官网/研究生院链接、招生信息分组） | 无溢出，信息完整、可滚动 |
| 任务 / 课程 / 资料 / 专注 / 日历 / 统计 / 专业目录 / 备份 视图 | 无横向溢出 |
| 信息编辑表单（标题/类别/日期/日历选择器/来源/链接/状态） | 窄屏全宽铺开，日历选择器正常 |
| 备份 / 登录注册面板（登录/注册/导出 JSON/选择文件/恢复） | 按钮与输入框完整可读 |

说明：以上为浏览器模拟视口结果；**真实手机真机布局本轮未测**。

## 七、本轮改动文件清单

- `index.html`：热点待审核默认隐藏、`pendingNews`/`togglePendingNews`、工具栏开关按钮与计数（共 3 处小改，其余功能与 localStorage 结构未动）。
- `collect/supabase/functions/collect-school-notices/index.ts`：新增 `withTimeout`，body 读取（rpcFetch/restGet/直连 text）包独立超时。
- `collect/supabase/functions/collect-news/index.ts`：新增 `DROP/KEEP` 正则与 `classifyNewsRelevance`，两个解析器接入 drop 跳过 / review 置待审核。

## 八、遗留待办（下一轮续做时核对，不得编造已完成）

1. 18:00 UTC（北京 02:00）后回读 collection_runs，确认 notices v12 无挂起、正常写 success/partial，记录批次 run_id、item_count、error。
2. 后端采集通道补齐院校 website / grad_site / notice_url 缺口（56 / 20 / 33），回填前核验页面归属并留痕核验时间。
3. 2028 级官方目录公布后再扩充 majors/directions；目录覆盖前不补无目录校的专业。
4. 独立测试账号下完成双设备同步、冲突并发、断网恢复实测。
5. 真机移动端回归（触控热区、弹窗高度、表格可读性）。
6. 评估前端热点 300 条拉取上限是否需要放宽（当前不影响已加载集内的待审核过滤）。
