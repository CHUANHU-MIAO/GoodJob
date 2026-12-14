# GoodJob 仓库结构索引

- **版本**: v1.0
- **捕捉 SHA**: `21d66b89534b959b3a657339adf18fe40b7c67d7`（完整 40 位，已 `git rev-parse HEAD` 复核一致）
- **捕捉日期**: 2026-12-13
- **范围**: GoodJob（金方砖 AI OPC 项目二次开发基线）仓库的客观结构快照。本文件记录**当前代码的真实状态**，不代表 V0.5 目标架构；文中所有"未发现"结论均为扫描时的客观结果，而非推断。
- **纪律**: 只读索引，除本文件外未修改任何文件。

---

## 1. 仓库总览

npm workspaces（根 `package.json`，name: `goodjob-crm`，version 0.1.0，license Apache-2.0）：

| Workspace | package.json name | 职责（归纳自代码与 package.json） |
|---|---|---|
| `backend` | `goodjob-crm-backend` | CRM 后端 API（Express + MySQL），业务域路由 `backend/src/routes/*.ts`，数据层 `mysql-store.ts`，AI Agent 运行时 `ai-agent.ts` 等 |
| `frontend` | `goodjob-crm-frontend` | React + Vite 前端 SPA；主 UI 在单文件 `frontend/index.html`，逻辑模块在 `frontend/src/modules/` |
| `integration-worker` | `goodjob-crm-integration-worker` | 外部集成执行 Worker（BullMQ 队列消费），含连接器驱动（`integration-worker/src/drivers/`，9 个驱动）、MCP 客户端、OAuth 客户端 |
| `integration-sdk` | `@goodjob/integration-connector-sdk` | 连接器驱动 SDK（manifest 契约与合规校验，仅 4 个源文件） |
| `goodjob-runner` | `@goodjob/local-runner` | 本地执行桥（description: "GoodJob CRM local execution bridge"），含 browser-service、codex/muse/workbuddy adapter、Playwright MCP 依赖 |

非 workspace 目录：

| 目录 | 职责 | 证据 |
|---|---|---|
| ~~`whatsapp-plugin`~~ | **批次4 已整体移除**（GPL-3.0 链，21号评估4.1批准；tag `pre-governance-batch4` 可恢复历史版本） | 原 `whatsapp-plugin/package.json`（git 历史） |
| `deploy/docker-compose` | Docker 部署编排（mysql/postgres/backend/gateway 服务 + 备份/恢复/回滚脚本；批次4 移除 communication/communication-migrate 服务定义） | `deploy/docker-compose/compose.yml` |
| `scripts` | 跨环境启动器（profile/env 包装）、Windows 打包与诊断（`scripts/windows/*.ps1`）、打包模板（`scripts/packaging/`） | `scripts/` 目录 |
| `agent-skills` | Agent 技能文档集：consultation、customer-lifecycle、development-email、maintenance、outreach、prospecting、system-overview、trade-documents | `agent-skills/` 目录 |
| `agent-knowledge` | Agent 知识 JSON（00-system-contract、10-customers、11-customer-pool、20-leads、30-prospecting、40-development-email、50-communication、60-background-research、70-navigation、80-operation-contract） | `agent-knowledge/` 目录 |
| `docs` | 项目文档（goodjob-assessment、repo-index），见 §7 | `docs/` 目录 |

---

## 2. 目录树与模块说明

### 2.1 backend/src（421 个 .ts，其中 173 个为 `*-test.ts`）

子目录（5 个）：

| 目录 | 内容 |
|---|---|
| `backend/src/routes/` | 26 个路由文件（批次2 移除 lead-ads.ts、social.ts；批次3 移除 commission.ts、knowledge-exams.ts，新增 knowledge-governance.ts；批次4 移除 communication.ts）：agent、ai-engine、auth、customers、deals、duplicates、exchange、files、iam、kb、knowledge-governance、lead-finder、leads、mail、notify、orders、organizations、outreach、packaging-plans、prospect-list、prospecting、reports、system、tools、trade-documents、workspace |
| `backend/src/iam/` | IAM 权限体系：iam-foundation、iam-capabilities、iam-authorization-engine、custom-role、approval-graph/approval-service、platform-mfa（单企业 MFA 保留；批次2 移除 platform-operations-service.ts 与 iam-business-tenant-migration.ts） |
| `backend/src/integrations/` | 集成平台：integration-service/repository/webhook/oauth/queue/credential-vault/mysql-schema（21 张 `integration_*` 表）、local-runner-*、connector-catalog |
| `backend/src/kb-training/` | 知识库训练：kb-knowledge-base-service、kb-source-extract、kb-training-service/prompt/repository、pdf-ocr |
| `backend/src/exchange/` | 汇率 exchange-repository |

顶层按功能域归类（抽样归纳，非穷举）：

- **核心枢纽**（单列见下）
- **AI / Agent**：ai-agent、ai-model-runtime、ai-engine-{settings,prompts,jobs,service}、ai-search-provider、ai-web-search-policy、ai-http-security、agent-{goal,turn-decision,jobs,memory,knowledge,skills,triggers,mission-state,mission-verifier,recovery,workflow,benchmark,api-contracts,api-policy,internal-http,intent-corpus,model-governance,job-security}
- **搜客 / Prospect**：prospect-*（约 50 个文件：campaigns、runs、scheduler、worker、super-search、deep-mining、execution-kernel、qualification、outreach-batch/plan、coverage-memory、identity-bootstrap、lead-conversion、provider-dispatcher、queue-coordinator 等）
- **数据提供方 Provider**：un-comtrade-provider、us-census-trade-provider、sec-edgar-provider、eurostat-comext-provider、world-bank-procurement-provider、uk-contracts-finder-provider、eu-ted-provider、google-places-provider、public-company/procurement-providers、wikidata-website-provider、provider-{catalog,contract,runtime,http-client,response-cache,request-logging,network-security}
- **邮件 / 沟通**：mail-center、inbound-mail-watcher、email-tracking、outbound-security、sender-mailbox、sent-folder-archive、development-email-{skill,reply-stats}、outreach-{sequences,email-sequencer,journey,send-summary}、email-touchpoints、wecom-push（保留：消息推送中心，被 inbound-mail-watcher/mail/outreach/notify 引用；批次4 移除 wecom-command-gateway.ts、wecom-command-gateway-test.ts、wecom-command-http-test.ts、whatsapp-service.ts、whatsapp-followup-sync.ts）
- **客户 / 线索**：customers 相关（customer-intake-parse、customer-intelligence、customer-public-pool；批次3 移除 customer-maintenance）、lead-{assignment,finder-launch,ads-ingress,providers,source-selection 前端}、leads 系列、organization-{relations,strong-identity,identity-conflict-review}
- **交易 / 单证**：trade-document-{ocr,import,recognition-template}、order-service、shipment-ocr、customs-export、exchange-rates、quote-history、packaging-plan-repository、tracking-provider
- **文件 / 文档**：file-{storage,derive,share,bundle}、excel-preview、office-document-text、business-card-ocr、advanced-document-templates
- **市场情报**：market-{analysis-runs,opportunity-facts,opportunity-list,trade-observations}、trade-observation-list、website-{probe,contact-ai}、prospect-ai-website-discovery
- **知识 / 培训**：knowledge-governance、resource-hub、kb-training（子目录）；批次3 移除 sales-training、sales-distillation、sales-playbook-grade、exam-system
- **数据 / 基建**：mysql-store、store、mysql-data-import、mysql-binlog-guard、database-{backup,profile,maintenance-mysql}、db-clock、data、types、migrate-mysql、database-profile-test
- **系统 / 安全**：auth、authorization、access-control-overview、credential-security、security、auto-updater、deploy-config、runtime-env、swagger、json-settings、app-settings、provision-beta-admins

核心枢纽文件（行数为 `wc -l` 实测）：

| 文件 | 行数 | 职责 |
|---|---|---|
| `backend/src/server.ts` | 122 | API 入口；导入 server-core 的 app/startServer，按原顺序注册 **26 个** `register*Routes`（routes/*.ts 共 26 文件，`duplicates.ts` 导出 `registerDuplicateRoutes` 但 server.ts **无注册调用**，2026-12-13 实测校正，原登记 29 有误；2026-12-14 新增 `opc/n8n-adapter-routes.ts` 的 `registerN8nAdapterRoutes`——T13 回调端点 `POST /api/n8n/callbacks`，默认关闭，`N8N_ADAPTER_ENABLED !== "true"` 时不注册任何路由）+ registerSwagger |
| `backend/src/server-core.ts` | 7,667 | 共享内核：Express 应用实例、全局中间件/权限闸、跨模块共享辅助函数与运行时状态（头部注释自述） |
| `backend/src/server-network.ts` | 13 | 网络启动辅助（极薄） |
| `backend/src/store.ts` | 673 | 数据存储门面（CRM_STORE 切换，mysql 路径委托 mysql-store） |
| `backend/src/mysql-store.ts` | 15,841 | MySQL 数据层主力：全部表读写 + `migrateMysqlSchema()` 增量迁移 |
| `backend/src/types.ts` | 5,110 | 共享类型定义 |
| `backend/src/ai-agent.ts` | 3,412 | Agent 执行运行时：AgentBackgroundRunner、createAgentPlan、AgentExecutionRuntime |
| `backend/src/migrate-mysql.ts` | 11 | 迁移 CLI 入口，调用 mysql-store 的 migrateMysqlSchema |

**路由总数**：`grep -r "app.(get|post|put|delete|patch)(" backend/src` = **707 条**（GET 238 / POST 344 / PATCH 59 / PUT 16 / DELETE 45，其余 5 条在 server-core/server/server-network 顶层）。

### 2.2 frontend

- `frontend/index.html`：**38,660 行**的单文件主 UI（HTML+内联 CSS/JS），前端主界面载体。
- `frontend/src/modules/`：**56 个模块**，合计 63,229 行。按 data-view 域分组：
  - **数据/看板**：dashboard(1,828)、insights、reports、models(3,761)、events、logs、navigation、shared、ui、date-time-picker、ec-charts
  - **客户/线索**：customers、customer-detail(1,548)、customer-intake、leads、lead-sources、lead-finder(3,159)、suppliers、contacts 相关（批次2 移除 lead-ads）
  - **搜客**：prospecting(3,812)、prospect-radar（src 根）、lead-ai-search（src 根）、auto-flow(4,932)
  - **沟通**：mail-center(4,105)、notify-wecom、development-email、outreach(2,183)、maintenance-center（批次2 移除 wecom、social 视图模块；批次4 移除 whatsapp 模块，其 WhatsApp 联系方式辅助函数迁入 customers.ts）
  - **交易**：deals(1,941)、orders(2,335)、trade-documents(4,374)、container-load、shipments、packaging-plans、exchange、products（批次3 移除 commission）
  - **知识/培训**：kb-training(2,219)、knowledge（批次3 移除 exams、sales-training、sales-skill-center）
  - **系统**：auth、access-control、profile、platform-approvals、plan-tasks、workspace(1,693)、file-center、database-maintenance、collaboration、tools、ai-engine-settings、agent(1,884)、integration 相关
- `frontend/src/` 根文件：customer-map.ts、planet.ts、prospect-radar.ts、lead-ai-search.ts、lead-source-selection.ts、mysql-dump-import.ts、prototype-api.ts、self-test.ts、integrations/（integration-center、local-runner-center、integration-api）
- `frontend/tests/`：5 个 Playwright e2e spec；`playwright.config.ts`、`vite.config.ts`。

---

## 3. 入口与启动链

- 根 `package.json` 关键 scripts：
  - `dev` → `app:dev` → `scripts/run-with-profile.mjs development npm run dev:services`
  - `dev:services` = concurrently 同时跑 backend(`dev:mysql`)、frontend(`vite --port 5188`)（批次4 移除 whatsapp-plugin dev 链）
  - `build` 链：integration-sdk → backend → frontend → integration-worker → goodjob-runner（顺序构建；批次4 移除 whatsapp-plugin 段）
  - `test`：各 workspace test 依序执行；`test:mysql` 走 `scripts/run-with-profile.mjs test`
  - `db:migrate:dev` / `db:migrate:personal` → backend `db:migrate:mysql`（`tsx src/migrate-mysql.ts`）
- 后端启动入口：`backend/src/server.ts`（dev: `tsx watch src/server.ts`；prod: `node dist/server.js`）；Worker 入口：`backend/src/prospect-worker-entry.ts`（`dev:worker`/`start:worker`）。
- 前端构建入口：`frontend/package.json` `build` = `tsc -b && vite build`；dev = vite 5188。
- 部署入口：
  - `deploy-ubuntu.sh`（根，690 行）— Ubuntu 一键部署
  - `update-docker.sh`（根，4 行，轻量包装）
  - `deploy/docker-compose/`：install-docker-ubuntu.sh、configure.sh、manage.sh、backup.sh、restore.sh、rollback.sh、Dockerfile.{backend,gateway}、nginx.conf（批次4 删除 Dockerfile.communication，nginx.conf 移除 /whatsapp-plugin/* location）、baota-nginx.include.conf、DOCKER-BAOTA-INSTALL.md
  - Windows 打包：`scripts/windows/`（Start/Stop/Update/Update-GoodJob.ps1 等）、`scripts/build-windows-portable.sh`、`scripts/packaging/`

---

## 4. 配置文件

### 4.1 根 `.env.example`（126 行，按前缀分组）

- **存储/库**：`CRM_STORE`、`APP_DATABASE_PROFILE`、`DATABASE_URL`、`MYSQL_*`（测试管理连接、本地备份开关/目录/保留天数）
- **安全密钥**：`JWT_SECRET`、`PLATFORM_MFA_ENCRYPTION_KEY`、`PROVIDER_CREDENTIAL_KEY`、`AGENT_JOB_ENCRYPTION_KEY`、`*_CURSOR_SECRET`/`*_IDEMPOTENCY_SECRET`（TRADE_OBSERVATION、MARKET_OPPORTUNITY、PROSPECT_RUN、PROSPECT_EXECUTION_CLAIM）、`ORGANIZATION_IDENTITY_MASTER_SECRET`、`PROSPECT_SOURCE_RAW_ENVELOPE_SECRET`、`PROSPECT_COVERAGE_MASTER_SECRET`
- **官网询盘 HMAC**：`GOODJOB_WEBSITE_LEADS_*`（KEY_ID/SECRET/OWNER_ID/轮换）
- **搜客 Worker/调度**：`PROSPECT_WORKER_*`、`PROSPECT_QUEUE_*`、`REDIS_URL`、`AI_SEARCH_TIMEOUT_MS`
- **网站探测**：`WEBSITE_PROBE_*`、`AUTO_WEBSITE_PROBE_*`（注释注明 AUTO_WEBSITE_PROBE_ENABLED/LIMIT 当前 backend/src 未实际读取，属历史遗留）
- **集成**：`INTEGRATION_*`（开关、凭证密钥、OAuth Microsoft/Google、ERPNext）
- **邮件收发**：`INBOUND_MAIL_*`、`EMAIL_TRACKING_*`、`OUTBOUND_EMAIL_*`（信誉限额）、`EMAIL_DKIM_SELECTORS`、`MAIL_CENTER_BODY_LIMIT`
- **初始管理员/会话**：`INITIAL_ADMIN_*`、`SESSION_COOKIE_SECURE`、`CORS_ORIGINS`、`ENABLE_API_DOCS`、`LOCAL_RUNNER_PAIRING_TTL_MINUTES`
- **WhatsApp**：`WHATSAPP_ENABLE_WEB_SCAN`（默认 false）、`WHATSAPP_OFFICIAL_ONLY`（默认 true）
- **Twilio**：`TWILIO_*`

### 4.2 `deploy/docker-compose/deploy.env.example`

部署公开配置：`COMPOSE_PROJECT_NAME`、`GOODJOB_SHARED_DIR`、`DOMAIN/PUBLIC_*`、`GOODJOB_HTTP_PORT`、镜像模式 `GOODJOB_IMAGE_MODE=registry` + 镜像地址（backend/gateway，阿里云 ACR 中国香港区域；批次4 移除 communication 镜像）、`MYSQL_*`、`GOODJOB_BACKUP_RETENTION_COUNT`、资源限额 `*_MEMORY_LIMIT`/`*_CPU_LIMIT`。

### 4.3 compose 服务清单（`deploy/docker-compose/compose.yml`，批次 0 后客观状态）

| 服务 | profile 状态 |
|---|---|
| mysql | 常驻（无 profile） |
| postgres | `legacy-migration`（仅历史迁移） |
| backend-migrate | `tools` |
| ~~communication-migrate~~ | **批次4 服务定义已物理删除**（批次0 仅 profile 隔离；21号评估4.1/4.3批准整体退出） |
| backend | 常驻 |
| ~~communication~~ | **批次4 服务定义已物理删除**（批次0 仅 profile 隔离；21号评估4.1/4.3批准整体退出） |
| gateway | 常驻 |
| secrets/volumes | mysql_password、mysql_root_password、postgres_password、initial_admin_password、admin_credentials、crm_runtime_env 等（批次4 移除 communication_session_key secret 与 communication_media 卷） |

---

## 5. 数据库模型与迁移

- **迁移方式**：无独立迁移文件目录；采用**代码内增量迁移**——`backend/src/migrate-mysql.ts`（11 行 CLI）→ `mysql-store.ts` 的 `migrateMysqlSchema()`；基线 DDL 在 `backend/schema.mysql.sql`（132 张 `CREATE TABLE`）；集成域 21 张表在 `backend/src/integrations/integration-mysql-schema.ts`。另有 `backend/update-db.mjs`、`backend/schema.mysql.sql` 同目录维护。
- **ORM/客户端**：无 ORM，直接使用 `mysql2` 连接池，SQL 手写于 `mysql-store.ts`（15,841 行）。
- **主要表清单（按功能域分组，共约 163 张）**：
  - 用户/组织（schema.mysql.sql）：users、teams、roles、permissions、role_permission_bindings、member_role_assignments、member_permission_grants、organization_*（13 张：units、memberships、identity_*、conflict_*、source_bindings 等）、tenants、tenant_*
  - CRM 业务：customers、leads、lead_activities、lead_source_configs/events、deals、customer_activities、competitors、company_profiles、todos、reminders、memos、monthly_sales_records、sales_record_audits、quote_history
  - IAM/审批/平台：approval_*（6 张）、authorization_*、platform_*（8 张：operators、mfa_*、audit_events 等）
  - 搜客 prospect_*：约 30 张（campaigns、runs、search_runs、super_search_missions、strategies、execution_*（6 张）、provider_request_*（6 张）、source_raw_*（3 张）、qualification_facts、coverage_* 等）
  - AI/Agent：agent_jobs、agent_job_idempotency_aliases、ai_model_configs、ocr_jobs
  - 集成 integration_*：21 张（connectors、connections、credentials、auth_transactions、tool_snapshots/grants/calls、policies、approvals 等 + local-runner 相关）
  - 单证/订单：trade_documents、trade_document_import_analyses、import_export_jobs
  - 知识/考试：knowledge_assets、knowledge_vocabulary、skill_resources、case_studies、problems；exams 系列（6 张）表保留，批次 5 处理（批次3 已移除对应代码）
  - 市场/机会：market_trade_observations、website_opportunities、wecom_messages
  - Provider：provider_catalog、provider_connections、provider_request_logs
  - OPC（opc_ 前缀，34 号 D-1~D-11 建表批次）：opc_agent_registry、opc_agent_config_version、opc_agent_dispatch、opc_agent_dispatch_audit、opc_agent_escalation、opc_n8n_engine_link、opc_n8n_observed_mirror、opc_monitor_reconciliation、opc_monitor_event_log、opc_mission_terminal_event（10 张，全逻辑关联无物理 FK）；另有 agent_model_calls 4 列增列（usage_source/total_tokens/agent_id/mission_id）
- **备份脚本**：`deploy/docker-compose/backup.sh`、`restore.sh`、`rollback.sh`；应用内备份逻辑 `backend/src/database-backup.ts`；备份保留配置 `MYSQL_LOCAL_BACKUP_*`、`GOODJOB_BACKUP_RETENTION_COUNT`。

---

## 6. 第三方依赖及版本

- **根 package.json**：dependencies `html-to-image ^1.11.13`、`imapflow ^1.6.5`、`mailparser ^3.9.14`；devDependencies `concurrently ^9.2.1`。
- **backend**：express ^4.19.2、mysql2 ^3.22.5、bullmq ^5.80.3、zod、helmet、cors、express-rate-limit、jsonwebtoken、nodemailer、swagger-ui-express、pdf-lib（批次4 移除 whatsapp-web.js、twilio 依赖）、pdfjs-dist、xlsx-js-style、qrcode、cheerio、archiver、ajv、tldts 等（27 项）；TypeScript ^5.7.2（tsx 运行）。
- **frontend**：react ^19.0.0、react-dom、vite ^6.0.7、three ^0.185.1、echarts ^6.1.0、globe.gl、d3-geo、topojson-client、world-atlas、xlsx、jspdf、html2canvas、i18n-iso-countries、flag-icons；测试 @playwright/test。
- **integration-worker**：@modelcontextprotocol/client、bullmq、mysql2、ajv、zod。
- **goodjob-runner**：@playwright/mcp。
- ~~**whatsapp-plugin**~~：**批次4 已整体移除**（原依赖 @whiskeysockets/baileys 7.0.0-rc13、libsignal 6.0.0（GPL-3.0）等，license GPL-3.0-only；目录与自身 package-lock 一并删除，历史版本见 tag `pre-governance-batch4`）。主仓 Apache-2.0（根 package.json `license: "Apache-2.0"`）。
- **许可证文件清单**：根目录 `LICENSE`（Apache-2.0）、`NOTICE`、`THIRD_PARTY_NOTICES.md`、`LICENSES/`（Apache-2.0.txt、GPL-3.0-only.txt、LGPL-3.0-or-later.txt、MIT.txt）；`whatsapp-plugin/` 下同样有 LICENSE（GPLv3）、LICENSES/、THIRD_PARTY_NOTICES.md。

---

## 7. 文档资产

**docs/goodjob-assessment/**（现存 3 份）：
- `13-a2-retention-quality-verification.md` — A2 留存质量验证
- `14-build-baseline-report-2026-12-13.md` — 构建基线报告（2026-12-13）
- `15-batch0-execution-record-2026-12-13.md` — 批次 0 执行记录（含 communication 隔离说明）

**docs/repo-index/**（捕捉时已有）：
- `00-index-charter.md` — 索引章程
- `03-semantic-retrieval-plan.md` — 语义检索计划
- `01-repo-structure.md` — 本文件（新建）

注：任务提示中提到的 11、12 号文档实际位于**仓库根目录**：`11-module-retention-execution-list.md`、`12-module-governance-execution-checklist.md`；另有根目录 `金方砖_AI_OPC_开发总计划_V0.5.md`、`AGENTS.md`、`README.md`、`AUTHORS.md`、`test-scan-ui.html`、`whatsapp-diagnostic.html`。docs/repo-index/ 下未发现 02 号文档。

---

## 8. 待建项确认（扫描时间：2026-12-13，HEAD 21d66b8）

以下按实际扫描结果记录（`find backend/src -iname` + `grep -ril`）：

| 待建项 | 结论 |
|---|---|
| `backend/src/opc/` 目录 | **未发现** |
| agent-registry（文件名匹配） | **未发现**（现有的是 integration-worker 的 `connector-driver-registry.ts`，属于集成连接器，非 V0.5 Agent Registry） |
| supervisor | **未发现** |
| monitor（文件名匹配） | **未发现** |
| cost-ledger / CostLedger / costLedger（标识符全文检索） | **未发现** |
| `opc_*` 标识符 | **未发现** |

结论：截至该 SHA，V0.5 计划中的金方砖 AI OPC 专属模块（Agent Registry、Supervisor、Monitor、Cost Ledger、opc_* 命名空间）在 backend/src 中**均不存在**。当前代码中语义最接近的既有机制是：`agent-triggers.ts`（AgentTriggerRunner）、`prospect-scheduler.ts`、`prospect-provider-request-ledger.ts`（provider 请求台账，非成本台账）、`ai-engine-jobs.ts`——这些是既有 GoodJob 设施，**不是** V0.5 待建项的实现。

---

## 9. 待完善项

1. **compose.yml 全文精读**：仅核对了服务名与 profile 字段，健康检查、依赖关系、网关路由细节未逐行展开。
2. **mysql-store.ts 迁移机制细节**：`migrateMysqlSchema()` 的版本号/幂等策略未深入（单文件 15,666 行，仅统计规模与入口）。
3. **frontend/index.html（38,660 行）内部结构**：未拆解内联 JS 的 data-view 清单与模块挂载方式，仅统计规模。
4. ~~whatsapp-plugin server/web 内部~~：该目录已随批次4移除，此待完善项作废。
5. **agent-skills / agent-knowledge 内容质量**：仅列文件名，未评估内容与 backend 加载逻辑（`agent-skills.ts`、`agent-knowledge.ts`）的对应关系。
6. **路由 707 条的逐域分布**：未按 routes/*.ts 文件分别统计每文件路由数。
7. **docs/repo-index/02 号文档缺失**：任务提示提及 00–02，实际仅有 00 与 03；02 是否计划中/已被合并，需主 Agent 确认。
8. **deploy-ubuntu.sh（690 行）流程**：未逐步骤摘要。
9. **测试规模**：backend 有 173 个 *-test.ts，`npm test` 为巨型串联命令（单个 script 行内约 100 项），未统计测试断言总数。

---

## 更新记录

| 日期 | 触发 commit | 更新范围 | 执行 Agent |
| --- | --- | --- | --- |
| 2026-12-13 | `94e2b70057bfb017e73ee46458c33f2422711769`（冻结批次，2026-12-14） | §2.1 server.ts 条目注册数校正：实测 server.ts 注册 25 个 `register*Routes` + registerSwagger（逐行 grep 核实），routes/ 26 文件中 `duplicates.ts`（`registerDuplicateRoutes`）无调用方、未注册，`/api/duplicates/check` 端点当前不可达；原登记"29 个注册"与实测不符（26 号 C-11） | 文档治理 Agent（general-purpose-1） |
| 2026-12-13 | `fa12919467ceeace719eb3279503c6127c0fd6a2`（批次2） | 批次2 移除 SaaS/租户专属与社交运营入口：routes/lead-ads.ts、routes/social.ts、lead-ads-ingress 系列、iam/platform-operations-service.ts、iam-business-tenant-migration.ts、frontend modules social/wecom/lead-ads；routes 目录 30→28 个文件；platform-approvals.ts 移除平台运维层 | 批次2 执行 Agent |
| 2026-12-13 | `1b81049ec87b55cce05357d1f8b89e3972c1ded7`（缺陷修复批） | goodjob-runner 新增 src/cli-spawn.ts（Windows .mjs/.js/.cjs spawn 包装）；browser-service.ts Windows 检测列表补充 Edge/LOCALAPPDATA Chrome；goodjob-runner、integration-worker 测试脚本改用 run-with-env.mjs；跨平台兼容修复详见 14 号报告 §8 | 主控 |
| 2026-12-13 | `47e8340c843d7dcf524c027d4bc1137ff7a60a6b`（批次3） | 批次3 处置：routes 目录 28→27（移除 commission.ts、knowledge-exams.ts，新增 knowledge-governance.ts 由后者 11 个 `/api/knowledge/*` 端点逐字迁入）；移除后端 sales-distillation.ts、sales-training.ts、customer-maintenance.ts 及 3 个测试、exam-system-test.ts；server-core 移除 CustomerMaintenanceRunner/SalesTrainingRunner 装配与考试 helper；iam-foundation 移除 commission.read/commission.manage 权限码；connector-catalog 移除 odoo 条目；前端移除 modules commission/exams/sales-training/sales-skill-center（新增 database-maintenance-core.ts 承接 exams.ts 被复用工具），modules 53→50 | 批次3 执行 Agent |
| 2026-12-13 | `5df99140f3ec2737caaa2956859a58e3c7ab02a4`（批次4） | 批次4 处置：routes 目录 27→26（移除 communication.ts，28 端点）；移除 whatsapp-plugin/ 整目录（118 文件，GPL-3.0 链）、backend whatsapp-service.ts / whatsapp-followup-sync.ts(+test) / wecom-command-gateway.ts(+2 test)、server-core 通信反代与静态直 serve / twilio 初始化 / sendWhatsApp / getCommunicationInbox / communicationRequest 执行器；backend 依赖移除 whatsapp-web.js、twilio；compose 移除 communication/communication-migrate 服务定义、Dockerfile.communication、nginx /whatsapp-plugin/* location、部署脚本 whatsapp-plugin 段；前端移除 modules/whatsapp.ts（WhatsApp 联系方式辅助函数迁入 customers.ts），index.html #whatsapp 视图区块注释包裹；store/types 层 whatsapp_*/wecom_* 表结构与类型保留待批次5 | 批次4 执行 Agent |
| 2026-12-14 | （本次提交，T13 运行时实现） | T13 n8n 适配层运行时落地：新增 `backend/src/opc/n8n-adapter.ts`（签名校验/幂等/关联解析/风险分级/观测镜像，memory+MySQL 双实现）、`n8n-api-client.ts`（triggerWorkflow/getExecution/cancelExecution + 29 号 §1.4 错误分类）、`n8n-adapter-routes.ts`（`POST /api/n8n/callbacks`，默认关闭）、`n8n-adapter-test.ts`（27 项全绿）；server.ts 注册数 25→26；server-core `jsonBodyOptions.verify` 增 `/api/n8n/callbacks` rawBody 捕获。routes/ 端点基线 585 不变（新端点位于 opc/ 目录，不在 routes/ 统计范围） | T13 执行 Agent |
