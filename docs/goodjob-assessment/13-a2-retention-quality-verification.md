# 13 A2 保留模块质量验证报告（批次 1 · 只读验证）

> 验证性质：治理批次 1 B 类**只读静态核验**。未修改、未删除任何现有文件；仅新增本报告。
> 代码基线：GoodJob 3.6.1，commit `8bc1ab0`，tag `pre-governance-batch0`。
> 依据：`11-module-retention-execution-list.md` 第 2 节 A2 表格；`12-module-governance-execution-checklist.md` 第 0.2 节保留清单速查。
> 验证日期：2026-12-13。未运行 npm install / build / test（构建验证由并行 Agent 负责）。

**总体硬约束确认：A2 四组全部属于明确保留模块，本报告任何"不合格"结论仅形成修复/替换建议，不存在任何删除建议。**

---

## 第 1 组：物流 / 包装 / 集装箱 / 订单

### 1.1 文件完整性核验表

| 文件 | 存在 | 行数 | 说明 |
| --- | --- | --- | --- |
| `backend/src/routes/packaging-plans.ts` | ✅ | 105 | 已在 `server.ts:33` 导入并注册（`registerPackagingPlanRoutes(app)`，server.ts:66） |
| `backend/src/packaging-plan-repository.ts` | ✅ | 387 | 含 `ensurePackagingPlanSchema`，由 `mysql-store.ts:65` 装配 |
| `backend/src/customs-export.ts` | ✅ | 585 | `server-core.ts:223` 侧加载 |
| `backend/src/shipment-ocr.ts` | ✅ | 166 | `server-core.ts:245` 侧加载 |
| `backend/src/tracking-provider.ts` | ✅ | 260 | `server-core.ts:34` 侧加载 |
| `frontend/src/modules/packaging-plans.ts` | ✅ | 552 | 入口 `data-view="packaging-plans"`（index.html:26422） |
| `frontend/src/modules/shipments.ts` | ✅ | 607 | 入口 `data-view="shipments"`（index.html:26433）；后端 `/api/shipments` 于 `server-core.ts:616` |
| `frontend/src/modules/container-load.ts` | ✅ | 987 | 装箱计算前端模块 |
| （补充）`backend/src/routes/orders.ts` | ✅ | — | 订单路由已注册（`registerOrdersRoutes`，server.ts:37/69） |

### 1.2 入度（引用）核验

| 引用方 | 引用内容 | 位置 |
| --- | --- | --- |
| `routes/deals.ts` | `generateCustomsDocumentFromDeal`、`getPackagingPlanRepository`；注册 `PATCH /api/deals/:id/packaging-plan` | deals.ts:13、:18、:310 |
| `routes/trade-documents.ts` | `customsDocumentExportIssues`、`exportCustomsDocumentToExcel` | trade-documents.ts:21 |
| `routes/tools.ts` | `buildTrackingUpdate`、`getTrackingProvider`、`isSyncable`、`recognizeTrackingCode` | tools.ts:16、:23 |
| `mysql-store.ts` | 包装方案仓储装配与建表 | mysql-store.ts:65 |
| `agent-api-contracts.ts` | 包装方案 4 个 Agent 接口契约 | agent-api-contracts.ts:263–265、:302 |
| `server-core.ts` | `/api/shipments`、`/api/customs-documents` 权限门与 IAM 动作映射 | server-core.ts:428–450、:616、:638 |

### 1.3 "真实履约承诺"性质核验（A2 审阅修订 1 边界）

逐文件静态审查结论：**未发现真实下单、真实订舱、对外发送承诺等履约行为**。

- `tracking-provider.ts`：仅**只读查询**轨迹（17TRACK API），测试环境走 `MockCarrierGateway` 兜底；无写入、无预订。
- `customs-export.ts`：本地生成报关单据文件（单据草稿/导出），无外部提交。
- `routes/packaging-plans.ts` / `packaging-plan-repository.ts`：包装方案 CRUD，纯业务资料管理。
- `shipment-ocr.ts`：走 `ai-http-security.js` 的 AI 模型 HTTP 客户端做识别，属内部分析能力。
- `container-load.ts`：装箱计算工具。

**边界确认：物流能力 = 业务管理 / 草稿 / 分析工具，平台不承担货代、海外仓、物流配送或实际履约责任。符合 11 清单 A2 审阅修订 1。**

### 1.4 依赖的外部物流服务清单

| 服务 | 配置 | 性质 | 缺失时行为 |
| --- | --- | --- | --- |
| 17TRACK（轨迹查询） | `TRACKING_17TRACK_TOKEN`（tracking-provider.ts:124） | 只读 REST 查询 `https://api.17track.net/track/v2.1/` | 未配置时抛错/回退 Mock（测试环境确定性 Mock） |
| AI 模型 Provider（OCR） | 经 `ai-http-security.js` 统一治理 | 内部运行时 | 沿用既有模型配置 |

### 1.5 质量结论

**完整可用**。文件齐全、路由注册完整、入度健康（deals/trade-documents/tools/mysql-store/agent 契约均有真实引用）、无履约承诺代码。
风险项：① `TRACKING_17TRACK_TOKEN` 属暂缓启用配置，部署时不得误配置生产 Token 产生对外调用；② 物流相关表按 11 清单第 5 节为"保留（暂缓启用）"，导航启用与否属批次 0 决策。
**不得删除确认：本组全部文件、路由、表均不得删除（11 清单 C3）。**

---

## 第 2 组：Globe / 地球可视化

### 2.1 文件完整性核验表

| 文件 | 存在 | 行数 | 入口 |
| --- | --- | --- | --- |
| `frontend/src/planet.ts` | ✅ | 367 | `prototype-api.ts:4023` 动态 import（单证星球，index.html:32325–32333 `planet-view`） |
| `frontend/src/customer-map.ts` | ✅ | 416 | `modules/customers.ts:7` 类型导入 + `:531` 动态 import |
| `frontend/src/prospect-radar.ts` | ✅ | 601 | `modules/prospecting.ts:8` 类型导入 + `:3757` 动态 import |
| 入口 `data-view="global-map"` | ✅ | — | index.html:26434（"全球航线"导航按钮） |

### 2.2 three / geojson / topojson 依赖链现状

| 依赖 | 引用位置 | 基线 package.json | 当前工作区 package.json |
| --- | --- | --- | --- |
| `three`（运行时） | planet.ts:4、customer-map.ts:9(type)、prospect-radar.ts:9(type) | **缺失** | ✅ 已补（`^0.185.1`） |
| `globe.gl`（运行时） | customer-map.ts:2、prospect-radar.ts:2 | ✅ | ✅ |
| `d3-geo`（运行时） | customer-map.ts:1、prospect-radar.ts:1 | ✅ | ✅ |
| `topojson-client`（运行时） | customer-map.ts:6、prospect-radar.ts:6 | ✅ | ✅ |
| `world-atlas`（数据） | customer-map.ts:10、prospect-radar.ts:10（countries-110m.json） | ✅ | ✅ |
| `@types/three` | devDeps | ✅ | ✅ |
| `@types/d3-geo` | devDeps | ✅ | ✅ |
| `@types/geojson` | customer-map.ts:7、prospect-radar.ts:7 | **缺失** | ✅ 已补（`^7946.0.16`） |
| `@types/topojson-client` | devDeps | ✅ | ✅ |
| `@types/topojson-specification` | customer-map.ts:8、prospect-radar.ts:8 | **缺失** | ✅ 已补（`^1.0.5`） |

**关键说明**：基线 commit `8bc1ab0` 的 `frontend/package.json` 确实缺失 `three`、`@types/geojson`、`@types/topojson-specification`（与 11 清单记载一致）；经 `git diff frontend/package.json` 核验，并行构建 Agent 已在工作区补齐这三项（**未提交的修改**），本报告按"基线缺失、修复已在途"记录，最终以构建验证 Agent 结论为准。

### 2.3 数据来源与展示指标

- **数据来源**：`world-atlas/countries-110m.json` 为随包分发的本地静态 JSON（npm 依赖），**无外部地图服务请求**，可离线运行，无合规/可用性风险。
- **展示指标**：planet.ts = 客户(恒星)×单据(轨道卫星)的单证关系可视化；customer-map.ts = 客户地理分布、区域营收汇总（modules/customers.ts 渲染区域/市场/金额）；prospect-radar.ts = 全球潜在候选、来源证据与关系的雷达视图。均为"对外展示 + 业务分析"双用途，符合 A2 审阅修订 2。

### 2.4 质量结论与建议

**基线为"构建依赖缺口"，当前修复已在途。**
- 建议方案 1（首选）：保留现有 three/globe.gl 实现，待并行构建验证确认 `tsc -b && vite build` 通过后，将 `frontend/package.json` 修改纳入批次 1 提交。
- 建议方案 2（备选）：若构建仍有问题，可替换底层实现为 echarts geo 轻量地图（echarts 已在依赖中）——**底层实现可换，产品能力（全球展示/客户分布/商机雷达）不得删除**。
- 质量注记：planet.ts 首行 `// @ts-nocheck`（因历史缺 @types/three），依赖补齐后可评估移除该注释恢复类型检查（非必做）。
**不得删除确认：planet.ts、customer-map.ts、prospect-radar.ts、`data-view="global-map"` 入口及其依赖声明均不得删除（11 清单 A2 / C3）。**

---

## 第 3 组：企业知识库 / Agent Knowledge / 知识治理

### 3.1 文件完整性核验表

| 文件/目录 | 存在 | 规模 | 说明 |
| --- | --- | --- | --- |
| `backend/src/routes/kb.ts` | ✅ | 515 | `registerKbRoutes` 已注册（server.ts:29、:62） |
| `backend/src/kb-training/` | ✅ | 9 个文件 | 含 service/repository/prompt/source-extract/knowledge-base-service/pdf-ocr 等 |
| `backend/src/knowledge-governance.ts` | ✅ | 350 | 知识治理仓储 |
| `backend/src/resource-hub.ts` | ✅ | 1179 | 资源中枢（采集/打分/向量候选） |
| `backend/src/agent-knowledge.ts` | ✅ | 488 | Agent 知识文档 |
| `backend/src/agent-skills.ts` | ✅ | — | Agent 技能 |
| 前端 | ✅ | — | `modules/kb-training.ts`、`modules/knowledge.ts`；入口 `data-view="knowledge"`（index.html:26443）、`data-view="kb-training"`（:26444） |
| 数据表 | ✅ | — | `knowledge_assets`（mysql-store.ts:3071 起，含 team_id/source_type/share_code 等列） |

### 3.2 被 server-core.ts、routes/agent.ts 的引用核验

| 引用方 | 引用 | 位置 |
| --- | --- | --- |
| `server-core.ts` | `agent-knowledge`(:62)、`resource-hub`(:63–64)、`knowledge-governance`(:65)、`kb-training` 5 个子模块(:144–148) | 全部保留组文件 |
| `routes/agent.ts` | `agent-knowledge`(:16)、`resource-hub`(:17)、`knowledge-governance`(:18) | Agent 检索引用链 |

### 3.3 与考试路由（routes/knowledge-exams.ts）的耦合点

| 耦合点 | 方向 | 具体内容 |
| --- | --- | --- |
| `resource-hub.ts` | 考试 → 知识（**单向**） | knowledge-exams.ts:12 导入 `emptyEventCounts`、`getResourceHubRepository`、`knowledgeAssetTeamId` |
| `knowledge-governance.ts` | 考试 → 知识（**单向**） | knowledge-exams.ts:13 导入 `getKnowledgeGovernanceRepository`、`normalizeVocabularyValue` |
| 前端 `modules/kb-training.ts` | 考试 → 知识训练（**单向**） | modules/exams.ts:18 导入 `correctIndexesForQuestion`、`difficultyTone`、`examStatusText/Tone`、`formatExamDate`、`questionTypeText` |
| 数据表 | 无共享 | 考试用 `exam_*` 独立表；知识用 `knowledge_assets`/`skill_resources` 等 |
| 路由 | 无共享 | kb.ts 与 knowledge-exams.ts 路由独立注册 |

**"与考试解耦"可行性评估：可行且工作量小（低，约 0.5–1 人日）。** 所有依赖均为"考试侧单方引用知识侧工具函数/仓储"，知识侧**不依赖**考试侧任何代码。批次 3 处置考试时：删 `knowledge-exams.ts` 路由注册与 `modules/exams.ts`，对 `resource-hub.ts`/`knowledge-governance.ts`/`modules/kb-training.ts` **零改动**；仅 `modules/kb-training.ts` 中被 exams.ts 引用的少数 UI 辅助函数可留存（或后续抽到公共工具文件，属可选清理，不强制）。

### 3.4 质量结论

**完整可用**。文件齐全、双入口注册、核心引用链（server-core、agent）健康、`knowledge_assets` 表就绪。
风险项：① `modules/kb-training.ts` 与 `modules/exams.ts` 的前端辅助函数共置一文件，删考试时注意不要误删 kb-training 模块本身（只需删 exams.ts 及其 import）；② resource-hub 体量大（1179 行），阶段 3 打通导入/权限/版本管理时建议先补测试。
**不得删除确认：kb.ts、kb-training/、knowledge-governance.ts、resource-hub.ts、agent-knowledge.ts、agent-skills.ts、前端 knowledge/kb-training 视图及 `knowledge_assets` 等表均不得删除；"不得因考试删除而连带删除知识能力"（11 清单 A2）。**

---

## 第 4 组：训练能力（知识/Agent 训练 vs 销售蒸馏/考试 边界核验）

### 4.1 两组文件清单边界

| 组别 | 判定 | 文件 |
| --- | --- | --- |
| **保留组**（知识/Agent 训练） | A2 保留并扩展 | `backend/src/kb-training/`（9 文件）、`backend/src/agent-skills.ts`、`backend/src/agent-knowledge.ts`、`frontend/src/modules/kb-training.ts`、`modules/knowledge.ts` |
| **待处置组**（销售蒸馏/考试，批次 3 C2 专项评估） | 不默认删除，先评估 | `backend/src/sales-distillation.ts`(222)、`backend/src/sales-training.ts`(318)、`backend/src/customer-maintenance.ts`(390)、`frontend/src/modules/sales-training.ts`、`modules/sales-skill-center.ts`、`data-view="sales-distillation"`(index.html:26442)、`data-view="sales-skill-center"`(:26430)、`data-view="exam"`(:26445) |

### 4.2 两组实际代码耦合核验（import 关系）

**正向（保留组 → 待处置组）：保留组对销售模块无任何 import 依赖。** 已核验 `kb-training/*`、`agent-knowledge.ts`、`agent-skills.ts`、`knowledge-governance.ts`、`resource-hub.ts`、`routes/kb.ts` 中均无 `sales-distillation`/`sales-training`/`customer-maintenance` 的 import 语句。**结论：删除销售类不会造成保留组的编译级依赖断裂（但见 4.3 反向数据耦合）。**

**待处置组的引用入度**（供批次 3 评估参考）：`ai-agent.ts:27`、`routes/agent.ts:22–26`、`server-core.ts`、`agent-api-contracts.ts:612–626`、`agent-goal.ts`、`agent-intent-corpus.ts`、`customer-maintenance-test.ts`、`sales-distillation-test.ts`、`sales-playbook-grade-test.ts`。`customer-maintenance.ts:6` 还反向依赖 `sales-distillation.ts`（`recordSalesPlaybookUsage`）——销售三件套内部互耦。

### 4.3 重点标出的反向耦合（保留组 ↔ 待处置组，非 import 但为运行时依赖）

| 位置 | 性质 | 详情 |
| --- | --- | --- |
| **`agent-knowledge.ts:183`（`distillationDocuments`）** | **运行时数据依赖，重点反向耦合** | 保留组的 Agent 知识文档生成会读取 `store.salesDistillations`（仅 status=published 的蒸馏记录）并转成知识文档。代码上无 import（经由 CrmStore 数据字段），但若批次 3 删除 `sales-distillation.ts` 及其表，该函数会因类型/数据源缺失而编译失败。 |
| `agent-knowledge.ts:356` | 字符串别名映射 | `"sales-training": "sales-distillation"`（域→视图映射表，纯字符串） |
| `agent-skills.ts:114` | 字符串别名映射 | `"sales-training": ["sales-distillation", "sales-training"]`（技能域别名，纯字符串） |

**处置建议（给批次 3，非本批动作）**：处置销售蒸馏前，先在 `agent-knowledge.ts` 对 `distillationDocuments` 做**能力开关/空实现兜底**（例如由治理配置决定是否摄取蒸馏知识，删除时该函数返回空数组并移除 `store.salesDistillations` 读取），三处字符串映射同步移除。工作量小（约 0.5 人日）。**该耦合是"销售蒸馏 → Agent 知识摄入"的解耦任务，绝不是删除 agent-knowledge.ts 的理由。**

### 4.4 质量结论

**边界清晰、基本可分割。** 保留组不 import 待处置组（编译级无依赖）；仅存在 1 处运行时数据耦合（agent-knowledge.ts:183）+ 2 处字符串别名，均可低成本解耦。名称相近易误删的风险点已在本报告 4.1 明确列出。
**不得删除确认：`kb-training/`、`agent-skills.ts`、`agent-knowledge.ts` 按 A2 保留；销售类三件套及前端视图按 C2 走批次 3 专项评估，本报告不做任何删除建议。**

---

## 四组总结表

| 组 | 完整性 | 路由/入口 | 入度 | 主要风险 | 质量结论 | 不得删除 |
| --- | --- | --- | --- | --- | --- | --- |
| 物流/包装/集装箱/订单 | 9 文件全部存在 | packaging-plans（server.ts:66）、shipments/customs（server-core:616/638）、orders（server.ts:69） | deals、trade-documents、tools、mysql-store、agent 契约 | 17TRACK Token 配置；暂缓期防误启用 | **完整可用**；无履约承诺代码 | ✅ 全部 |
| Globe/地球可视化 | 3 文件全部存在 + global-map 入口 | prototype-api 动态加载 + 导航按钮 | customers.ts、prospecting.ts、prototype-api.ts | 基线缺 3 个依赖声明（修复已在途，未提交）；planet.ts 有 @ts-nocheck | **构建依赖缺口（修复中）**；数据源本地化无外部风险 | ✅ 全部（底层可换、能力不删） |
| 知识库/Agent Knowledge/知识治理 | kb.ts + kb-training(9) + governance + hub + agent-knowledge 全存在 | server.ts:62 注册；前端 knowledge/kb-training 双入口 | server-core(7 处)、routes/agent.ts(3 处) | 与考试耦合全部为单向"考试→知识"，解耦成本约 0.5–1 人日 | **完整可用** | ✅ 全部（含考试解耦后连带保全要求） |
| 训练能力（边界核验） | 两组清单已明确区分 | 保留组入口 kb-training/knowledge；销售组入口 sales-distillation/sales-skill-center/exam | 保留组无 sales import；销售组入度 ai-agent/agent/server-core 等 | **1 处重点反向耦合**：agent-knowledge.ts:183 读 salesDistillations（批次 3 解耦点） | **边界清晰、低成本可分割** | ✅ 保留组全部；销售组走批次 3 评估 |

---

*报告生成：A2 模块质量验证 Agent（只读验证，未改动任何源码；仓库中唯一工作区改动为并行构建 Agent 的 `frontend/package.json` 依赖补齐）。*
