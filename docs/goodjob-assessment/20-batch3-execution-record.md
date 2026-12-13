# 20 批次 3 执行记录（在线考试 / 提成对账 / 销售训练蒸馏 / Odoo deprecated）

> **执行 Agent**：批次 3 执行 Agent（general-purpose-1）
> **执行日期**：2026-12-13
> **基线 commit**：`efbbcde16413c1b41caf2a0b504a576a5cff9a71`（批次 2 执行后基线）
> **回滚 tag**：`pre-governance-batch3`（执行前已建立）
> **批准人 / 批准记录**：项目负责人 2026-12-13 对 3.1/3.2/3.3/3.4 四项全部批准「删除」处置（处置范围 = 评估报告 19 号的处置建议）
> **评估依据**：`docs/goodjob-assessment/19-batch3-assessment.md`（行号均以该报告基线 HEAD 为准，执行中已按实际 grep 复核）
> **硬约束遵守**：未动数据库（全部表保留，批次 5 处理）；未触碰保留组（kb.ts、kb-training/、knowledge-governance.ts、resource-hub.ts、agent-knowledge.ts 主体、agent-skills.ts 主体、agent-knowledge/、agent-skills/、ai-agent.ts 核心链路、Mission/Run/Step/Checkpoint、CRM 核心、IAM 单企业核心、inbound-mail-watcher.ts、market-*/provider-*、routes/communication.ts、WhatsApp/Twilio、LICENSE/NOTICE）；未执行 git commit/push（主控统一提交）。

---

## 执行顺序

3.4 Odoo（最小验证项）→ 3.3 销售训练/蒸馏/客户守护（兜底先行）→ 3.1 在线考试（拆分后删）→ 3.2 提成对账（前端牵连最大，最后）。

---

## 1. 项目 3.4 Odoo deprecated 连接器

**处置决定**：删除目录条目（项目负责人已批准）。历史记录保留于本文件。

**解耦与删除清单**：

| 文件 | 操作 | 理由 |
| --- | --- | --- |
| `backend/src/integrations/connector-catalog.ts` | 删除 odoo 条目（原 :183-189，status: deprecated、无实现/表/路由），原地留批次3 注释 | 目录条目即全部实现面 |
| `backend/src/integrations/integration-foundation-test.ts` | 删除 odoo `status === "deprecated"` 断言（原 :80） | 断言对象已不存在 |
| `frontend/src/integrations/integration-center.ts` | ERP 分类列表移除 `"odoo"`，保留 `"erpnext"`（暂缓保留项，未连带删除） | 分类逻辑引用 |

**影响验证**：integration-foundation-test PASS；其他连接器（microsoft/google/erpnext/easypost/wecom/fake-*）无代码级耦合（grep 全仓 odoo 仅上述 3 处 + 无关 todo 命名）。

---

## 2. 项目 3.3 销售训练 / 蒸馏 / 客户守护

**处置决定**：删除处置组五文件 + routes/agent.ts 销售/守护端点 + Agent 内核 playbook/守护挂点（已批准）。

### 2.1 兜底先行（硬前置）

- `backend/src/agent-knowledge.ts`：`distillationDocuments()` 原读 `store.salesDistillations`（报告 :183）→ 改为恒空兜底（返回 `[]`，保留函数签名与 3 处调用点），加中文注释「批次3：销售蒸馏已处置删除，此知识入口保留但恒为空，待批次 5 清表后一并移除」。`compileAgentKnowledgeEnvelope` 调用链不受影响（agent-knowledge-test PASS）。
- `agent-knowledge.ts` :356 域别名 `"sales-training": "sales-distillation"`、`agent-skills.ts` :114 技能别名 `"sales-training": [...]`：随 `agent-goal.ts` 的 sales-training 目标域删除而一并移除。
- `agent-goal.ts`：sales-training 域枚举与 `/(蒸馏|业务员训练|销售训练|打法训练…)/u` 推断规则删除（maintenance 客户守护域的正则短语保留枚举，但其工具面已删，见 2.2）。
- `agent-intent-corpus.ts`：sales-training intent 语料 5 条用例删除。

### 2.2 后端解耦

| 文件 | 解耦内容 |
| --- | --- |
| `ai-agent.ts` | 删除 sales-distillation import；runtime 通道声明与实现（previewCustomerMaintenance 等 4 个）；tool risk/guidance 的 `maintenance.*`（6 条）与 `distillation.*`（3 条）；导航目录 sales-distillation 条目与 `distillation` 别名；两处 `activeSalesPlaybookContext` 注入规划上下文（plan 与 evaluator prompt）；`maintenance.create_watch`/`distillation.list_playbooks` 确定性意图与回复话术；facts 写点；恢复/暂停/取消 Mission 中 3 处 `store.customerMaintenanceWatches` 联动块。Agent 核心链路（Mission/Run/Step/Checkpoint）未动 |
| `routes/agent.ts` | 删除 `/api/agent/customer-maintenance` 组 6 条、`/api/agent/sales-training` 组 6 条、`/api/agent/sales-distillation` 组（sources/publish/activate/pause）共 12 端点；import 修剪（含 `activeCustomerMaintenanceRunner`/`activeSalesTrainingRunner`）。66→54 端点 |
| `server-core.ts` | 副作用 import `./sales-distillation.js`、`./sales-training.js`、`./customer-maintenance.js` 与 `SalesTrainingRunner` 具名导入删除（只删行、不调序）；`CustomerMaintenanceRunner`/`SalesTrainingRunner` 装配与启动失败回滚块、优雅停机配对 stop 块删除；`/api/agent` IAM 闸中 sales-training/sales-distillation 分支删除；导出 `activeCustomerMaintenanceRunner`/`activeSalesTrainingRunner` 删除 |
| `agent-api-contracts.ts` | 销售训练 2 条、蒸馏 1 条、守护 3 条契约删除；`defineMany` 状态动作组收敛为 outreach-sequences；`/api/agent/sales-` 视图前缀映射、completion 路径映射删除 |
| `iam-foundation.ts` | 未动（training.read/training.manage 权限码保留——kb 域仍在用） |
| 测试 | 删除 `sales-distillation-test.ts`、`sales-playbook-grade-test.ts`、`customer-maintenance-test.ts`；`package.json` test 链与脚本同步修剪 |

### 2.3 前端解耦与删除

| 文件 | 解耦内容 |
| --- | --- |
| `modules/agent.ts` | 移除 `loadSalesDistillationWorkspace`/`salesTrainingMaturityLabel` import 与 `salesDistillationMetricLabel` 导出（仅已删模块使用）；`loadAgentRuns`/`refreshAgentRun` 移除 `/api/agent/customer-maintenance`、`/api/agent/sales-distillation` 拉取与状态写入；`#agentPlaybookStatus` 渲染改为恒空态；`controlCustomerMaintenanceFromUi` 删除，守护卡片仅保留空态渲染 |
| `modules/maintenance-center.ts` | `maintenanceMatrixPresets`、`maintenancePriorityText`、`maintenanceReasonLabels`、`readMaintenanceMatrixInputs` 及 `MaintenanceMatrixRow/MaintenancePresetKey` 类型从 sales-training.ts **逐字迁入本文件**（含原型依赖 `maintenanceMatrixDraft`） |
| 删除文件 | `frontend/src/modules/sales-training.ts`（343 行）、`sales-skill-center.ts`（130 行） |
| `prototype-api.ts` | sales-training/sales-skill-center import 与事件绑定、视图分发删除；维护矩阵预置表 import 改自 maintenance-center |
| `navigation.ts`/`auth.ts`/`shared.ts` | sales-distillation、sales-skill-center 的搜索关键词、能力映射、视图标题删除 |
| `database-maintenance.ts` | 培训知识界面分组移除 sales-distillation 视图 |
| `index.html` | 导航入口 `maintenance-center`、`sales-skill-center`、`sales-distillation` 注释包裹（带批次3 注释）；视图区块 `#sales-skill-center`、`#maintenance-center`、`#sales-distillation` 整块 HTML 注释包裹（代码保留待批次 5） |

**已知遗留（有意保留）**：`frontend/src/modules/maintenance-center.ts` 作为**休眠代码**保留——其 API 调用指向已删除的 `/api/agent/customer-maintenance*` 端点，但入口（导航按钮）已注释隐藏、运行时不可达；该文件未在批准删除清单内，批次 5 数据清理时与守护表一并处置。后续若需彻底清理，删除该文件并同步修剪 prototype-api 的矩阵渲染函数即可。

**影响验证**：Agent 执行内核编译与 ai-agent-test PASS；agent-knowledge/agent-skills/kb-training 测试 PASS；保留组零 import 依赖已复核（仅 agent-knowledge.ts:183 兜底与两处字符串别名，均已处理）。

---

## 3. 项目 3.1 在线考试（拆分后删）

**处置决定**：删除考试部分，知识治理端点先拆分迁移（已批准；禁止整文件删除混合路由）。

### 3.1a 拆分（逐字搬迁）

- 新文件 `backend/src/routes/knowledge-governance.ts`（约 664 行）：`routes/knowledge-exams.ts` 中 **11 个 `/api/knowledge/*` 端点**（assets CRUD/发布/归档/访问记录/批量、vocabulary CRUD/合并、governance 视图）与被复用工具函数（`canEditKnowledgeAsset`、`knowledgeFileTypes`、`knowledgeAssetInputSchema`、`knowledgeVocabularySuggestions`、`findKnowledgeDuplicate`、`validateKnowledgeCategory`、`knowledgeVocabularyInputSchema`）**逐字搬迁**，导出改名为 `registerKnowledgeGovernanceRoutes`。经 grep 复核：知识端点段对考试标识符零引用，搬迁后语义不变。
- `server.ts`：注册改为 `registerKnowledgeGovernanceRoutes(app)`，挂载路径不变（`/api/knowledge/*`）。`server-core.ts` 的 `/api/knowledge` 权限闸保留（从路径数组移除 `/api/exams`、`/api/exam-questions`、`/api/exam-attempts`）。
- 被复用前端工具：`modules/exams.ts` 的 `formatFileSize`、`rowValue`、`mysqlImportHeaders`、`setMysqlImportProgress`、`databaseJobStatusLabel`、`databaseJobTypeLabel` 与 `MysqlImportSelection/DatabaseMaintenanceEvent/DatabaseTableStat/DatabaseMaintenanceJob/DatabaseMaintenanceStatus` 类型**逐字迁入**新文件 `frontend/src/modules/database-maintenance-core.ts`；suppliers.ts、trade-documents.ts、database-maintenance.ts、prototype-api.ts 改引新文件。

### 3.1b 删除考试部分

| 范围 | 内容 |
| --- | --- |
| 后端路由 | `routes/knowledge-exams.ts` 整文件删除（29 个考试端点随拆分迁出后一并移除）；`server.ts` 注册改指新文件 |
| 后端服务/测试 | `exam-system-test.ts` 删除；`server-core.ts` 删除 `canAccessExam`/`canUseExamQuestion`/`examQuestionsFor`/`bankQuestions`/`isSubmittedExamAttempt`/`examReport`；`routes/reports.ts` 移除考试统计（scopedExams、examPassRate、unfinishedExams、typeRows "exam"），`todoTypeLabel` 的 exam 映射保留（存量 todo 兼容） |
| 契约/导航 | `agent-api-contracts.ts` 删除题库/考试/作答契约 19 条与 completion 路径；`ai-agent.ts` 删除 exam 导航条目、`/(考试|题目|题库)/u → "exams"` 视图映射、api.catalog exams 兜底；AiUseCase 移除 `"exam"` |
| 测试 | `self-test.ts` 考试断言块（约 160 行）与汇总字段删除；`security-test.ts` 考试脱敏/防伪造得分段、跨租户考试夹具与断言删除 |
| 前端 | `modules/exams.ts`（1002 行）删除；`dashboard.ts` 移除 `/api/exams` 拉取、renderExams、仪表盘考试面板/短板分析面板（知识资产面板保留）；`tools.ts` 移除 useExam AI 用途开关（AiModelConfig.useExam 字段保留，批次 5 清）；`auth.ts` exam/question-bank 能力映射与页面按钮同步逻辑移除；`plan-tasks.ts` todo 类型选项移除「在线考试」；`navigation.ts` 考试关键词移除；`shared.ts` exam 状态字段与视图标题移除（todoTypeText exam 映射保留，存量数据兼容）；`index.html` `#exam`、`#question-bank` 视图区块注释包裹，AI 配置「资料/考试」复选框注释包裹 |
| 数据 | exam_* 6 张表、types/store/data/mysql-store 的 exam 集合与种子**全部保留**（批次 5 处理）；`Todo.type` 联合中的 `"exam"` 枚举保留（存量 todo 兼容） |

**影响验证**：grep 确认保留模块调用的每个 `/api/knowledge/*` 端点均在新文件中逐字可用（knowledge-assets-test PASS、resource-hub-test PASS、self-test 中 `/api/knowledge/assets` 断言保留并通过）；knowledge-governance.ts、resource-hub.ts、routes/kb.ts、前端 knowledge/kb-training 模块零改动。

---

## 4. 项目 3.2 提成对账

**处置决定**：删除（已批准）。

### 4.1 前端解耦（先删引用，后删文件）

| 文件 | 解耦内容 |
| --- | --- |
| `modules/dashboard.ts` | 移除 `renderCommission` import、3 个 `/api/commission/*` fetch（Promise.all 收敛）、提成状态写入块、`renderCommission()` 调用；Commission 类型 import 修剪 |
| `modules/deals.ts` | 移除 renderCommission import；`commissionStatusLabel/StatusTone/RuleLabel/ExchangeSourceLabel/findCommissionProductForRecord/estimateCommissionForRecord/refreshCommissionData` 辅助块（约 88 行，仅被已删的 commission.ts 消费）删除 |
| `modules/workspace.ts` | `reminderRunNote`（原 commission.ts:756）**逐字迁入**本文件（依赖 reminderTimeUnitText 本就在 workspace.ts），保留工作台提醒运行说明功能，不连带删功能 |
| `modules/auth.ts`/`navigation.ts`/`shared.ts` | commission 能力映射、导航关键词、状态字段（commissionProducts 等 11 个 + commissionFilter 等 3 个）与视图标题移除 |
| `modules/platform-approvals.ts` | 新建/编辑审批流的业务类型下拉移除「提成审批」选项；`commission` 业务类型**文案映射与后端枚举保留**（存量审批流数据兼容，评估建议采纳） |
| `prototype-api.ts`/`self-test.ts` | 提成状态初始化移除；required 标记清单移除 8 个 commission 项 |

### 4.2 后端解耦与删除

| 文件 | 内容 |
| --- | --- |
| 删除文件 | `backend/src/routes/commission.ts`（855 行，18 端点）、`frontend/src/modules/commission.ts`（787 行） |
| `server.ts` | `registerCommissionRoutes` 导入与注册移除（原 :27/:57） |
| `server-core.ts` | `/api/commission` IAM 权限闸删除 |
| `iam-foundation.ts` | 权限码 `commission.read`（sensitive）/`commission.manage`（critical）及默认角色绑定移除 |
| `routes/iam.ts` | 审批 `businessType` 枚举**保留** `"commission"`（存量数据兼容） |
| `ai-agent.ts` | 提成对账导航条目、`commission` 别名、`/(提成)/u` 视图映射移除 |
| `agent-api-contracts.ts` | 提成契约 11 条 + 3 个字段定义、completion 路径映射移除 |
| `swagger.ts` | `/api/commission`、`/api/exam` tag 移除 |
| 测试 | `iam/custom-role-authorization-test.ts`：commission.manage 断言 3 处改用同组 `document.manage` 断言（approval-service-test、iam-authorization-engine-test、iam-capabilities-test 经精确 grep 无 commission 引用，无需改动）；`security-test.ts` 提成跨租户夹具（product/salesRecord/calculation）与 4 条断言移除；`self-test.ts` 提成测试块（152 行）与汇总字段移除 |
| index.html | 提成视图区块（`#commission`，批次 0 时评估为"仍在"而非注释——本批已核实并整块注释包裹）；导航注释标记由「批次0: 导航降级」更新为「批次3: 处置删除」 |
| 数据 | commission_* 5 张 + monthly_sales_records + sales_record_audits 共 7 张表全部保留（批次 5） |

---

## 5. 依赖检查（12 清单第 8 节，逐项）

- [x] `server.ts` 路由注册：commission（:27/:57）、knowledge-exams（:30/:60）已移除/替换；agent.ts、kb.ts、communication.ts 注册未动
- [x] `server-core.ts` 直接 import：sales-distillation/sales-training/customer-maintenance 副作用与具名导入已删；knowledge-governance/resource-hub/customs-export 保留未动
- [x] `store.ts`/`mysql-store.ts`：exam/commission/sales/customer-maintenance 集合与 DDL **全部保留**（批次 5）；knowledge_assets 等知识表未动
- [x] `types.ts`：exam/commission/sales 类型定义保留（批次 5 清理；`AiModelConfig.useExam`、`Todo.type "exam"` 枚举保留兼容存量）
- [x] BullMQ/定时任务：CustomerMaintenanceRunner、SalesTrainingRunner 装配/停机已删；无 BullMQ job 引用处置组
- [x] `frontend/index.html` data-view：exam、commission、sales-distillation、sales-skill-center、maintenance-center、question-bank 导航/视图均已注释包裹（批次3 标记）
- [x] `prototype-api.ts`：处置组 import/绑定/分发/状态初始化全部移除；反向引用（agent.ts→sales-training、workspace.ts→commission、maintenance-center.ts→sales-training）已通过搬迁解除
- [x] `.env.example`：处置组无专属配置（SALES_TRAINING_POLL_MS/CUSTOMER_MAINTENANCE_POLL_MS 仅代码默认值，装配已删）
- [x] `package.json`：backend test 链移除 2 个已删测试、test:exam-system 脚本移除；无其他专属脚本
- [x] Playwright specs：5 个 spec 未覆盖处置页面，无需改动
- [x] `compose.yml`：处置组无专属服务，未动
- [x] GPL/LGPL 依赖链：处置组不涉及（WhatsApp 链路未触碰，留批次 4）
- [x] 数据库表和存量数据：全部保留（批次 5）
- [x] 备份与回滚：`pre-governance-batch3` tag + 逐文件 `git checkout pre-governance-batch3 -- <path>`；新增文件（knowledge-governance.ts、database-maintenance-core.ts）直接删除即回滚
- [x] 回滚验证方式：`git reset --hard pre-governance-batch3`（工作区无主控提交前）或按文件还原后重跑构建与核心测试
- [x] 保留组确认：知识库/知识治理/Agent 训练/Globe/物流能力全部未触碰且测试通过
- [x] 处置决定已获批准（2026-12-13 项目负责人四项全批）

## 5 末验收清单（12 清单「批次 3 验收」）

- [x] 每项都有书面处置决定与批准记录（本文件 §1-4 + 19 号报告）
- [x] 每项都有依赖检查记录、影响验证记录、备份记录、回滚方式（本文件 §5-7）
- [x] 明确保留的知识库与 Agent 训练能力全部可用（kb-training×2、knowledge-assets、resource-hub、agent-knowledge、agent-skills 测试 PASS）
- [x] 构建、核心测试、冒烟测试通过（见 §7；self-test 即登录/CRM/知识库/Agent 全链路冒烟）

---

## 6. 构建与测试结果表

| 检查项 | 方式 | 结果 |
| --- | --- | --- |
| backend 编译 | `npx tsc -p tsconfig.json`（未清 dist，绕过宿主删除保护） | PASS |
| integration-sdk 编译 | `npx tsc -p --noEmit` | PASS |
| integration-worker 编译 | `npx tsc -p --noEmit` | PASS |
| goodjob-runner 编译 | `npx tsc -p --noEmit` | PASS |
| frontend 编译 | `npx tsc -b` | PASS |
| frontend 构建 | `npx vite build --emptyOutDir false` | PASS |
| backend self-test（全链路冒烟，含 excel-imports 契约） | run-with-env NODE_ENV=test | PASS |
| iam-foundation / iam-capabilities / custom-role / approval | run-with-env | PASS ×4 |
| authorization-test | run-with-env | PASS |
| agent-api-contracts-test（含 lead-finder excel-imports 契约） | run-with-env | PASS |
| agent-knowledge-test / agent-skills-test / agent-api-policy-test / ai-agent-test | run-with-env | PASS ×4 |
| kb-training-test / kb-source-extract-test | run-with-env | PASS ×2 |
| knowledge-assets-test / resource-hub-test | run-with-env | PASS ×2 |
| integration-foundation-test（含 odoo 条目移除后目录断言） | run-with-env | PASS |
| frontend self-test | run-with-env NODE_ENV=test | PASS |

测试环境：全部命令带 `env -u HTTP_PROXY … -u all_proxy` 绕过失效代理。

## grep 复核结论

- `sales-distillation`/`sales-training`/`customer-maintenance`/`salesDistillations` 非兜底引用：后端仅剩 types/store/data/mysql-store（批次 5 范围）；前端仅剩 maintenance-center.ts 休眠调用（已声明，见 §2.3）。
- commission 路由：`routes/commission.ts` 已删、注册/契约/闸已清；仅剩 routes/iam.ts 枚举值与 platform-approvals 文案映射（存量数据兼容，有意保留）。
- knowledge-exams 考试部分：路由文件已删、无残留引用；`/api/knowledge/*` 端点在新文件逐字可用。
- 文档与注释中的提及（批次3 注释、索引、执行记录）不计为残留。

## 7. 备份与回滚

- **tag 备份**：`pre-governance-batch3`（= `efbbcde`，执行前建）。
- **逐文件回滚**：`git checkout pre-governance-batch3 -- <path>`（51 个修改/删除文件逐一可还原）；新增 2 文件（`backend/src/routes/knowledge-governance.ts`、`frontend/src/modules/database-maintenance-core.ts`）回滚时直接删除。
- **整体回滚**：`git reset --hard pre-governance-batch3`（本批未 commit，主控提交前均可）。
- 回滚后验证：重跑 backend/frontend 编译 + self-test + iam/agent-knowledge/agent-skills/kb-training/integration-foundation 测试。

## 8. 遗留与移交批次 5/4

1. 表清理（批次 5）：exam_* 6 张、commission_* 5 张、monthly_sales_records、sales_record_audits、sales_distillations、sales_training_runs、customer_maintenance_* 表及 types/store/data/mysql-store 对应集合、`AiModelConfig.useExam`、`Todo.type "exam"`、agent-knowledge.ts distillationDocuments 兜底、maintenance-center.ts 休眠文件。
2. WhatsApp/Twilio/communication 专项（批次 4）：本批未触碰。
3. `routes/iam.ts` 审批 businessType 枚举 `"commission"` 与 platform-approvals 文案映射：因存量审批流数据兼容而保留，批次 5 复核存量后可移除。

## 9. 结论

四项处置全部按批准范围完成：odoo 目录条目、销售训练/蒸馏/客户守护、提成对账、在线考试（考试部分）代码与引用已全部移除，知识治理端点经拆分逐字迁移后挂载路径不变、能力完好。保留组（知识库/知识治理/Agent 训练/CRM 核心/IAM 核心/邮件读取/市场数据/通信模块）零改动且测试通过。构建与 17 项核心测试全部 PASS。净删除约 6,400 行。表与存量数据全部留待批次 5。
