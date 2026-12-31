# ElectroGrad round10 院校库专项整改 · 续轮交付报告

> 口径：只记录本轮实际入库与浏览器实测到的结果；计划项、代码推断项、未执行项分别标注，不把模拟/静态审查当作实测。本轮以 round9 报告为基线，未重启项目。

## 一、基线与版本

| 项 | 值 |
| --- | --- |
| 起手基线 | `1bc5b73`（round9 报告提交） |
| 本轮提交 | `13a5c31`（dirs 去重 + 唯一索引 do nothing）、`a693375`（70 校 code 回写） |
| 远端 main | `a693375`（已推送，socks5h://127.0.0.1:7897） |
| 线上地址 | https://gsitong086-ops.github.io/electrograd/ |
| index.html（本地 / deploy / 线上） | 531571 字节，SHA256 `C9D0FC566DBF77E3502050E80E77478502EBD820B7F783D6D2D517296CC67E1E`，三端一致；本轮前端未改 |

## 二、云端数据回读（Management 写通道经 Dashboard 会话，已回读校验，非凭写入提示判定）

| 表 | round9 基线 | 本轮回读 | 变动 |
| --- | --- | --- | --- |
| admission_schools | 70 | 70 | 未变 |
| admission_colleges | 57 | 76 | +19（江苏师大） |
| admission_majors | 281 | 400 | +119（江苏师大） |
| admission_directions | 686 | 930 | +244（江苏师大去重后） |
| admission_infos / notices / hot_news | 224 / 569 / 510 | 未变 | 未动 |

### 江苏师范大学目录入库校验（school_id `2a29e0e52`，code 10320，data_year=2027）

- 学院 19 / 专业 119 / 方向 244，与载荷一致。
- 方向外键悬空（directions.major_id → majors.id）：**0**。
- 重复唯一键（major_id,name,data_year）：**0**。
- 专业外键悬空（majors.college_id → colleges.id）：**0**。
- 全部 `data_year=2027`，无 2028 冒充。
- 方向去重：同专业同名方向重复 14 组（258→244），`ON CONFLICT (major_id,name,data_year) DO NOTHING`。
- 现为第 3 所结构化目录校（北师大、安徽师大、江苏师大）。

### 院校代码 code 回写校验

- 云端 `admission_schools.code` 回写前 70 条全空；回写后 **70/70 非空，0 条空值**。
- 抽样：厦门大学 10384、清华大学 10003、江苏师范大学 10320、北京师范大学 10027，均与教育部标准代码一致。
- 写入策略：按 `id + name` 双保险匹配，仅回填空值，不覆盖已有值。

## 三、浏览器真实回归（内置浏览器 bib，视口桌面）

### 已实测通过

| 项 | 观测结果 |
| --- | --- |
| 列表展示 | 前端合并本地工作区/种子 + 云端 70 校，列表 593 所；首屏 10 卡，分页真实 slice 切换 |
| 地区筛选 | 江苏 → 5 所；黑龙江 → 4 所（第 1/1 页） |
| 层次筛选 | 985 → 18 所 |
| 专业方向筛选 | “哲学” → 3 所（北师大、安师大、江苏师大），目录联动；江苏师大 dirs 入库后已进入专业筛选结果 |
| 届别筛选 | 27 级 → 5 所 |
| 多条件组合 | 江苏 + 985 → 1 所（东南大学），AND 生效 |
| 筛选回页 | 筛选/重置后回到第 1 页 |
| 校名搜索 | “清华” → 清华大学；“zzz 不存在” → 空态“暂无” |
| 院校代码搜索 | 刷新重拉后 10384 → 厦门大学 1 所；详情“院校代码”显示 10384 |
| 详情弹窗 | 标题按届别区分；基本信息/官网/研究生院/公告栏分组；资讯按校关联；往届口径明示“2028 目录尚未公布” |
| 专业目录层级 | 北师大详情：学院（代码+专业数）→ 专业代码/名称/学位/届别 → 研究方向，180 专业完整渲染 |

### 本轮未实测（需独立账号 / 真机 / 外链，不判通过）

- 登录 / 双设备同步 / Realtime / 冲突保护 / 断网恢复：未测（需独立隔离测试账号，未用正式账号做破坏性测试）。
- 手机真机窄屏布局：未测。
- 官方入口外链实际跳转、专业目录“相关院校 →”跳转：未逐一点击验证。
- 刷新后本地学习数据保留：未复测。

## 四、官方入口缺口（云端只读回读，70 校）

| 字段 | 已填 | 待核实/空值 |
| --- | --- | --- |
| website 学校官网 | 14 | 56 |
| grad_site 研究生院 / 招生网 | 50 | 20 |
| notice_url 招生公告栏目 | 37 | 33 |

逐校名单与现有 URL 见 `collect/round9/gap_after_round10.json`（missingWebsite / missingGrad / missingNotice，rows 逐校标注）。

**本轮未回填入口**：三个字段需逐校访问官方站核验域名与栏目归属，禁止凭域名缩写推断；不得把学校主页冒充研究生院，不得把研究生院首页冒充公告栏目。现有链接未覆盖、未改动。

## 五、自动采集批次观测（真实 collection_runs，不以函数 ACTIVE 判定成功）

| source | status | started_at (UTC) | finished_at | item_count | error |
| --- | --- | --- | --- | --- | --- |
| school-notices | running | 2026-12-31 06:00:03 | null | 0 | 空 |
| school-notices | running | 2026-12-31 00:00:02 | null | 0 | 空 |
| yz.chsi.com.cn | success | 2026-12-30 22:00:02 | 22:00:52 | 0 | 无 |
| school-notices | partial | 2026-12-30 18:00:04 | 18:02:05 | 282 | 旧版 110000ms 墙钟预算未处理全部来源 |

- 函数版本：`collect-admission` v7 ACTIVE；`collect-school-notices` v8 ACTIVE。
- **异常：v8 部署后 00:00、06:00 两批被 cron 唤起（cron.job_run_details 触发器 succeeded，毫秒级），但 collection_runs 记录长时间卡在 `running`，无 finished_at、无终态、无错误信息**（截至本轮观测已 10.5h / 4.5h）。
- 代码侧诊断（未改动）：`restGet/restPatch/restInsert/restInsertRun/restPatchRun/rpcFetch` 这些内部 REST 请求均**未挂 AbortController 超时**；仅外部直连站点有 4s abort。若某次内部 REST 请求挂起不返回，fetch 会无限等待，函数挂起、`finishRun` 不执行，与线上卡死现象吻合。
- Cron 频率未改：admission `0 22 * * *`；news `*/5 * * * *`；notices `0 */6 * * *`。

### 待决策（需授权后再做，本轮未擅自重部署）

1. 给内部 REST / RPC fetch 补超时兜底（AbortController + 超时），并在 `finally` 保证批次收尾；重部署需 Management / 后台部署权限与明确授权。
2. 下一批次（UTC 12:00 / 北京 20:00）后回读 collection_runs，确认是否仍卡在 running；若持续卡死，按上条修复。

## 六、其余目录与数据口径

- 2028 级目录：majors 中 `data_year=2028` 仍为 0；未公布学校前端保持“待公布 / 官方暂未公布”，不用 2027 或本科目录冒充。
- 除 3 所目录校外，其余 67 校结构化目录待官方公开静态页 / PDF / XLSX 附件后增量导入；无公开官方源不填虚假数据。
- 本轮未清库、未重置 workspace、未删既有院校/资讯/通知/热点、未覆盖既有入口、未改 Cron、未伪造官方数据、未读取或落盘任何密钥 token。

## 七、本轮产物清单（deploy 仓库 `collect/round9/`）

- `directions.sql`（21630 字节，244 条，do nothing）、`gen-jsnu-payload.mjs`、`gen-jsnu-sql.mjs`、`jsnu_payload.json`（13a5c31）
- `update_code.sql`（70 条 UPDATE）、`gen-code-sql.mjs`、`cloud_schools_round10.json`（a693375）
- `gen-gap-round10.mjs`、`gap_after_round10.json`（本轮最新缺口快照）

## 八、结论

**基础版本：部分达到，本轮较 round9 推进如下。**

- 已落地并回读验证：江苏师大目录入库（76/400/930，外键与唯一性干净）；70 校院校代码回填；院校库列表、分页、四类筛选、组合筛选、校名/代码搜索、详情层级与届别口径在浏览器实测通过。
- 仍未达标：56/20/33 个官方入口待逐站核验回填；仅 3 校有结构化目录；v8 采集批次存在 running 卡死异常，待授权后补超时兜底并重部署；登录/同步/冲突/断网/真机窄屏尚未验收。
