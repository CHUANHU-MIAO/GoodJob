# 19 批次 3 专项评估报告（在线考试 / 提成对账 / 销售训练蒸馏 / Odoo deprecated）

> **报告性质**：治理批次 3 第一步"评估"，只读静态核验。未修改、未删除任何现有文件；仅新增本报告。未运行构建/npm/测试，未执行 git commit。
> **核查代码基线**：GoodJob，commit `efbbcde16413c1b41caf2a0b504a576a5cff9a71`（已 `git rev-parse HEAD` 复核，与任务书一致；批次 2 执行后基线）。
> **核查日期**：2026-12-13。
> **依据**：`12-module-governance-execution-checklist.md` 第 5 节（执行卡 3.1–3.4）、`11-module-retention-execution-list.md`（C2 专项评估 + A2/C3 保留铁律）、`docs/goodjob-assessment/13-a2-retention-quality-verification.md`、`docs/repo-index/01-repo-structure.md`、`docs/repo-index/02-code-relations.md`。
> **纪律声明**：本报告只形成"处置建议"，供项目负责人逐项批准；不含人日估算（按治理纪律，工作量仅以 小/中/大 分级）。任何建议均不得被理解为已执行的删除动作。

---

## 0. 批次 0 后当前启用状态（各项通用前提）

- **在线考试**：导航已注释隐藏（`frontend/index.html:26452-26454`，注释标"批次0: 导航降级"）；但视图代码、`modules/exams.ts`、后端路由 `routes/knowledge-exams.ts`（34 端点）仍完整注册，API 可直达。
- **提成对账**：导航已注释隐藏（`frontend/index.html:26436-26438`）；`modules/commission.ts`、`routes/commission.ts`（18 端点）仍完整注册，且被保留模块（dashboard/deals）代码级调用。
- **销售训练/蒸馏**：**导航仍处于启用状态**——`data-view="sales-skill-center"`（index.html:26435）与 `data-view="sales-distillation"`（index.html:26449）两个按钮均未注释，用户当前可见可达。
- **Odoo 连接器**：目录内 `status: "deprecated"`、`stage: "planned"`、`approvedHosts: []`（connector-catalog.ts:183-189），不会出现在可用连接器清单中；无专属路由/表/前端。

---

## 1. 项目 3.1 在线考试

### a) 功能现状

**文件清单（含行数）**：

| 文件 | 行数 | 说明 |
| --- | --- | --- |
| `backend/src/routes/knowledge-exams.ts` | 1394 | 34 个端点：含 **29 个考试端点**（`/api/exams`、`/api/exam-questions`、`/api/exam-attempts`）与 **11 个知识资产/词汇表端点**（`/api/knowledge/assets`、`/api/knowledge/vocabulary` 等，逐条 grep 见 §1c） |
| `backend/src/exam-system-test.ts` | — | 考试系统集成测试（`app.listen(0)` 直连 server.ts 全量路由） |
| `frontend/src/modules/exams.ts` | 1002 | 考试与题库前端模块；同时导出被保留模块复用的通用工具（`formatFileSize`、`rowValue` 等） |

**路由端点数**：34（`grep -cE 'app\.(get|post|put|patch|delete)\('` = 34），在 `server.ts:30` 导入并注册（`registerKnowledgeExamsRoutes`）。`server-core.ts:590` 有共享权限闸：`app.use(["/api/knowledge", "/api/exams", "/api/exam-questions", "/api/exam-attempts"], requireAuth, ...)`。

**前端入口**：`data-view="exam"`（index.html:26453，批次 0 已注释隐藏）；仪表盘面板 `modules/dashboard.ts:24` `import { renderExams } from "./exams"`，:77 实时 fetch `/api/exams`。

**后端入度（非处置对象引用它，grep 路径:行号）**：

| 引用方 | 位置 | 内容 |
| --- | --- | --- |
| `backend/src/server.ts` | :30 | 路由注册（处置点本身） |
| `backend/src/server-core.ts` | :240、:590、:907、:917、:1333、:1346、:1354、:1358 | `Exam` 类型、`/api/exams*` 权限闸、`canAccessExam`/`canUseExamQuestion`/`examQuestionsFor`/`bankQuestions`/`isSubmittedExamAttempt`/`examReport` |
| `backend/src/routes/reports.ts` | :16、:19、:104、:153、:177-178、:199、:287、:344-345 | **保留模块（A1 报表）**调用 `canManageTraining`、`examReport`，经营汇总含 `examPassRate`/`unfinishedExams` 字段 |
| `backend/src/types.ts` | :980、:1106-1180 | `Todo.type` 联合含 `"exam"`；`Exam`/`ExamQuestion`/`ExamQuestionLink`/`ExamAssignment`/`ExamSnapshot`/`ExamAttempt` 类型 |
| `backend/src/store.ts` | :20-25、:170、:231-236、:468-469 | `CrmStore` 接口含 6 个 exam 集合 |
| `backend/src/data.ts` | :2、:158、:236-255 | 种子数据（exams、examQuestions、examQuestionLinks、todo "exam"） |
| `backend/src/mysql-store.ts` | :132、:137、:1778-1783、:2070-2075、:2134、:3146-3211+ | exam 集合加载/回填/DDL |
| `backend/src/agent-api-contracts.ts` | :145、:736-749 | 题库/考试 Agent 操作契约（12 条 define） |
| `backend/src/ai-agent.ts` | :398、:546、:869、:2370 | ui.navigate 视图短语"在线考试"、`/(考试|题目|题库)/u → "exams"` 视图映射、todo type 校验含 "exam" |
| `backend/src/security-test.ts` | :311-325 | 考试答案脱敏/防伪造得分安全测试 |
| 前端保留模块 | `frontend/src/modules/dashboard.ts:14,24,62,77,114`、`suppliers.ts:12`（`formatFileSize`）、`trade-documents.ts:24`（`rowValue`）、`database-maintenance.ts:16`、`prototype-api.ts:46`、`auth.ts:270,312`、`navigation.ts:291-292`、`shared.ts:114-116,238`、`models.ts:1410-1457`、`plan-tasks.ts:64`（todo 类型选项"在线考试"）、`tools.ts:399,536,635`（`aiUseExam` AI 配置开关） | 多为引用 exams.ts 的导出/状态字段 |

### b) 数据表依赖（schema.mysql.sql / mysql-store.ts DDL）

- `exams`（schema.mysql.sql:463）
- `exam_questions`（:485；mysql-store.ts:3146）
- `exam_question_links`（:503；mysql-store.ts:3168）
- `exam_attempts`（:512；mysql-store.ts:3176）
- `exam_assignments`（:532；mysql-store.ts:3197）
- `exam_snapshots`（:549）

与保留组无共享表（知识资产用 `knowledge_assets`/`knowledge_vocabulary`/`skill_resources`，独立）。

### c) 耦合与解耦点（重点：引用方向）

**方向核验（引用 13 号报告 §3.3 结论并扩展）**：`knowledge-exams.ts:12-13` 对 `resource-hub.ts`（`emptyEventCounts`/`getResourceHubRepository`/`knowledgeAssetTeamId`）与 `knowledge-governance.ts`（`getKnowledgeGovernanceRepository`/`normalizeVocabularyValue`）的引用是**"考试 → 知识"单向**；知识侧不反向 import 考试侧（grep `resource-hub|knowledge-governance` 引用方共 7 个文件，均无 exam 方向依赖）。`modules/exams.ts:18` 对 `modules/kb-training.ts`（`correctIndexesForQuestion`/`difficultyTone`/`examStatusText`/`examStatusTone`/`formatExamDate`/`questionTypeText`）同为考试 → 知识训练单向。**13 号报告"删考试对知识侧零改动"的结论成立**。

**但本评估发现两个 13 号报告未覆盖的额外解耦点，改变了处置方式**：

1. **`routes/knowledge-exams.ts` 是混合文件**：11 个 `/api/knowledge/*` 端点（资产 CRUD/发布/归档/访问记录/批量、词汇表 CRUD/合并、治理视图）与考试端点共置一文件，而 `/api/knowledge/assets` 被**保留模块**调用：`modules/knowledge.ts:163,215`（知识库视图，A2 保留）、`modules/kb-training.ts:1283`（A2 保留）、`modules/dashboard.ts:76`（A1 保留）、`modules/orders.ts:1676`（订单文件关联，A2 保留）、`backend/src/self-test.ts:66,1354,1358`。**整文件删除会连带砍掉保留的知识资产治理 API**——必须先把 `/api/knowledge/*` 端点拆出（保留在原文件或迁入新文件如 `routes/knowledge-assets.ts`），再删考试部分。
2. **exam 通用工具被保留模块复用**：`modules/exams.ts` 导出的 `formatFileSize`（suppliers.ts:12）、`rowValue`（trade-documents.ts:24）、dashboard 的考试面板（dashboard.ts:24,77）与题库工具（database-maintenance.ts:16）需先抽到公共文件（如 shared.ts）或同步移除调用点。
3. 其余解耦点：`server-core.ts` 权限闸 :590（exam 路径从数组移除，`/api/knowledge` 保留）、exam 专属 helper（:907/:917/:1333/:1346/:1354/:1358，`examReport` 需同步改 reports.ts:178,344-345 的报表字段）、`agent-api-contracts.ts:736-749` 考试契约、`ai-agent.ts:398,546,869` 考试导航映射、`types.ts:980` todo 联合类型 `"exam"`（可保留枚举值避免波及 todo 链，属可选清理）、前端 `auth.ts:270,312`、`navigation.ts:291-292`、`shared.ts` exam 状态字段、`plan-tasks.ts:64`、`tools.ts` `aiUseExam` 开关。

### d) 测试影响

- 随处置删除/失效：`backend/src/exam-system-test.ts`（整文件，专测考试）；`backend/src/security-test.ts:311-325`（考试脱敏/得分保护段，需删除该段）；`backend/src/self-test.ts` 中 useExam 标记（:482）与题库/考试 UI 断言需复核（:66 `/api/knowledge/assets` 断言**必须保留**）。
- 不受影响：`resource-hub-test.ts`、知识治理相关测试、iam 测试。
- E2E（frontend/tests/ 5 个 spec）：未覆盖 exam 页面，无影响。

### e) 处置建议

**建议：删除（考试部分），但以"拆分 + 删除"方式执行，禁止整文件删除 `routes/knowledge-exams.ts`。**

理由：考试功能与金方砖比赛工作流无耦合（11 清单 V0.4 判定"倾向删除"），批次 0 已隐藏入口、无启用需求；删除不触碰知识治理能力本身（依赖单向）。但该文件同时承载保留模块依赖的 `/api/knowledge/*` 治理端点与被复用的前端工具函数，必须先解耦。表（exam_* 6 张）按流程留到批次 5 处理。

### f) 工作量分级

**中**（需拆分混合路由文件 + 前端工具函数搬迁兜底，非纯删文件）。

---

## 2. 项目 3.2 提成对账

### a) 功能现状

**文件清单（含行数）**：

| 文件 | 行数 | 说明 |
| --- | --- | --- |
| `backend/src/routes/commission.ts` | 855 | 18 端点：提成产品/规则 CRUD、销售记录（含 `sync-from-deals` 从商机同步）、计算/确认/复核/锁定/手工调整、导出 |
| `frontend/src/modules/commission.ts` | 787 | 提成对账前端模块；导出被保留模块复用的 `reminderRunNote` |

**路由端点数**：18（grep 实测），`server.ts:27` 导入、:57 注册 `registerCommissionRoutes`。

**前端入口**：`data-view="commission"`（index.html:26437，批次 0 已注释隐藏）；但 `data-view="commission"` 的**视图区块与渲染链仍在**：dashboard（dashboard.ts:38 `renderCommission`、:62,90-92,140-151,187 仪表盘实时拉取 `/api/commission/*`）、deals（deals.ts:20 `renderCommission`、:1855-1931 提成状态/规则/预估/`refreshCommissionData`）、workspace（workspace.ts:22 `import { reminderRunNote } from "./commission"`）。

**后端入度（grep 路径:行号）**：

| 引用方 | 位置 | 内容 |
| --- | --- | --- |
| `backend/src/server.ts` | :27、:57 | 路由注册（处置点本身） |
| `backend/src/server-core.ts` | :533-534 | `/api/commission` requireAuth + IAM 闸（`commission.read`/`commission.manage`） |
| `backend/src/iam/iam-foundation.ts` | :68-69、:126、:137 | 权限码 `commission.read`（sensitive）/`commission.manage`（critical）及默认角色绑定 |
| `backend/src/routes/iam.ts` | :91 | 审批流 `businessType` zod 枚举含 `"commission"` |
| `backend/src/ai-agent.ts` | :394、:437、:547 | ui.navigate"提成对账"短语与 `/(提成)/u → "commission"` 视图映射 |
| `backend/src/agent-api-contracts.ts` | :719-731、:1255 | 提成 Agent 操作契约 9 条 + idempotency 路径映射 |
| `backend/src/types.ts` | （类型定义） | `CommissionProduct/Rule/Calculation/Item/Export`、`MonthlySalesRecord`、`SalesRecordAudit` |
| `backend/src/store.ts` | :170、集合字段 | CrmStore 接口含 5 个 commission 集合 + monthlySalesRecords + salesRecordAudits |
| `backend/src/data.ts` | :2、:342-360 | 种子数据 |
| `backend/src/mysql-store.ts` | :132、:137、:6093-6208、:1939-1945、:2089-2095 | DDL、加载、回填 |
| 测试 | `backend/src/security-test.ts`、`backend/src/iam/custom-role-authorization-test.ts`、`iam/approval-service-test.ts`、`iam/iam-authorization-engine-test.ts`、`iam/iam-capabilities-test.ts`（引用 commission 权限码/审批类型，执行时精确复核） | 需同步修剪 |

### b) 数据表依赖

`commission_products`（schema.mysql.sql:1017）、`commission_rules`（:1033）、`monthly_sales_records`（:1050）、`sales_record_audits`（:1080）、`commission_calculations`（:1093）、`commission_items`（:1113）、`commission_exports`（:1131）；对应 mysql-store.ts:6093-6208 DDL。共 7 张。`monthly_sales_records` 仅被提成域消费（grep monthlySalesRecords：data/mysql-store/commission/types/store/security-test，无其他域引用）。

### c) 耦合与解耦点（重点：dashboard/deals/workspace 前端引用）

1. **`modules/dashboard.ts`（A1 保留）**：:11-12 类型导入、:38 `import { renderCommission }`、:62/:90-92 仪表盘 Promise.all 中 3 个 `/api/commission/*` fetch、:140-151 状态写入、:187 渲染。**仪表盘加载链删除时必须整体改写该段，否则仪表盘（保留模块）会因接口 404/编译失败受损**。
2. **`modules/deals.ts`（A1 保留）**：:9 类型、:20 `renderCommission`、:1855-1921 提成辅助函数（`commissionStatusLabel`/`commissionRuleLabel`/`findCommissionProductForRecord`/`estimateCommissionForRecord`）、:1922-1931 `refreshCommissionData`。商机详情页内嵌提成预估，需逐点移除。
3. **`modules/workspace.ts`（A1 保留）**：:22 复用 `modules/commission.ts` 的 `reminderRunNote`——需把该函数迁入 shared 或内联。
4. 其他前端：`shared.ts:197-208`（11 个 commission 状态字段 + viewLabels:320）、`auth.ts:260` 能力映射、`navigation.ts:277-279` 搜索关键词、`models.ts` 类型、`platform-approvals.ts:61,224` 审批业务类型选项"提成审批"、`prototype-api.ts`（间接经模块导入）。
5. 后端：`iam-foundation.ts:68-69,126,137` 权限码与默认角色绑定（移除需同步 iam 相关测试）；`routes/iam.ts:91` 审批 `businessType` 枚举含 `"commission"`（**建议保留枚举值**——存量审批流数据可能含该类型，仅移除功能入口）；`ai-agent.ts:394,437,547` 导航映射；`agent-api-contracts.ts:719-731,1255` 契约。
6. 方向核验：`routes/commission.ts` 仅依赖 server-core（`asyncRoute`/`roundMoneyValue`）与 auth/store/types——**提成域对 deals 是单向读取**（sync-from-deals 读 `store.deals`），删提成对 deals（保留模块）零编译影响。

### d) 测试影响

- 无专属 commission 测试文件（backend/src 无 *commission-test*）。
- 需修剪引用：`security-test.ts`、`iam/custom-role-authorization-test.ts`、`iam/approval-service-test.ts`、`iam/iam-authorization-engine-test.ts`、`iam/iam-capabilities-test.ts`（涉及 commission 权限码/审批类型的断言）。
- E2E spec：未覆盖提成页面。

### e) 处置建议

**建议：删除。**

理由：11 清单 V0.4 判定"倾向删除"；与比赛核心工作流（CRM/商机/报价/日报）无正向贡献，且其数据来源依赖"从 deals 同步"这一非核心旁路；批次 0 已隐藏入口。表（7 张）留批次 5。风险低于 3.1（无混合路由文件），但前端牵连面是四项中最大的。

### f) 工作量分级

**中**（纯解耦 + 删文件，但 dashboard/deals/workspace 三个保留模块的引用改写面大，且 iam 权限码/审批枚举/测试需同步处理）。

---

## 3. 项目 3.3 销售训练 / 蒸馏 / 客户守护

### a) 功能现状

**处置组文件清单（含行数）**：

| 文件 | 行数 | 说明 |
| --- | --- | --- |
| `backend/src/sales-distillation.ts` | 222 | 业务打法蒸馏（调 AI 模型分析成员行为样本，产出 patterns/playbook/coachingActions，发布后可激活为 playbook） |
| `backend/src/sales-training.ts` | 318 | 销售训练任务（`SalesTrainingRunner`，server-core.ts:7185 轮询 `SALES_TRAINING_POLL_MS` 默认 1.2s） |
| `backend/src/customer-maintenance.ts` | 390 | 客户守护/自动维护巡检（`CustomerMaintenanceRunner`，server-core.ts:6962 轮询）；:6 反向 import sales-distillation |
| `frontend/src/modules/sales-training.ts` | 343 | 销售训练与蒸馏前端模块 |
| `frontend/src/modules/sales-skill-center.ts` | 130 | 销售技能中心（依赖 sales-training.ts 导出） |
| 前端入口 | — | `data-view="sales-distillation"`（index.html:26449，**启用中**）、`data-view="sales-skill-center"`（:26435，**启用中**）、`data-view="maintenance-center"`（客户守护视图，间接依赖 sales-training.ts 导出） |

**路由端点数**：无独立路由文件；端点全部在 `routes/agent.ts`（66 个 `/api/agent/*` 中的销售/守护子集）：`/api/agent/customer-maintenance` 组 6 条（:310-364）、`/api/agent/sales-training` 组 6 条（:375-414）、`/api/agent/sales-distillation` 组（:371、:420-427+，含 sources/publish/activate/pause）。处置方式为**从 routes/agent.ts 内摘除**而非删文件。

**后端入度（grep 路径:行号）**：

| 引用方 | 位置 | 内容 |
| --- | --- | --- |
| `backend/src/ai-agent.ts` | :27、:61-64、:192、:409、:446、:1148、:1960、:2424-2450、:3041/:3135/:3158 | import 蒸馏 5 函数；runtime 客户守护 4 通道；ui.navigate 视图"sales-distillation"；导航短语；蒸馏→视图映射；**plan 构建中调用 `activeSalesPlaybookContext`（两处，把已激活 playbook 注入 Agent 规划上下文）**；运行时蒸馏/playbook 通道；恢复逻辑读 `store.customerMaintenanceWatches` |
| `backend/src/routes/agent.ts` | :22-26、:33、:310-427+ | import 蒸馏/训练/守护 19 个函数 + `activeSalesTrainingRunner`；销售/守护端点 |
| `backend/src/server-core.ts` | :76-78、:135-136、:6962、:7185 | 副作用 import（"保持模块加载顺序"）+ `SalesTrainingRunner`/`CustomerMaintenanceRunner` 装配 |
| `backend/src/agent-goal.ts` | :30、:131 | 目标域 `"sales-training"`；正则 `/(蒸馏|业务员训练|销售训练|打法训练...)/u → "sales-training"` |
| `backend/src/agent-intent-corpus.ts` | :197 | intent 训练语料 sales-training 用例 |
| `backend/src/agent-api-contracts.ts` | :604-619、:1243、:1257 | sales-training/sales-distillation/customer-maintenance 契约 + 视图/资源映射 |
| `backend/src/agent-knowledge.ts` | **:183（distillationDocuments，读 `store.salesDistillations`）、:356（域别名 `"sales-training": "sales-distillation"`）** | **反向耦合点**（13 号报告 §4.3 已标定） |
| `backend/src/agent-skills.ts` | :114 | 技能域别名 `"sales-training": ["sales-distillation", "sales-training"]`（纯字符串） |
| `backend/src/types.ts` / `store.ts` / `data.ts` / `mysql-store.ts` | 集合字段 | `salesDistillations`、`salesTrainingRuns`、`customerMaintenanceWatches/Findings` 等 |
| 测试 | `backend/src/sales-distillation-test.ts`、`sales-playbook-grade-test.ts`、`customer-maintenance-test.ts` | 随处置失效 |

**保留组（A2，严禁触碰）与处置组的 import 关系**：

| 方向 | 结论（grep 实测） |
| --- | --- |
| 保留组 → 处置组（import 级） | **零依赖**。`kb-training/`（9 文件）、`agent-skills.ts`（仅 :114 字符串别名，非 import）、`agent-knowledge.ts`（仅 :183 运行时数据耦合 + :356 字符串别名，非 import）、`knowledge-governance.ts`、`resource-hub.ts`、`routes/kb.ts` 均无对 sales-distillation/sales-training/customer-maintenance 的 import 语句 |
| 处置组 → 保留组 | `sales-distillation.ts`/`sales-training.ts` 仅依赖 ai-model-runtime/auth/store/types；`customer-maintenance.ts:4-6` import `AgentActor`（ai-agent，保留核心，方向为处置组→核心，删除无影响） |

### b) 数据表依赖

- `sales_distillations`、`sales_training_runs`（11 清单第 5 节"暂缓（保留数据）"已列名；DDL 在 mysql-store.ts，批次 5 处理）
- `customer_maintenance_watches`、`customer_maintenance_findings`（grep CREATE TABLE sales|customer_maintenance 命中 monthly_sales_records/sales_record_audits 属 3.2；守护表以 mysql-store.ts 实际 DDL 为准，执行时以精确 grep 复核表名清单）

### c) 耦合与解耦点（重点：ai-agent.ts / routes/agent.ts / server-core.ts 入度 + agent-knowledge.ts:183 兜底）

按 13 号报告 §4.3 处置建议 + 本评估扩展：

1. **兜底先行（硬前置）**：`agent-knowledge.ts:183` `distillationDocuments()` 运行时读 `store.salesDistillations`（仅 status=published），删除 sales-distillation.ts 后该函数编译失败。处置顺序：**先**把该函数改为能力开关/空实现兜底（返回空数组、移除 store 读取），并同步移除 `agent-knowledge.ts:356` 与 `agent-skills.ts:114` 两处字符串别名——然后再删处置组。**该耦合绝不构成删 agent-knowledge.ts 的理由**（13 号报告原话）。
2. `ai-agent.ts`（保留核心）：:27 import；:1148/:1960 `activeSalesPlaybookContext` 注入 Agent 规划上下文（需移除调用，规划上下文降级为不含 playbook，属功能裁剪非架构调整）；:2424-2450 runtime 客户守护/蒸馏通道；:61-64 runtime 可选通道声明；:192/:409/:446 导航；:3041 等 3 处恢复逻辑读 `customerMaintenanceWatches`。
3. `routes/agent.ts`：:22-26/:33 import；:310-427+ 端点摘除（注意 `activeSalesTrainingRunner?.synchronize()` 调用一并移除）。
4. `server-core.ts`：:76-77/:135 副作用 import（**顺序敏感文件，删除 import 行时不得调整其余行顺序**）、:78/:136 具名导入、Runner 装配（:6962/:7185）及启动/停机配对代码。
5. `agent-goal.ts:30,131`、`agent-intent-corpus.ts:197`、`agent-api-contracts.ts:604-619,1243,1257` 目标域/语料/契约修剪。
6. 前端：`modules/agent.ts:22` `import { loadSalesDistillationWorkspace, salesTrainingMaturityLabel } from "./sales-training"`（**保留的 Agent 视图反向依赖处置组**）、:1452 `state.salesPlaybookActivations`、:351/:880/:898 记忆来源"蒸馏打法"/`distillationCount` 概览——需从 agent.ts 移除蒸馏面板与 import；`modules/maintenance-center.ts:14` `import { maintenanceMatrixPresets, maintenancePriorityText, maintenanceReasonLabels, readMaintenanceMatrixInputs } from "./sales-training"`（维护中心复用处置组导出，需搬迁到公共文件）；`prototype-api.ts:80,96,305-308,3328,3334,4512` 状态/事件绑定/视图分发；`shared.ts:141-144`、`models.ts`、`navigation.ts`、`auth.ts:243`（`"sales-skill-center": "agent.use"`）。
7. `.env.example`：无 sales/customer-maintenance 专属配置（grep 无命中，仅代码内默认轮询值）。

### d) 测试影响

- 随处置删除/失效：`backend/src/sales-distillation-test.ts`、`backend/src/sales-playbook-grade-test.ts`、`backend/src/customer-maintenance-test.ts`。
- 需复核：`ai-agent-test.ts`、`agent-api-policy-test.ts`、`agent-benchmark-test.ts`、`agent-model-governance-test.ts`、`agent-turn-decision-test.ts`（执行时精确 grep 是否触达销售/守护通道）。
- E2E：未覆盖销售训练页面。

### e) 处置建议

**建议：删除（处置组五文件 + routes/agent.ts 销售端点 + Agent 内核中的 playbook/守护挂点）。**

理由：11 清单 V0.4 已将"销售训练/蒸馏/考试"与"知识/Agent 训练"拆分，本组属"专项评估后删除候选"；其产出（团队打法蒸馏）依赖销售考试域语义，与金方砖比赛工作流（产品资料—研究—客户—询盘—报价）无耦合；保留组对其零 import 依赖、可低成本分割（13 号报告 §4.4）。**红线：`kb-training/`、`agent-skills.ts`、`agent-knowledge.ts`、`routes/kb.ts`、`modules/kb-training.ts`、`modules/knowledge.ts` 及 `data-view="kb-training"/"knowledge"` 一律不得触碰。** 表留批次 5。

### f) 工作量分级

**中**（需兜底改造：agent-knowledge.ts:183 兜底 + ai-agent.ts 两处 playbook 上下文摘除 + routes/agent.ts 端点摘除 + 前端 agent/maintenance-center 反向依赖搬迁；不涉及架构调整）。

---

## 4. 项目 3.4 Odoo deprecated 连接器

### a) 功能现状

| 项 | 证据 |
| --- | --- |
| 目录条目 | `backend/src/integrations/connector-catalog.ts:183-189`：`code: "odoo"`、`status: "deprecated"`、`description: "已从当前开发范围移除"`、manifest `stage: "planned"`、`approvedHosts: []` |
| 连接器实现 | **无专属驱动**。integration-worker/src/drivers/ 9 个驱动中无 odoo 驱动；`official-api-connector-driver.ts` 为通用驱动，不针对 odoo |
| 关联路由 | 无（集成统一走 `/api/integrations`，无 odoo 专属端点） |
| 关联表 | 无 odoo 专属表 |
| 前端 | `frontend/src/integrations/integration-center.ts:79`：`if (["odoo", "erpnext"].includes(connector.code)) return "erp"` 分类逻辑 |
| 测试 | `backend/src/integrations/integration-foundation-test.ts:80`：断言 odoo `status === "deprecated"` |
| 配置 | `.env.example` 无 odoo 专属配置（grep 无命中） |
| 启用状态 | deprecated + planned + 空 approvedHosts，生产目录不可用；批次 0/2 未额外处置 |

### b) 数据表依赖

无（integration_* 通用表按连接器 code 记录，无 odoo 专属表；若存在历史 connection 记录随批次 5 数据清理另议）。

### c) 耦合与解耦点

极低。仅需：① 删 connector-catalog.ts:183-189 条目（保留历史记录可写入执行记录/归档分支，符合执行卡"从生产目录状态中移除，保留历史记录"）；② `integration-foundation-test.ts:80` 断言同步删除；③ `integration-center.ts:79` 分类列表移除 `"odoo"`（保留 `"erpnext"`——ERPNext 属"暂缓"保留项，**不得连带删除**）。其他连接器（microsoft/google/erpnext/easypost/wecom/fake-*）与该条目无代码级耦合。

### d) 测试影响

仅 `integration-foundation-test.ts:80` 一条断言。

### e) 处置建议

**建议：删除目录条目（从生产目录状态移除），历史记录留执行记录与归档分支。**

理由：上游已自我标注 deprecated 且"已从当前开发范围移除"，无实现、无配置、无表、无路由；删除是零风险清理。符合 11 清单 #10"核实实际使用和依赖后处理"（已核实：无使用）。

### f) 工作量分级

**小**（纯解耦 + 删条目）。

---

## 5. 处置建议汇总表

| 项目 | 建议 | 工作量 | 关键风险 |
| --- | --- | --- | --- |
| 3.1 在线考试 | **删除（拆分后删）** | 中 | `routes/knowledge-exams.ts` 为考试+知识治理混合文件，11 个 `/api/knowledge/*` 端点被保留模块（knowledge/kb-training/dashboard/orders）调用——**整文件删除会连带砍掉保留的知识资产治理能力**；exam 工具函数被 suppliers/trade-documents/dashboard 复用；`examReport` 被 A1 报表引用 |
| 3.2 提成对账 | **删除** | 中 | dashboard/deals 两个保留模块代码级强引用（renderCommission + 3 个 API fetch + 提成预估），workspace 复用 `reminderRunNote`；iam 权限码/审批枚举与 5 个 iam 测试需同步修剪 |
| 3.3 销售训练/蒸馏/客户守护 | **删除** | 中 | **兜底先行**：`agent-knowledge.ts:183` 读 `store.salesDistillations` 必须先做空实现兜底；ai-agent.ts 两处 `activeSalesPlaybookContext` 注入规划上下文；保留组（kb-training/agent-skills/agent-knowledge）零 import 依赖已核验，**名称相近易误删是最大操作风险**；前端 agent.ts/maintenance-center.ts 反向依赖 sales-training.ts 导出 |
| 3.4 Odoo deprecated | **删除条目（留历史记录）** | 小 | 无实质风险；勿连带删除相邻 erpnext 条目（暂缓保留项） |

---

## 6. 批准后执行顺序建议（供项目负责人批准后，由执行 Agent 按此顺序实施）

> 总原则（12 清单第 5 节）：每项独立走 **处置决定 → 解耦 → 停路由/导航 → 验证影响 → 备份 → 批准后归档或删除 → 表留批次 5**。建议按风险从低到高排序执行：

1. **3.4 Odoo（最先）**：零风险验证性任务，先跑通"解耦 → 验证 → 备份 → 批准后删除"全流程。
2. **3.3 销售训练/蒸馏——兜底先行**：
   a. 先做 `agent-knowledge.ts:183` 兜底（能力开关/空实现）+ :356/agent-skills.ts:114 别名移除，单独验证 Agent 知识信封编译（`compileAgentKnowledgeEnvelope`）不受影响；
   b. 再摘 `routes/agent.ts` 销售端点与 `server-core.ts` 两个 Runner 装配（顺序敏感，只删行不调序）；
   c. 再摘 `ai-agent.ts` playbook/守护挂点与导航映射；
   d. 前端搬迁 `maintenance-center.ts`/`agent.ts` 对 sales-training.ts 的反向依赖后删前端模块与两个仍在启用的导航入口（index.html:26435/:26449）。
3. **3.1 在线考试**：先拆分 `routes/knowledge-exams.ts`（保留 `/api/knowledge/*` 治理端点，可迁至新文件），搬迁 `formatFileSize`/`rowValue` 等被复用工具，改写 reports.ts 报表字段与 dashboard 考试面板，再删考试端点、`server.ts` 注册、`data-view="exam"`（已注释）与 `modules/exams.ts`。
4. **3.2 提成对账（前端牵连最大，放后）**：先改写 dashboard.ts/deals.ts/workspace.ts 引用（搬迁 `reminderRunNote`），再删 `routes/commission.ts`、`server.ts:27,57` 注册、`server-core.ts:533` 闸、iam-foundation 权限码、ai-agent/agent-api-contracts 引用与 5 个 iam 测试断言，同步修剪 platform-approvals 枚举选项。
5. **每项完成后**：构建 + 核心测试 + 冒烟（登录、CRM、知识库、Agent 执行内核）→ 执行记录（12 清单第 9 节模板）→ 提交项目负责人验收 → 再进入下一项。所有表（exam_* 6 张、commission_* 5 张 + monthly_sales_records + sales_record_audits、sales_distillations 等）统一留批次 5。

**每项通用红线**：不得触碰保留组（kb-training/、agent-skills.ts、agent-knowledge.ts、knowledge-governance.ts、resource-hub.ts、routes/kb.ts、前端 knowledge/kb-training、Globe、物流、Agent 执行内核文件本体）；`agent-api-contracts.ts` 与 `types.ts`/`store.ts` 为共享中枢，修改时以"最小差异"为原则并全量回归。

---

## 7. 核查方法与证据口径

- 所有行号均为 `git rev-parse HEAD` = `efbbcde16413c1b41caf2a0b504a576a5cff9a71` 工作区实测（grep -n / sed）。
- 端点计数：`grep -cE 'app\.(get|post|put|patch|delete)\(' routes/*.ts`。
- 入度：全仓 `grep -rn` 精确匹配模块名/标识符，已排除 `example` 等大小写/样例干扰；个别测试文件清单（iam 系列）建议执行 Agent 在动手前按第 6 节顺序做最终精确复核。
- 数据表：`backend/schema.mysql.sql` CREATE TABLE 行号 + `mysql-store.ts` DDL 双源对照。
