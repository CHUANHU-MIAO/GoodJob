# 02 · 代码关系索引（Code Relations）

- 版本：v1.0
- 捕捉 SHA：`21d66b89534b959b3a657339adf18fe40b7c67d7`
- 日期：2026-12-13
- 范围：GoodJob 后端（backend/src）与前端（frontend/src）的**当前真实调用关系**。所有结论以本 SHA 的代码为准，不按 V0.5 目标架构推断；术语一律沿用代码中的命名。
- 方法：静态阅读 import 语句、路由注册调用、startServer 装配序列、types.ts 状态枚举；未运行构建/测试。
- 配套文档：仓库结构见 01-repo-index（并行生成）；质量/入度核验见 `docs/goodjob-assessment/13-a2-retention-quality-verification.md`（本文件第 8 节引用其结论）。

---

## 1. 路由注册表

### 1.1 注册机制

- 入口 `backend/src/server.ts`（共 122 行）：从 `server-core.js` 导入 `app` 与 `startServer`，按固定顺序调用 **25 个** `register*Routes(app)`（批次2/3/4 移除 lead-ads/social/commission/knowledge-exams/communication 注册；routes/ 共 26 文件，`duplicates.ts` 导出 `registerDuplicateRoutes` 但 **server.ts 无注册调用**，2026-12-13 实测校正，原登记 29 有误），随后 `registerSwagger(app)`，最后挂全局错误处理中间件（server.ts:77-110，特殊处理 `MysqlDataImportError`、`EngineUnavailableError`、`ZodError`、413/400）。注册顺序决定匹配顺序，server.ts:7 注释明确警告勿随意调整。
- 全局中间件与闸门在 `server-core.ts`：helmet（:335）、CORS（:346）、（批次4: `/whatsapp-plugin/api` → communicationProxy 反代已随通信模块退出删除）、`/api` 限流 `apiLimiter`（:402）、`/api/integrations` → `integrationHttpRouter`（:413，来自 `backend/src/integrations/integration-http-routes.ts`）、以及按路径前缀批量挂 `requireAuth` + IAM 权限闸（server-core.ts:490-544：customers/leads/deals/suppliers、ai-background-research、daily-reports、reports、dashboard、problems 等 15 组前缀）。
- 所有路由 handler 均为 `app.get/post/put/patch/delete` 直挂（无 Express Router 子挂载，除 integrations），共享 `asyncRoute` 包装（server-core.ts:654）。

### 1.2 路由文件清单（批次2 后 28 个文件，按注册顺序；原文 30 个文件、约 704 个端点）

计数口径：文件内 `app.<method>(...)` 出现次数（grep 统计）。

| # | 文件（routes/） | 端点数 | 前缀 | 职责 |
|---|---|---|---|---|
| ~~1~~ | ~~communication.ts~~ | ~~27~~ | ~~`/api/whatsapp/*`、`/api/wecom/*`、`/api/wecom-command/*`~~ | **批次4 已删除**（28 端点，21号评估4.3批准整体退出；即刻沟通与企业微信回调/指令绑定随模块退出） |
| 2 | prospect-list.ts | 29 | `/api/prospect-list/*` | 搜客清单：候选详情、资格评估（ICP/渠道/可联性）、身份引导、网站探测、触点与回信、开发信发送 |
| 3 | system.ts | 27 | `/api/health`、`/api/system-settings`、`/api/system/database-*`、`/api/admin/updates/*`、`/api/company-profile`、`/api/exchange-rates/today` | 健康检查、系统设置、数据库备份/导入/维护、在线升级镜像 |
| 4 | mail.ts | 38 | `/api/mail-center/*`、`/api/outbound-emails`、`/api/sender-mailboxes`、`/api/email/track/*`、`/api/development-email/*`、`/api/profile/*` | 邮件中心（多账户收发/同步）、开发信起草与发送、发件邮箱池、打开/点击追踪、个人邮箱绑定 |
| 5 | auth.ts | 11 | `/api/auth/*`、`/api/profile` | 登录（含本地登录、MFA 注册/验证）、登出、个人资料/主题/密码 |
| 6 | outreach.ts | 26 | `/api/outreach-plans`、`/api/prospect-outreach-batches`、`/api/auto-flow/*`、`/api/outreach-journey/*` | 发信方案、搜客发信批次（含 approve）、自动流获客、触达旅程 |
| 7 | deals.ts | 16 | `/api/deals`、`/api/deal-recommendations/*` | 商机 CRUD、阶段推进、包装方案关联、成交/输单、海关单据生成 |
| 8 | workspace.ts | 61 | `/api/todos`、`/api/memos`、`/api/reminders`、`/api/plan-tasks|templates`、`/api/problems|competitors|case-studies|peers`、`/api/daily-reports`、`/api/internal-messages` | 协作工作台：待办/备忘/提醒/计划/问题/同行/案例/日报/站内信 |
| 9 | iam.ts | 59→45 | `/api/v1/*`（members、roles、organization-units、approval-*）、`/api/accounts`、`/api/access-control/overview` | 账号、角色、组织单元、临时授权、审批流实例/任务（批次2移除 `/api/platform/v1/*` 平台租户与运维端点） |
| 10 | customers.ts | 25 | `/api/customers`、`/api/suppliers`、`/api/customers/intake/*`、`/api/customer-intelligence/*`、`/api/import-export/*` | 客户/供应商 CRUD、认领与释放、进门件解析（OCR）、客户情报建议、导入导出 |
| 11 | ai-engine.ts | 8 | `/api/ai-engine/*`、`/api/ai-background-research`、`/api/tender-daily/*` | 本机 CLI AI 引擎 acquire/任务查询、设置、后台研究、招标日报 |
| 12 | leads.ts | 18 | `/api/leads`、`/api/website-leads`、`/api/leads/:id/*` | 线索 CRUD、分派（单个/批量）、活动、转商机、发信、社交触达、网站线索进入 |
| ~~13~~ | lead-ads.ts | ~~4~~ | ~~`/api/lead-ads/*`~~ | **批次2移除**：Facebook Lead Ads webhook 路由文件已删除，server.ts 停止注册 |
| 14 | notify.ts | 3 | `/api/notify/wecom` | 企业微信通知配置与测试（批次2保留：属消息推送中心，非社交运营入口） |
| ~~15~~ | social.ts | ~~16~~ | ~~`/api/social/*`~~ | **批次2移除**：Meta 社交集成路由文件已删除，server.ts 停止注册 |
| ~~16~~ | commission.ts | ~~18~~ | ~~`/api/commission/*`~~ | **批次3移除**：提成对账路由文件已删除，server.ts 停止注册；对应表留批次 5 |
| 17 | kb.ts | 15 | `/api/kb/training/*` | 知识库训练：抽取、运行、候选评审/发布/撤销、知识库条目 |
| 18 | exchange.ts | 8 | `/api/exchange/*` | 对接中心：外部对接端点、出站发送、入站 webhook、消息列表 |
| ~~19~~ | knowledge-exams.ts | ~~34~~ | — | **批次3移除**：混合路由文件删除；其中 11 个 `/api/knowledge/*` 知识治理端点逐字迁入新文件 knowledge-governance.ts（挂载路径不变），29 个考试端点随处置删除 |
| 19a | knowledge-governance.ts | 13 | `/api/knowledge/*` | 知识资产治理、词汇表（批次3 由 knowledge-exams.ts 拆出，端点逐字搬迁；2026-12-13 CLI 校正 11→13） |
| 20 | trade-documents.ts | 39 | `/api/trade-documents`、`/api/trade-document-imports`、`/api/trade-document-templates|recognition-templates`、`/api/document-assets|defaults`、`/api/quote-history`、`/api/customs-documents/export` | 贸易单据（PI/CI 等）全流程：导入识别、模板、审批、导出 xlsx/PDF、信头/签名/印章资产 |
| 21 | packaging-plans.ts | 4 | `/api/packaging-plans` | 包装方案 CRUD 与批量删除 |
| 22 | tools.ts | 28 | `/api/tools/*`（ocr、products、shipments、logs、ai-config） | OCR 批次/任务、产品目录、发货跟踪与 OCR、系统日志、AI 配置 |
| 23 | organizations.ts | 8 | `/api/organization-identity-conflicts`、`/api/organizations/:id/identity-profile|aliases`、`/api/organization-relations`、`/api/tools/website-opportunities|website-scrape` | 组织强身份/别名/关系、冲突评审、网站机会与抓取 |
| 24 | agent.ts | 49 | `/api/agent/*` | AI Agent 全家桶（详见第 3 节）：plan/execute/missions/triggers/skills/knowledge/memories/governance/resources；批次3 移除 customer-maintenance/sales-* 组端点 |
| 25 | orders.ts | 14 | `/api/orders`、`/api/orders/:id/*` | 订单履约：汇总、状态、备注、重算、文件关联、legacy 文件收编 |
| 26 | files.ts | 34 | `/api/files`、`/api/files/uploads/*`、`/api/share/:token`、`/api/storage/*` | 文件上传（含分片）、派生/版本/回收、分享链接、存储盘与审计 |
| 27 | lead-finder.ts | 14 | `/api/lead-finder/*` | 搜客：自由搜索、目标解析、launch、lfind 任务、数据源配置/测试、Excel 导入 |
| 28 | prospecting.ts | 45 | `/api/prospect-*`（campaigns、runs、schedules、super-search、strategies、agent-jobs）、`/api/prospects/:id/convert-*` | 搜客执行面：活动、运行（含 SSE 事件流 :events/stream）、策略与建议、调度、通用任务队列、候选转线索/客户 |
| 29 | reports.ts | 6 | `/api/dashboard/*`、`/api/reports/executive` | 仪表盘汇总/排行/徽章、经营报表 |
| 30 | duplicates.ts | 1 | `/api/duplicates/check` | 重复实体检测。**未注册**：`registerDuplicateRoutes` 在 server.ts 无调用方（2026-12-13 实测校正），该端点当前不可达；去重口径经 `entityDuplicateKey` 在 customers/workspace 创建侧生效 |

另挂载（非 routes/*.ts）：
- `integration-http-routes.ts`（backend/src/integrations/）→ `app.use("/api/integrations", integrationHttpRouter)`（server-core.ts:413），内部约 31 个端点（catalog/connections/oauth/webhooks/tools/approvals/calls/usage）。
- Swagger：`registerSwagger(app)`（server.ts:75）。
- 批次4: `/whatsapp-plugin/*` 反代（原 server-core.ts:349-353）与 socket.io ws 反代已随通信模块整体退出删除。

---

## 2. 核心枢纽调用关系

### 2.1 server.ts ↔ server-core.ts 分工

- `server-core.ts`（7667 行）：唯一持有 `app` 实例（server-core.ts:253 `export const app = express()`），负责全局中间件、IAM 权限闸 `enforceIamTenantPermission`（:461）、限流器（`loginLimiter` :386、`websiteLeadLimiter` :406）、以及大量跨域共享函数：`sendOutboundEmail`/`dispatchOutboundEmail`（:972/:1216）、`recordOutboundEmailLog`（:1070）、`sendProspectBatchEmail`（:1425）、`createInternalNotification`（:778）、`notifyNewLead`（:816）、知识/考试权限判断、`getStore()` 包装等。
- `server.ts`（122 行）：仅做路由注册与错误处理兜底，并 re-export server-core 的 4 个测试钩子（server.ts:116-122）。
- **导入规模实测**：server-core.ts 共 199 条 `import` 语句（多数为拆分时保留的副作用 import，带注释"保持模块加载顺序与拆分前一致"，见 server-core.ts:160-200）；其中相对导入 `./` 87 条 + `../` 1 条 = **88 条**（任务书预估约 131，实测为 88；若把 199 条全算上是最大口径）。反向：32 个文件（含全部 routes/*.ts）从 server-core 导入。

### 2.2 store.ts / mysql-store.ts 双实现

- `store.ts` 定义接口 `CrmStore`（store.ts:205）与内存实现 `memoryStore`（store.ts:441），模块内维护 `activeStore`（store.ts:668），`getStore()`/`setStore()` 为全局读写口（store.ts:667-672）。
- `mysql-store.ts`（15666 行）实现同一 `CrmStore` 接口，入口 `createMysqlStore({ processRole })`（mysql-store.ts:605），schema 版本常量 `GOODJOB_MYSQL_SCHEMA_VERSION = "1.4.36-peer-shared-pool"`（mysql-store.ts:2208）。
- **分发逻辑**：`startServer()` 判定 `mysqlRequested = CRM_STORE==="mysql" || (CRM_STORE!=="memory" && 有 DATABASE_URL/MYSQL_URL)`（server-core.ts:6765-6766）；是则 `createMysqlStore` 后 `setStore(store)`（:6796-6805），否则保持内存实现。生产环境强制 MySQL（:6787-6789）。业务代码一律通过 `getStore()` 取数，不感知实现。
- mysql-store 反向依赖 agent-jobs/agent-job-security/auth/prospect-campaigns/organization-*-mysql 等（mysql-store.ts:4-40），承担持久化与启动校验（`assertDatabaseProfile`、`assertBinlogDisabled`、`ensureBuiltInSuperAdmin` :2227）。

### 2.3 前端 prototype-api.ts ↔ 后端

- `frontend/src/prototype-api.ts`（4617 行）是前端唯一聚合的 API 调用层，直接 `fetch("/api/...")`，例：`/api/trade-documents/:id/preview-xlsx`（prototype-api.ts:1281）。调用模式为"模块函数包装 fetch + 错误气泡"，无统一客户端 SDK；部分模块（src/modules/*.ts）也直接 fetch。URL 命名与第 1 节路由表一一对应。

---

## 3. Agent 执行链路（客观现状）

> 代码中的第一概念是 **Mission / Run / Step / Plan / Checkpoint / Trigger**（types.ts:7-9），不存在"看板/编排层"等 V0.5 词汇；以下全部按代码命名记录。

### 3.1 构成文件

| 文件 | 行数 | 角色（证据） |
|---|---|---|
| ai-agent.ts | 3412 | 核心：`createAgentPlan`（:2008）、`executeAgentStep`（:2513）、`executeQueuedAgentStep`（:2585）、`advanceAgentMission`（:2642）、`resumeAgentMission`（:3020）、`pauseAgentMission`（:3126）、`cancelAgentMission`（:3144）、`steerAgentMission`（:3174）、`recoverInterruptedAgentSteps`（:3216）、`AgentBackgroundRunner`（:3238）、checkpoint 写入/恢复（:1617-1643/:3334） |
| routes/agent.ts | ~1175 | 49 个 `/api/agent/*` 端点，从 ai-agent/agent-memory/agent-knowledge/agent-triggers/agent-model-governance/agent-skills/outreach-sequences/resource-hub 导入（批次3 移除 sales-distillation/sales-training/customer-maintenance 导入与端点） |
| agent-jobs.ts | 417 | 通用持久化任务队列：`AgentJobStatus`（queued/running/…/dead_letter，types.ts:4021）、幂等别名 HMAC（:28-36）、`prospect.orchestrate`/`prospect.provider.fetch` 桥接任务类型（:6-15） |
| agent-triggers.ts | 196 | `AgentTriggerRunner`（:166）轮询事件；事件类型 `lead_overdue|customer_reply|stalled_deal|next_action_due|health_decline|communication_unread|prospect_completed`（types.ts:136）；规则模式 `notify|internal|approval`（types.ts:137） |
| agent-skills.ts / agent-knowledge.ts | 273/488 | 单文件（非目录）：技能检索/排序（`rankAgentSkills`/`selectAgentSkills`）与知识信封编译（`compileAgentKnowledgeEnvelope`） |
| agent-model-governance.ts | 119 | `callGovernedAgentModel`（被 ai-agent.ts:3 引用）、`agentModelMetrics`、`runAgentEvaluationSuite`；env 路由 `AGENT_MODEL_ROUTE_PLANNING/AGENT_MODEL_ROUTE_EVALUATION` |
| agent-mission-state.ts / agent-turn-decision.ts / agent-workflow.ts / agent-recovery.ts / agent-mission-verifier.ts | 小文件 | Mission 节点解析、轮次决策（`resolveAgentTurnDecision`）、步骤依赖满足（`agentWorkflowDependenciesSatisfied`，被 AgentBackgroundRunner 使用）、步级恢复决策、结果校验 |

### 3.2 Mission 真实流转（从代码归纳）

1. **入口**：`POST /api/agent/plan`（或 `/plan/stream` SSE）→ `createAgentPlan`（ai-agent.ts:2008）生成 `AgentRun`（状态 planning/awaiting_confirmation/running/…，types.ts:7）与 `agentRunSteps`；`POST /api/agent/execute` → `executeAgentStep`。
2. **后台推进**：`AgentBackgroundRunner`（startServer 内启动，server-core.ts:6841-6853，`AGENT_RUNNER_POLL_MS` 默认 1s）每轮从 `store.agentRunSteps` 挑出 status ∈ {ready, queued} 且依赖满足（`agentWorkflowDependenciesSatisfied`）的一步，调用 `executeQueuedAgentStep`（ai-agent.ts:3238-3290，单步循环 50 次/周期）。步骤执行最终落到 `agentExecutionRuntime`（server-core 组装，含 sendDevelopmentEmail/sendWhatsApp/requestCrmApi/requestIntegrationRead 等通道，ai-agent.ts:2244-2403）。
3. **Checkpoint**：步骤推进时按 `stateHash` 去重写入 `store.agentMissionCheckpoints`（ai-agent.ts:1617-1643）；REST 提供列出/恢复（routes/agent.ts 的 `/api/agent/missions/:id/checkpoints[/restore]`）。
4. **审批挂点**：两层——① Run 级 `awaiting_confirmation`/事件类型 `approval`（types.ts:8，ai-agent.ts:1505 `askUser` 时发 approval 事件）；② Trigger 规则模式 `approval`（types.ts:137）；③ 业务级单据审批（单据 submit-approval 路由，Agent 步骤可生成该调用，ai-agent.ts:667/1876）。
5. **恢复**：`recoverInterruptedAgentSteps` 在 AgentBackgroundRunner.start() 时先执行（ai-agent.ts:3248）；Trigger 轮询由 `AgentTriggerRunner`（`AGENT_TRIGGER_POLL_MS`）负责，命中规则经 `AgentTriggerMissionFactory` 直接创建 Mission（agent-triggers.ts:26）。

### 3.3 BullMQ 在 Agent 链路的位置

- Agent 步骤本身**不经 BullMQ**，靠 AgentBackgroundRunner 内存轮询。
- BullMQ 用于两处：① 获客执行队列 `BullMqProspectQueueBackend`（prospect-bullmq-backend.ts:92，队列名 `goodjob-prospect-execution-v1` + 死信 `goodjob-prospect-dead-letter-v1`，:9-10）；② 集成控制面 `BullMqIntegrationQueueDispatcher`（server-core.ts:6810）。`prospect.orchestrate`/`prospect.provider.fetch` 这两类 AgentJob 是内存任务队列与 BullMQ 队列之间的"桥"（agent-jobs.ts:6-19 + mysql-store.ts:5-8 `isProspectRunBridgeJob`）。

---

## 4. 获客/线索链路

### 4.1 服务装配（均在 startServer，顺序即依赖）

1. `ProspectWorkerService`（server-core.ts:6863-6896，开关 `PROSPECT_WORKER_ENABLED`（缺省启用）/`PROSPECT_QUEUE_REQUIRED`）：内部组装 `ProspectWorker`（prospect-worker-service.ts:14）、`ProspectProviderDispatcher`（:8）、`createAiSearchProvider`/`callAiModelWithWebSearch`（:2-4）、`getProvider`（lead-providers.ts，:5）、可选 `BullMqProspectQueueBackend`（:7）。`synchronize()`（:379）由各 runner 的 `onRunCreated` 回调驱动。
2. `ProspectScheduler`（server-core.ts:6896-6910，`PROSPECT_SCHEDULER_ENABLED` 缺省启用，`PROSPECT_SCHEDULER_POLL_MS` 默认 15s）：按 schedule 生成 run。
3. `ProspectSuperSearchRunner`（:6912-6941，`PROSPECT_SUPER_SEARCH_POLL_MS` 默认 5s）：超搜运行与超时回收（stalled → `prospectWorkerService.requestCancel`）。
4. `ProspectOutreachBatchRunner` / `ProspectOutreachPlanRunner`（server-core.ts:7137/:7152，`PROSPECT_OUTREACH_BATCH_POLL_MS` 10s / `PROSPECT_OUTREACH_PLAN_POLL_MS`）：对外发信执行面（见 4.4）。

### 4.2 数据流（归纳）

- 源头：`routes/lead-finder.ts`（free-search/launch/lfind-tasks，`lead-finder-launch.ts`）与 prospect campaign/strategy → 生成 run → Worker 经 `ProspectProviderDispatcher` 调 lead-providers（`LEAD_PROVIDERS`，server-core.ts:163）与 AI 搜索提供方抓取 → `prospect-website-discovery`/`prospect-ai-website-discovery` 补官网 → 候选写入 `store.websiteOpportunities`。
- **ICP 评分**：`prospect-scorecard.ts`（`refreshProspectScorecard`/`buildProspectScorecard`）被 prospect-deep-mining.ts:10、prospect-identity-bootstrap.ts:3、prospect-outreach-eligibility.ts:1、prospect-qualification-workflow.ts:11、prospect-runs.ts:26、prospect-super-search.ts:33、server-core.ts:238 共 7 处引用——是获客域内最高扇入模块。REST 挂点 `POST /api/prospect-list/:id/qualification/icp`（prospect-list.ts）。
- **去重**：`entity-duplicates.ts`（`entityDuplicateKey`，server-core.ts:1615 引用）+ `prospect-dedupe`（测试存在）+ `/api/duplicates/check`（routes/duplicates.ts；**该路由文件未在 server.ts 注册，端点当前不可达**，见 §1.2 #30）。
- 候选→线索/客户：`prospects/:id/convert-to-lead|convert-to-customer`（routes/prospecting.ts:219/284），走 `prospect-lead-conversion.ts` / `prospect-customer-conversion.ts`（server-core.ts:194-197 引入，channel 常量 `PROSPECT_LEAD_SOURCE_CHANNEL`）。

### 4.3 只读 vs 对外写（客观区分）

- 只读/内部写：provider 抓取、网站探测、身份引导、contact enrichment、ICP 评估——只写本系统 store（websiteOpportunities、prospect* 集合）。
- **对外写**：① 开发信/批次发信链路 `dispatchOutboundEmail`（server-core.ts:1216）→ 真实 SMTP；② ~~WhatsApp/企业微信消息发送（routes/communication.ts）~~（批次4移除）；③ ~~Meta 表单回填 `social.ts`~~（批次2移除）；④ `sendProspectBatchEmail`（server-core.ts:1425）。发信受发件邮箱池轮换与单邮箱日限额保护（server-core.ts:6978-7029）。

---

## 5. 集成体系（backend/src/integrations/，单目录，无 sdk/worker 子目录）

- **控制面**：`IntegrationControlPlaneService`（startServer 启用条件 `validateIntegrationControlPlaneConfig` + REDIS_URL + `INTEGRATION_CREDENTIAL_KEY`，server-core.ts:6782-6825）；`integration-service.ts` 为领域服务；`integration-repository.ts`/`integration-control-repository.ts` 持久化；HTTP 面 `integration-http-routes.ts` 挂 `/api/integrations`（~31 端点：catalog、connectors、connections、oauth、webhooks、tools 审批、calls、usage）。
- **队列**：`integration-queue.ts` `BullMqIntegrationQueueDispatcher`（server-core.ts:6810）。任务回执走 `integration-webhook.ts`（入站 webhook）与 calls/usage 查询端点。
- **凭据加密**：`integration-credential-vault.ts`——AES-GCM，`v1.<iv>.<tag>.<payload>` 格式（:23），主密钥 `INTEGRATION_CREDENTIAL_KEY` 必须 ≥32 字符（:4）。OAuth 事务上下文同样加密落库（integration-service.ts:690-748）。
- **网络白名单**：连接器 manifest 的 `approvedHosts`/`allowedPorts`（connector-catalog.ts:19 默认 `[443]`，空名单为 planned 状态）；字段级出口过滤 `fieldAllowlist`（integration-service.ts:116-118）。另有 `outbound-security.ts`（全局出站校验）与 `provider-http-client.ts`（provider 域）。
- **连接器清单**（connector-catalog.ts，status 照录）：

| code | 名称 | status |
|---|---|---|
| microsoft-365 | Microsoft 365 | active（有 clientId 时）/draft（:170） |
| google-workspace | Google Workspace | active/draft（按配置，:178） |
| odoo | Odoo | **deprecated**（:186） |
| erpnext | ERPNext | active/draft（:194） |
| international-logistics | EasyPost 国际物流 | active（:202） |
| google-drive-trade-docs | Google Drive 贸易单据 | active/draft（:210） |
| wecom | 企业微信 | active（:218） |
| fake-mcp | Fake MCP 测试连接 | active（:231） |
| fake-oauth-mcp | Fake OAuth MCP 测试连接 | active（:256） |

- 本地 Runner：`local-runner-*.ts` 三件套（repository/service/http-routes/types），与 integrations 同目录。

---

## 6. 前端视图 ↔ 模块 ↔ API 映射

- 视图声明：`frontend/index.html` 内 `data-view` 属性（约 57 个去重值：dashboard、leads、pipeline、whatsapp、mail-center、exchange、lead-finder、auto-flow、prospect-list、lead-ads、customers、orders、customer-pool、peers、reminders、suppliers、packaging-plans、plan-growth、memos、todo、ai-agent、approval-center、integration-center、maintenance-center、sales-skill-center、commission、reports、shipments、global-map、tools、sales-distillation、knowledge、kb-training、exam、wecom、daily-reports、agent-skills、ai-config、approval-workflows、cases、competitors、database-maintenance、documents、file-center、logs、leaderboard、member-authorization、member-management、organization-structure、permission-audit、profile、products、role-management、settings、theme、ui-access、customer-pool 等）。
- 有独立模块的视图（frontend/src/modules/*.ts，批次3 后 50 个文件）：agent.ts、ai-engine-settings.ts、auth.ts、customers.ts、customer-detail.ts、deals.ts、exchange.ts、file-center.ts、kb-training.ts、knowledge.ts（批次2 吸收原 wecom.ts 的知识资产辅助函数）、lead-finder.ts、leads.ts、mail-center.ts、orders.ts、outreach.ts、packaging-plans.ts、prospecting.ts、reports.ts、shipments.ts、suppliers.ts、tools.ts、trade-documents.ts、workspace.ts、dashboard.ts、maintenance-center.ts（批次3 休眠：入口注释隐藏，后端已删）等（批次2 移除：social.ts、wecom.ts、lead-ads.ts；批次3 移除：commission.ts、exams.ts、sales-training.ts、sales-skill-center.ts，新增 database-maintenance-core.ts；批次4 移除 whatsapp.ts，其 WhatsApp 联系方式辅助函数 whatAppEntry*/whatsAppWebLink 迁入 customers.ts）
- 共享/无独立模块的视图走 `shared.ts` + prototype-api.ts（如 memos、todo、peers、problems、theme、profile）。
- 顶层特化模块：src/planet.ts、src/prospect-radar.ts、src/customer-map.ts、src/lead-ai-search.ts、src/lead-source-selection.ts、src/mysql-dump-import.ts、src/self-test.ts、src/integrations/（子目录）。
- **导航降级现状（批次0，批次3 部分升级为处置删除）**：批次0 曾注释隐藏 5 个导航入口——whatsapp（即刻沟通）、lead-ads（表单线索）、commission（提成对账）、exam（在线考试）、wecom（企业微信）。批次3 中 commission/exam 导航与视图区块改标"批次3 处置删除"，对应后端路由与前端模块已物理删除；whatsapp 已在批次4 处置（视图区块注释、modules/whatsapp.ts 删除）；lead-ads/wecom 维持批次0/2 状态（视图区块注释隐藏）。
- **批次3 处置**：销售训练/蒸馏/客户守护（后端 3 文件 + routes/agent.ts 12 端点 + 前端 sales-training/sales-skill-center）、提成对账（routes/commission.ts 18 端点 + 前端 commission.ts）、在线考试（knowledge-exams.ts 考试部分 + 前端 exams.ts）已物理删除；maintenance-center（自动维护）与 sales-distillation、sales-skill-center、exam、question-bank、commission 视图区块整块注释（注释标"批次3"）；connector-catalog 移除 odoo 条目。执行记录见 `docs/goodjob-assessment/20-batch3-execution-record.md`。
- **批次2 后续处置**：index.html 中 lead-ads（表单线索）、wecom（企业微信）、platform-operations（平台运营后台）三个视图区块已整块注释隐藏（注释标"批次2"），对应模块文件 frontend/src/modules/{lead-ads,wecom,social}.ts 与后端 routes/{lead-ads,social}.ts 已物理删除；iam.ts 的 `/api/platform/v1/*` 平台运营端点已移除。执行记录见 `docs/goodjob-assessment/18-batch2-execution-record.md`。

---

## 7. 任务 / 队列 / 定时

### 7.1 BullMQ 队列（2 组，Redis）

| 队列 | 名称常量 | 位置 |
|---|---|---|
| 获客执行 + 死信 | `goodjob-prospect-execution-v1` / `goodjob-prospect-dead-letter-v1` | prospect-bullmq-backend.ts:9-10 |
| 集成控制面派发 | BullMqIntegrationQueueDispatcher（默认队列） | integrations/integration-queue.ts，server-core.ts:6810 |

### 7.2 内存轮询 Runner（startServer 装配，无 cron 库；未显式启用即默认开）

| Runner | env 开关/周期 | 职责 |
|---|---|---|
| AgentBackgroundRunner | `AGENT_RUNNER_POLL_MS`（1s） | 推进 Agent 步骤（server-core.ts:6841） |
| ProspectWorkerService | `PROSPECT_WORKER_ENABLED=false` 可关；`PROSPECT_QUEUE_REQUIRED=true` 强制队列 | 获客执行（:6863） |
| ProspectScheduler | `PROSPECT_SCHEDULER_ENABLED=false` 可关；`PROSPECT_SCHEDULER_POLL_MS`（15s） | 生成获客 run（:6896） |
| ProspectSuperSearchRunner | `PROSPECT_SUPER_SEARCH_POLL_MS`（5s） | 超搜运行与超时回收（:6912） |
| OutreachSequenceRunner | `OUTREACH_SEQUENCE_POLL_MS`（5s） | 触达序列步进（:6943） |
| ProspectOutreachBatchRunner | `PROSPECT_OUTREACH_BATCH_POLL_MS`（10s） | 发信批次（:7137） |
| ProspectOutreachPlanRunner | `PROSPECT_OUTREACH_PLAN_POLL_MS` | 发信方案（:7152） |
| AgentTriggerRunner | `AGENT_TRIGGER_POLL_MS` | 触发器轮询（:7169） |
| InboundMailWatcher | `INBOUND_MAIL_ENABLED/POLL_MS` | 收信监听（:7209） |
| mailCenterSync | （随 watcher 条件启动） | 邮件中心同步（:7213） |

### 7.3 setInterval 级调度（server-core.ts 内部函数）

`startReminderRuleScheduler`（:6647，`REMINDER_RULE=false` 可关）、`startResourceEventPruneScheduler`、`startAiEngineRecoveryScheduler`（:2996）、`startOutreachLetterEnrichmentScheduler`（:3770）、`startOutreachSummarySweeper`（:7139）、`startDerivePipeline`（文件派生管道，:7148）。均在 app.listen 后统一启动、优雅停机时统一 stop（server-core.ts:7263-7271/:7296-7307）。

### 7.4 触发器与状态字段

- AgentTrigger 事件类型 7 种（types.ts:136），规则模式 notify/internal/approval（types.ts:137），规则状态 active/paused（types.ts:138）。
- AgentRun 状态：planning/awaiting_confirmation/running/paused/waiting_user/completed/failed/cancelled（types.ts:7）；AgentJobStatus 以 queued/running 起步、failed/dead_letter 可重试（agent-jobs.ts:5-6，完整枚举 types.ts:4021）。

---

## 8. 跨模块引用热点（非测试文件 import 计数，grep 实测）

| 模块 | 被引用文件数 | 说明 |
|---|---|---|
| types.ts | 132 | 全域类型中枢 |
| store.ts（CrmStore/getStore） | 100 | 数据访问统一口 |
| auth.ts | 56 | requireAuth/权限/密码 |
| server-core.ts | 32 | routes/*.ts 与部分服务 |
| ai-agent.ts | 11 | Agent 生态（routes/agent、mysql-store 等） |
| mysql-store.ts | 3 | 仅 server-core、migrate-mysql、测试 |

- `prospect-scorecard.ts` 获客域扇入 7（见 4.2）。
- 批次3 已处置：销售蒸馏/训练/客户守护（sales-distillation.ts、sales-training.ts、customer-maintenance.ts 及其测试、前端 sales-training/sales-skill-center）与提成对账（routes/commission.ts、前端 commission.ts）、在线考试（exam 部分、前端 exams.ts）全部删除；`agent-knowledge.ts` 的 distillationDocuments 已改为恒空兜底；相关表（exam_* 6 张、commission_* 7 张、sales_distillations、sales_training_runs、customer_maintenance_*）保留待批次 5。维护中心前端（maintenance-center.ts）保留为休眠代码（入口注释隐藏）。执行记录见 `docs/goodjob-assessment/20-batch3-execution-record.md`。
- 修改 server-core.ts 时注意：88 条相对导入多为带"保持模块加载顺序与拆分前一致"注释的副作用 import（server-core.ts:160-176），顺序不可随意调整。

---

## 9. 待完善项（后续可补充）

1. **SSE/事件流细节**：`/api/prospect-runs/:id/events/stream`、`/api/agent/plan/stream`、`/api/agent/runs/:id/events`（如有）的推送协议与背压未展开。
2. **前端内部状态管理**：modules/*.ts 之间的互相 import、全局事件总线（如 src/modules/events.ts）与 prototype-api 的缓存/刷新协议未梳理。
3. **crm-events.ts / email-touchpoints.ts** 的领域事件写点清单（哪些写动作触发哪些事件）。
4. **iam/ 目录与 integrations/ 目录内部子模块关系**（approval-*、access-* 与 iam.ts 路由的对应）。
5. **kb-training/、exchange/ 子目录**内部结构。
6. **provider 生态清单**：lead-providers.ts 的 LEAD_PROVIDERS 全量目录与 eu-ted/eurostat-comext/google-places 等 provider 文件的状态。
7. ~~whatsapp-plugin 反代目标进程~~：whatsapp-plugin 已随批次4移除，此待完善项作废。
8. **测试文件（155 个 *-test.ts）与被测模块的映射**未纳入。
9. `agent-runtime-architecture-test.ts`、`agent-api-contracts.ts` 等契约文件的约束内容与运行方式的精确核对。

---

## 更新记录

| 日期 | 触发 commit | 更新范围 | 执行 Agent |
| --- | --- | --- | --- |
| 2026-12-13 | `94e2b70057bfb017e73ee46458c33f2422711769`（冻结批次，2026-12-14） | §1.1 注册数校正：server.ts 实测注册 25 个 `register*Routes` + registerSwagger（原登记 29 与实测不符，26 号 C-11）；§1.2 #30 与 §4.2 标注 duplicates.ts（`registerDuplicateRoutes`）无调用方、未注册，`/api/duplicates/check` 当前不可达 | 文档治理 Agent（general-purpose-1） |
| 2026-12-13 | `fa12919467ceeace719eb3279503c6127c0fd6a2`（批次2） | 路由注册表变化：lead-ads.ts(#13)、social.ts(#15) 标注批次2移除，路由文件 30→28；iam.ts 平台运营端点 `/api/platform/v1/*` 移除；前端视图模块 social/wecom/lead-ads 删除、platform-approvals 移除平台运维层 | 批次2 执行 Agent |
| 2026-12-13 | `1b81049ec87b55cce05357d1f8b89e3972c1ded7`（缺陷修复批） | Agent 操作契约：注册 `POST /api/lead-finder/excel-imports`（filename+contentBase64，补 task.id 完成证据）；runner 三个 CLI 适配器 spawn 统一走 src/cli-spawn.ts（Windows .mjs 包装，调用关系不变） | 主控 |
| 2026-12-13 | `47e8340c843d7dcf524c027d4bc1137ff7a60a6b`（批次3） | 路由注册表：commission.ts(#16)、knowledge-exams.ts(#19) 标注批次3移除，新增 knowledge-governance.ts(#19a, 11 端点)；agent.ts 66→54 端点（移除 customer-maintenance/sales-* 组）；server-core 轮询表移除 CustomerMaintenanceRunner/SalesTrainingRunner；前端模块清单 53→50（移除 commission/exams/sales-training/sales-skill-center，新增 database-maintenance-core.ts）；data-view 视图区块 commission/exam/question-bank/maintenance-center/sales-distillation/sales-skill-center 整块注释（标"批次3"）；agent-api-contracts 移除考试 19 条与提成 11 条契约；Agent 目标域/契约/导航修剪 sales-training、distillation、exam、commission | 批次3 执行 Agent |
| 2026-12-13 | `5df99140f3ec2737caaa2956859a58e3c7ab02a4`（批次4） | 路由注册表：communication.ts(#1, 28 端点) 标注批次4删除，server.ts 注册 30→29；server-core 移除通信反代/静态直 serve/communicationRequest 链与 sendWhatsApp、getCommunicationInbox 执行器及对应 Agent 工具（outreach.send_whatsapp、communication.get_inbox）；agent-api-contracts 移除 whatsapp 6 条与 wecom 3 条契约；触达序列运行器收敛为 email 渠道；前端 modules 50→49（移除 whatsapp.ts，联系方式辅助函数迁入 customers.ts）、#whatsapp 视图区块注释包裹、crm.spec whatsapp 视图用例停用；kb-training 启用清单推送通道与 kb-knowledge-base-service pushToPlugin 分支移除 | 批次4 执行 Agent |
| 2026-12-13 | `4e8076cbd24965b8eb6c7c11c3b1e7c4914763eb`（A/B/D 首轮交付） | §1.2 端点计数 CLI 校正：repo-index-cli.mjs 首跑校出 5 处漂移——agent.ts 54→49、iam.ts ~39→45（近似值改精确值）、knowledge-governance.ts 11→13、prospect-list.ts 30→29、tools.ts 29→28；§3 routes/agent.ts 同步 54→49；逐文件合计 584→585。校正后 `node scripts/repo-index-cli.mjs check` 全绿（exit 0） | 主控（依据线D CLI 校验证据） |
