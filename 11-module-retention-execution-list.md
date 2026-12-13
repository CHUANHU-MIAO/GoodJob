# 11 模块保留、暂缓、删除执行清单（审阅修订版 · 冻结）

> 本文件是对 `10-module-dependency-inventory.md`（基于 V0.2）和本文档 V0.3 版的**审阅修订版**，已吸收项目负责人审阅意见的六项修订，作为后续改造的**执行依据**。
>
> - 依据：《金方砖 AI OPC 跨境 B2B 智能工作流平台——开发总计划 V0.4》（在 V0.3 基础上补充长期产品原则）及项目负责人审阅意见（六项）。
> - 技术基线：GoodJob 3.6.1，提交 `23b744551c52625e1dbc9e71b782f94de8c199eb`。
> - 上游尽调：`docs/goodjob-assessment/01`–`08`、合并版完整报告、`10-module-dependency-inventory.md`。
> - 本轮任务边界：**只做清单修订，不执行删除**，不修改源码、配置、数据库，不执行实际裁剪。
> - 清单中的“删除”一律指**审批后的执行对象**，不是已执行操作。
> - 配套文件：`12-module-governance-execution-checklist.md`（供开发 Agent 按批次执行）。

---

## 0. 判定口径与硬约束（V0.4）

修订后采用六类判定：

| 判定 | 标准 |
| --- | --- |
| **保留** | 明确支持比赛工作流、单客户本地化交付、工程基线或通用外贸业务；有可复用路径。 |
| **保留（需质量验证）** | V0.4 明确保留，但现有实现存在构建/性能/维护疑点，须先核验代码完整性、依赖、构建测试与可部署性；**保留不等于跳过验证**。 |
| **保留并扩展** | V0.4 指定为需要新增或补齐的 OPC 能力，以独立模块/路由/页面实现。 |
| **暂缓** | 当前阶段不启用，代码与数据保留，部署或导航不启用；后续按业务验证结果再评估。 |
| **专项评估后处置** | 与核心外贸流程无关，但存在依赖耦合；先评估、形成处置决定、解耦、验证、备份，再按批准结果归档或删除。 |
| **明确排除** | V0.4 明文排除的产品方向，纳入移除范围；GPL 风险不得以“关闭部署”替代处置。 |

### 0.1 开发 Agent 不得自行扩大删除范围（审阅特别强调）

> **以后开发 Agent 不能自行扩大删除范围。清单里明确保留的模块，即使首期不用，也不能为了简化代码而擅自删除；明确排除的模块，也必须按依赖检查和回滚流程处理。**

这条是硬约束，适用于 WorkBuddy、Codex、Claude Code、dsh 等所有参与开发的 Agent：

- 不得删除 A1 / A2 / A3 中任何明确保留或保留并扩展的模块、代码、表或依赖声明。
- 不得以“简化”“清理”“无用”“构建报错”为由，绕过本清单的判定直接删除。
- 明确排除或专项评估的模块，必须按第 7 节批次流程和第 8 节依赖检查清单执行，并保留回滚路径。
- 任何超出本清单的删除建议，必须先提交项目负责人审批，不得自行执行。

### 0.2 V0.4 原文边界（用于裁定争议项）

> 删除前必须完成依赖分析，检查路由、服务、数据库表、定时任务、配置、前端引用、测试和构建脚本；按批次删除并验证。数据库清理最后进行。不得仅因界面暂时不用就直接删除后端依赖或数据库对象。

> 对物流/包装/集装箱、Globe、知识库和训练模块，分别核验代码完整性、依赖关系、构建测试状态及可部署性；“保留”不等于跳过质量验证。

### 0.3 长期产品原则（新增，贯穿整个开发周期）

> **业务能力可以按阶段启用，但产品架构不能被比赛临时需求绑架。**

- 比赛期间重点使用：产品资料、市场研究、客户开发、询盘处理、报价和跟进。
- 比赛结束后：可以启用物流、包装、集装箱、订单管理等更多业务能力。
- 面向其他企业交付时：通过配置、知识库、Skills 和独立部署适配客户业务。
- 不同客户独立部署：数据、密钥、知识库和运行记录相互隔离。
- 不建设 SaaS 多租户平台。

---

## 1. V0.2 → V0.4 对照修订表

“修订性质”列标明结论的反转、升级与审阅新增项。

| # | 模块/能力 | V0.2 判定 | V0.4 最终判定 | 修订性质 | 依据与代码证据 |
| --- | --- | --- | --- | --- | --- |
| 1 | 物流、包装、集装箱、订单业务模块 | 暂缓 + 删除候选 | **保留（分阶段启用；业务工具 ≠ 实际履约）** | **边界反转 + 审阅补强** | §3.3“不因当前尚未跑通金方砖自身货代/海外仓路径而删除”；§4.3“保留但分阶段启用”。证据：`routes/packaging-plans.ts`、`packaging-plan-repository.ts`、`customs-export.ts`、`shipment-ocr.ts`、`tracking-provider.ts`、`frontend/modules/packaging-plans.ts`、`shipments.ts`、`container-load.ts`、`data-view="packaging-plans"/"shipments"`。**审阅补充边界见 §2 A2 物流行** |
| 2 | Globe / 3D 地球可视化 | 删除候选 | **保留（对外展示 + 业务分析双用途）** | **边界反转 + 审阅补强** | §3.3“不得仅因暂非首期刚需而直接删除”；§8“包装为可选展示/分析模块”。证据：`frontend/src/planet.ts`、`customer-map.ts`、`prospect-radar.ts`、`data-view="global-map"`；构建缺口见 `06-test-and-deployment.md`。**审阅补充双方向见 §2 A2 Globe 行** |
| 3 | 企业知识库 / Agent Knowledge / 知识治理 / 训练 | 知识训练暂缓 | **保留并扩展，形成独立产品模块（四类子模块）** | **边界反转 + 审阅拆分** | §3.3、§3.4、§4.3、阶段 3。证据：`routes/kb.ts`、`kb-training/`、`knowledge-governance.ts`、`resource-hub.ts`、`agent-knowledge/`、`frontend/modules/kb-training.ts`。**四类子模块定义见 §2 A2 之后专节** |
| 4 | 销售训练 / 蒸馏 / 销售考试 | 与知识训练合并暂缓 | **专项评估后删除候选**（与知识训练拆分） | **拆分修订** | §3.3“训练能力本身不等同于销售考试或蒸馏模块”；§8。证据：`sales-distillation.ts`、`sales-training.ts`、`customer-maintenance.ts`、`frontend/modules/sales-training.ts`、`sales-skill-center.ts`、`data-view="sales-distillation"` |
| 5a | WhatsApp | 与通信合并处置 | **单独：GPL 依赖及传递依赖专项核查，确定移除或隔离方案** | **审阅拆分（原第 5 项）** | §3.3“不得仅通过关闭部署来认定 GPL 风险已经消除”。证据：`whatsapp-plugin/package.json` = `GPL-3.0-only`、`backend/package.json` 的 `whatsapp-web.js ^1.34.7`、`NOTICE`、`THIRD_PARTY_NOTICES.md` |
| 5b | Twilio | 与 WhatsApp 合并处置 | **单独：作为独立第三方通信 SDK，核查许可证、实际用途和产品价值** | **审阅拆分（新增）** | 审阅意见第 4 条：“不能因为 WhatsApp 有 GPL 风险，就直接认定 Twilio 也存在相同的许可证问题”。证据：`backend/package.json` 的 `twilio ^6.0.2` |
| 5c | Communication 功能模块 | 与 WhatsApp 合并处置 | **单独：作为功能模块评估是否整体退出** | **审阅拆分（新增）** | 审阅意见第 4 条。证据：`routes/communication.ts`、`whatsapp-service.ts`、`whatsapp-followup-sync.ts` |
| 6 | WeCom / 社交 / 广告平台入口 | 暂缓 + 删除候选 | **明确排除社交运营；但保留合法授权的数据整合与分析能力** | **升级为明确排除 + 审阅划界** | §3.3、§4.3、§8“不建设社交平台入口、社交互动或广告运营自动化”。证据：`routes/social.ts`、`routes/lead-ads.ts`、`wecom-*`、`wecom_*`、`frontend/modules/social.ts`、`wecom.ts`、`lead-ads.ts`。**数据整合边界见 §4 C1 之后专节** |
| 7 | SaaS / 多租户 / 平台运营后台 | 暂缓，不先删 | **明确排除，阶段 1 移除专属逻辑** | **升级为明确移除** | §1.2、§3.3、§4.3、阶段 1。证据：`iam/platform-operations-service.ts`、`platform-mfa.ts`、`iam-business-tenant-migration.ts`；入度来自 `store.ts` / `mysql-store.ts` |
| 8 | 在线考试 | 删除候选 | **专项评估后决定** | **条件化（倾向删除）** | §3.3。证据：`routes/knowledge-exams.ts`、`exam_*`、`frontend/modules/exams.ts`、`data-view="exam"`；删考试时须解耦 `knowledge-governance.ts`/`resource-hub.ts` |
| 9 | 提成对账 | 删除候选 | **专项评估后决定** | **条件化（倾向删除）** | §3.3。证据：`routes/commission.ts`、`commission_*`、`frontend/modules/commission.ts` |
| 10 | Odoo deprecated 连接器 | 删除候选 | **核实实际使用和依赖后处理** | **条件化** | §3.3。证据：`connector-catalog.ts` 中 `status: "deprecated"` |
| 11 | HandanMart | 适配器预留（未定时机） | **阶段 7 才接入；先只读适配；写入需人工审批与写后回读** | **阶段后移 + 约束强化** | §5.7、阶段 7、§8 |
| 12 | OPC 新增能力 | 概述性建议 | **明确文件路径与候选表；表在设计评审后才新增** | **具体化** | §7 八个指定文件；候选表 `opc_agent_registry` 等六张，已核验均未占用 |
| 13 | Token / 成本口径 | 估算统计 | **区分真实 Provider usage 与估算并标注** | **口径修订** | §5.6、阶段 6、§8。证据：`agent-model-governance.ts` 当前为 `estimatedTokens` / `estimatedCost` |
| 14 | 多 Agent 并行范围 | 默认多 Agent 调度 | **首期串行与有限并行，不做复杂自治** | **范围收敛** | 阶段 4 |
| 15 | 交付形态 | 本地化部署 | **不做 SaaS；配置/密钥/数据与程序版本分离；七类交付文档** | **要求补充** | §1.2、§4.1、§4.2 |
| 16 | 开发 Agent 删除权限 | 未明确 | **不得自行扩大删除范围；保留模块首期不用也不得删** | **审阅新增硬约束** | 审阅“特别强调”条款，见 §0.1 |

---

## 2. 最终执行清单 A：保留

### A1 核心保留（直接执行复用）

| 模块 | 代码/数据证据 | 依赖影响 | 执行动作 |
| --- | --- | --- | --- |
| 后端核心与启动 | `backend/src/server.ts`（注册 30 路由）、`server-core.ts`（131 相对导入） | 全局枢纽；不重构 | 保留原样；OPC 能力以新增路由接入 |
| 认证、IAM、审批、审计 | `auth.ts`、`routes/auth.ts`、`routes/iam.ts`、`backend/src/iam/` | 单企业用户/角色/权限基础 | 保留；仅移除 SaaS/租户专属子模块 |
| CRM 客户 / 线索 / 商机 | `routes/customers.ts`、`leads.ts`、`deals.ts`、`customer-public-pool.ts` | 客户开发、商机和跟进底座 | 保留 |
| 待办 / 提醒 / 日报 / 报表 | `routes/workspace.ts`、`reports.ts`、`daily_reports` 表 | 比赛工作台与日报草稿 | 保留 |
| 产品资料与文件 | `server-core.ts` 的 `/api/products`、`routes/files.ts`、`file-storage.ts`、`products` 表 | 标准件/紧固件/建材资料整理 | 保留 |
| 智能获客 | `routes/prospecting.ts`、`lead-finder.ts`、`prospect-*.ts`、`provider-*.ts`、`prospect-worker.ts` | Provider、清洗、去重、ICP 评分、Worker | 保留 |
| 市场研究 | `market-analysis-runs.ts`、`market-opportunity-facts.ts`、`market-trade-observations.ts` | 目标市场与竞品研究 | 保留 |
| Agent 执行内核 | `ai-agent.ts`、`routes/agent.ts`、`agent-jobs.ts`、`agent-triggers.ts` | Mission/plan/execute、审批、检查点、Trigger | 保留；Supervisor 复用它，不另造内核 |
| 模型运行时 | `ai-model-runtime.ts`、`ai-engine-service.ts` | 不绑定单一模型供应商 | 保留 |
| 集成治理核心 | `integration-sdk/`、`integration-worker/` 核心、`backend/src/integrations/` | 凭据加密、OAuth、网络白名单、回执 | 保留核心；连接器逐个评估 |
| 贸易单据（报价部分） | `routes/trade-documents.ts`、`quote_history` 表 | 报价草稿、版本、审批、导出 | 保留 |
| 备份恢复与运维 | `database-backup.ts`、`routes/system.ts`、`backup.sh`、`restore.sh`、`rollback.sh` | 私有交付必需 | 保留 |
| 许可与声明 | `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`、`LICENSES/` | 法务边界 | **禁止删除** |
| 前端基础壳与比赛视图 | `frontend/index.html`、`prototype-api.ts`、`modules/ui.ts`、`dashboard.ts`、`customers.ts`、`leads.ts`、`prospecting.ts`、`products.ts`、`deals.ts`、`reports.ts` | 57 个相对导入，加载顺序敏感 | 保留；按视图逐步演进，不整体重写 SPA |

### A2 保留，但必须先做质量验证（V0.4 硬要求 + 审阅补强）

| 模块 | 证据 | 已知风险 | 必做验证 | 不合格时处理 |
| --- | --- | --- | --- | --- |
| 物流 / 包装 / 集装箱 / 订单（**业务工具，不是履约主体**） | `routes/packaging-plans.ts`、`packaging-plan-repository.ts`、`customs-export.ts`、`shipment-ocr.ts`、`tracking-provider.ts`、`frontend/modules/packaging-plans.ts`、`shipments.ts`、`container-load.ts`；入度：`deals.ts`、`trade-documents.ts`、`tools.ts` | 与单据/商机有引用；部分依赖外部物流服务 | 核验代码完整性、构建、相关测试、可部署性；确认无真实履约承诺 | 修复或降级为“资料/草稿/分析”模式；**不得直接删模块或表** |
| Globe / 地球可视化（**对外展示 + 业务分析**） | `frontend/src/planet.ts`、`customer-map.ts`、`prospect-radar.ts`、`data-view="global-map"` | 前端构建失败源之一：缺 `three`、`@types/geojson`、`@types/topojson-specification` 显式声明 | 修复生产构建；核验数据来源、展示指标、部署资源 | 修复 → 替换底层实现（如轻量地图）→ 不得删除产品能力 |
| 企业知识库 / Agent Knowledge / 知识治理 | `routes/kb.ts`、`kb-training/`、`knowledge-governance.ts`、`resource-hub.ts`、`agent-knowledge/`、`data-view="knowledge"/"kb-training"` | 被 `server-core.ts`、`routes/agent.ts` 引用；与考试路由共享依赖 | 阶段 3 打通导入、权限隔离、检索引用、版本管理；删考试时保留这些模块 | 修复；**不得因考试删除而连带删除知识能力** |
| 训练能力（非销售考试/蒸馏） | `kb-training/`、`agent-skills/`、`agent-knowledge/` | 与销售训练模块名称相近，易被误删 | 明确区分“知识/Agent 训练”与“销售蒸馏/考试”清单边界 | 按 A2 保留；销售类另走 C2 专项评估 |

**审阅修订 1 — 物流模块的业务边界（必须写入清单）：**

> 保留的是面向外贸企业的物流业务管理、包装方案、装箱计算、运输信息整合和订单数据分析能力，不代表金方砖平台自身承担货代、海外仓、物流配送或实际履约责任。

我们未来要卖给已经有出口业务的企业，他们可能已经有自己的货代和海外仓。软件帮助他们管理和分析这些业务，而不是自己成为物流服务商。

**审阅修订 2 — Globe 的两个明确方向：**

- **对外展示**：全球市场、客户分布、业务覆盖范围等可视化。
- **业务分析**：客户地理分布、目标市场分析、潜在市场机会等。

保留现有实现；如果现有 3D 技术方案维护成本过高，可以替换底层实现，不影响产品能力保留（底层实现可换，产品能力必须保留）。

### A2 附：知识库与训练能力的独立产品模块结构（审阅修订 3）

> 不要因为 GoodJob 原有模块名称或代码耦合，把这些能力误判成培训考试系统。

| 子模块 | 产品定义 | GoodJob 现有代码落点（仅技术来源，不等于产品边界） |
| --- | --- | --- |
| **企业知识库** | 产品资料、技术参数、报价规则、业务制度 | `routes/kb.ts`、`knowledge_assets`、`file-center`、产品规格相关 API |
| **Agent 知识库** | 岗位职责、操作规范、Skills、工作经验 | `agent-knowledge/`、`agent-skills/`、`knowledge-governance.ts` |
| **Agent 训练** | 基于企业知识和任务反馈进行能力优化 | `kb-training/`、`agent-skills/` 训练配置；与 `sales-training.ts` 严格区分 |
| **知识治理** | 导入、审核、版本管理、权限控制、检索引用 | `knowledge-governance.ts`、`resource-hub.ts`、`routes/kb.ts` 权限与版本逻辑 |

以上四类作为**独立产品模块**规划，首期在阶段 3 打通知识导入、权限隔离、检索引用和版本管理；不得因代码耦合被并入考试或销售训练模块一并删除。

### A3 保留并扩展（V0.4 §7 指定新增）

| 新增模块 | 路径 | 说明 |
| --- | --- | --- |
| Agent Registry | `backend/src/opc/agent-registry.ts` | 登记岗位、职责、工具权限和输入输出 |
| Supervisor | `backend/src/opc/agent-supervisor.ts` | 派单、简单依赖编排、重试、失败转人工；首期串行/有限并行 |
| Monitor | `backend/src/opc/agent-monitor.ts` | 状态、任务进度、错误、待审批事项 |
| Cost Ledger | `backend/src/opc/cost-ledger.ts` | 优先采集真实 usage；估算值单独标注 |
| Agent API | `backend/src/routes/opc-agents.ts` | 新增路由，不改 `server-core.ts` |
| 驾驶舱 API | `backend/src/routes/opc-dashboard.ts` | 比赛成果与经营数据聚合 |
| Agent 控制台 | `frontend/src/modules/opc-agent-console.ts` | 独立前端模块 |
| 比赛工作台 | `frontend/src/modules/opc-competition-workbench.ts` | 产品资料—研究—客户—询盘—报价—跟进闭环 |
| Skills 扩展 | `agent-skills/` | 产品资料整理、市场研究、客户开发、询盘处理、报价辅助、客户跟进、比赛日报、知识维护/岗位训练 |

---

## 3. 最终执行清单 B：暂缓

暂缓 = **代码和数据保留，部署与导航不启用**，后续按比赛价值或客户验证结果决定启用。

| 模块 | 证据 | 暂缓原因 | 启用条件 |
| --- | --- | --- | --- |
| GoodJob Runner | `goodjob-runner/`、`backend/src/integrations/local-runner-*` | 首期以草稿/人工确认为主，不依赖本机浏览器自动化 | 需要本机登录态操作时，且完成安全评审 |
| 自动外发邮件 / 自动流 | `outreach-sequences.ts`、`outreach-journey.ts`、`routes/outreach.ts`、`frontend/modules/auto-flow.ts` | §2.2 与 §8：未经授权不自动对外发送 | 取得授权、明确草稿审核机制后 |
| 收件监控 | `inbound-mail-watcher.ts` | 外部邮箱账号与权限未确定 | 询盘处理需要且账号授权明确 |
| 汇率外部同步 | `routes/exchange.ts`、`exchange/`、`exchange-rates.ts` | 报价规则先用固定配置 | 实际报价需要实时汇率时 |
| 自动更新 | `auto-updater.ts`、`scripts/windows/*Update*` | 交付以手动升级和版本清单为主 | 建立可控升级通道后 |
| 外部连接器（非核心） | `connector-catalog.ts` 中的 Microsoft / Google / Google Drive / EasyPost 等 | 需客户授权账号；非比赛必需 | 按客户/比赛需要接入 |
| Fake MCP 测试连接器 | `connector-catalog.ts` 中 `fake-mcp` | 仅开发测试 | 不进入生产配置 |

---

## 4. 最终执行清单 C：删除 / 专项评估 / 禁止删除

### C1 明确排除，纳入移除范围

| 对象 | 证据 | 处置前置 | 批次 |
| --- | --- | --- | --- |
| SaaS / 多租户 / 平台运营专属逻辑 | `iam/platform-operations-service.ts`（入度：`mysql-store.ts`、`store.ts`）、`platform-mfa.ts`（入度：`store.ts`、`iam-foundation.ts`）、`iam-business-tenant-migration.ts`（入度：`mysql-store.ts`） | 先解耦 `store.ts` / `mysql-store.ts` 接口与平台 MFA 依赖，单企业身份逻辑保留 | 批次 2 |
| WeCom / 社交平台 / 广告入口 | `routes/social.ts`、`routes/lead-ads.ts`、`wecom-*`、`wecom_*`、`frontend/modules/social.ts`、`wecom.ts`、`lead-ads.ts`、`data-view="wecom"/"lead-ads"` | 停导航 → 停路由注册 → 确认无外部账号依赖 → 备份 → 最后清表 | 批次 2 |
| **WhatsApp（单独处置）** | `whatsapp-plugin/`（GPL-3.0-only）、`backend/whatsapp-service.ts`、`whatsapp-followup-sync.ts`、`backend/package.json` 的 `whatsapp-web.js ^1.34.7`、`whatsapp_bindings`、`whatsapp_messages`、`NOTICE`、`THIRD_PARTY_NOTICES.md` | **专项核查 GPL 依赖及传递依赖**（含 libsignal 链），确定移除或隔离方案；确认 Apache 核心不再直接/间接引用；保留全部 LICENSE/NOTICE；不得仅靠关闭 Docker 服务认定风险消除 | 批次 4 |
| **Twilio（单独处置）** | `backend/package.json` 的 `twilio ^6.0.2`、`routes/communication.ts` 中 Twilio 调用 | **作为独立第三方通信 SDK 单独核查**：许可证、实际用途、产品价值；不与 WhatsApp GPL 风险合并认定 | 批次 4（与 WhatsApp 解耦后独立判断） |
| **Communication 模块（单独处置）** | `routes/communication.ts`、`backend/whatsapp-service.ts`、`whatsapp-followup-sync.ts`、`compose.yml` 的 `communication`/`communication-migrate` 服务 | **作为功能模块评估是否整体退出**；先停部署，再按依赖检查决定归档或移除 | 批次 4 |

**审阅修订 4 — 通信类三方拆分：** WhatsApp、Twilio、Communication 不再合并为一个许可问题：

- **WhatsApp**：专项核查 GPL 依赖及传递依赖，确定移除或隔离方案。
- **Twilio**：作为独立第三方通信 SDK，单独核查许可证、实际用途和产品价值。
- **Communication**：作为功能模块评估是否整体退出。

不能因为 WhatsApp 有 GPL 风险，就直接认定 Twilio 也存在相同的许可证问题。

### C1 附：社交入口排除 ≠ 禁止所有外部数据整合（审阅修订 5）

> 这是一个需要写得非常清楚的产品边界。

**明确不做（排除社交运营）：**

- 不做社交媒体运营。
- 不做社交互动。
- 不做广告投放。
- 不做社交平台获客入口。

**可以保留（合法授权的数据整合与分析）：**

- 从客户已有业务系统、外贸平台、CRM、邮件或其他数据源获取业务数据。
- 对获取的数据进行清洗、归集、分析和辅助决策。
- 前提是符合授权和合法使用要求、数据来源明确、许可合规。

**一句话边界：我们做数据整合和分析工具，不做社交运营平台。**

对应执行口径：删除 `routes/social.ts`、`routes/lead-ads.ts` 等**社交运营/广告入口功能**时，不得连带删除合法的外部数据源接入、邮件读取、CRM 数据整合、数据清洗与分析能力（如 `inbound-mail-watcher.ts`、`customer-intelligence.ts`、`market-*.ts`、Provider 数据整合链）。

### C2 专项评估后处置（不默认删除）

| 对象 | 证据 | 耦合风险 | 评估结论形成前必须做 |
| --- | --- | --- | --- |
| 在线考试 | `routes/knowledge-exams.ts`、`exam_*`、`exam-system-test.ts`、`frontend/modules/exams.ts`、`data-view="exam"` | `knowledge-governance.ts`、`resource-hub.ts` 被该路由引用；删考试不得连带删知识能力 | 解耦知识共享依赖 → 停路由/导航 → 验证影响 → 备份 → 批准后归档/删代码 → 表最后处理 |
| 提成对账 | `routes/commission.ts`、`commission_*`、`monthly_sales_records`、`sales_record_audits`、`frontend/modules/commission.ts` | 前端被 `dashboard.ts`、`deals.ts`、`workspace.ts` 引用 | 先解除前端引用 → 停路由 → 验证影响 → 备份 → 批准后归档/删代码 → 表最后处理 |
| 销售训练 / 蒸馏 / 销售考试 | `sales-distillation.ts`、`sales-training.ts`、`customer-maintenance.ts`、`frontend/modules/sales-training.ts`、`sales-skill-center.ts` | 入度含 `ai-agent.ts`、`routes/agent.ts`、`server-core.ts`；与“知识/Agent 训练能力”必须分开判定 | 先从 Agent 能力清单解耦 → 保留知识训练 → 再决定是否删销售类 |
| Odoo deprecated 连接器 | `connector-catalog.ts` 中 `status: "deprecated"` | 低 | 核实实际使用与依赖；从生产目录状态移除，保留历史记录 |

### C3 明确禁止删除

- `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`、`LICENSES/` 及所有版权声明。
- A1 / A2 / A3 中所有明确保留或保留并扩展的模块；特别是物流/包装/集装箱、Globe、知识库与训练能力——**即使首期不用，也不能为了简化代码而擅自删除**。
- 未备份、未验证回滚前的任何数据库表或存量数据。
- 尚无替代方案的核心依赖（如 A2 模块的后端引用链）。
- 合法的外部数据整合与分析能力（见 C1 附）。

---

## 5. 数据库对象最终清单

| 组别 | 对象 | 说明 |
| --- | --- | --- |
| **保留** | `users`、`company_profiles`、`customers`、`leads`、`deals`、`customer_activities`、`todos`、`plan_tasks`、`reminders`、`daily_reports`、`products`、`prospect_*`、`provider_*`、`market_*`、`agent_*`、`integration_*`、`trade_documents`、`quote_history`、`logs` | CRM、获客、Agent、集成、比赛工作台底座 |
| **保留（V0.4 修订，原列删除）** | 物流/包装/集装箱/订单相关表、`knowledge_assets`、`skill_resources`、知识治理相关表 | 因明确保留对应产品能力而改判；仅暂缓启用 |
| **暂缓（保留数据）** | `exams*`/`exam_*`、`commission_*`、`wecom_*`、`whatsapp_bindings`、`whatsapp_messages`、`outreach_sequences`、`sales_distillations`、`sales_training_runs` 等 | 先停功能，不先删表 |
| **专项评估后可处置** | 考试表、提成表、WhatsApp/WeCom 表、销售训练/蒸馏表 | 必须备份 + 迁移脚本 + 回滚验证，最后执行 |
| **新增候选（未占用）** | `opc_agent_registry`、`opc_agent_task`、`opc_agent_run`、`opc_cost_event`、`opc_daily_report`、`opc_product_candidate` | 已核验 `mysql-store.ts` 中均不存在；**设计评审后才新增，不提前建表** |

数据库铁律（V0.4 §3.3、§8）：**先停 UI → 停路由 → 停服务 → 停测试/构建 → 备份 → 迁移脚本 → 验证回滚 → 最后删表。**

---

## 6. 配置、部署与构建最终清单

### 6.1 配置

| 组别 | 配置项 |
| --- | --- |
| 保留 | `DATABASE_URL`、`MYSQL_*`、`APP_DATABASE_PROFILE`、`JWT_SECRET`、`PROVIDER_CREDENTIAL_KEY`、`INTEGRATION_CREDENTIAL_KEY`、`AGENT_JOB_ENCRYPTION_KEY`、`REDIS_URL`、`PROSPECT_*`、模型 Provider 配置、`BACKUP_*`/`MYSQL_LOCAL_BACKUP_*` |
| 暂缓 | `INTEGRATION_MICROSOFT_*`、`INTEGRATION_GOOGLE_*`、`INTEGRATION_ERPNEXT_BASE_URL`、`GOODJOB_WEBSITE_LEADS_*`、`OUTBOUND_EMAIL_*`、`AGENT_SKILLS_DIR` |
| 单独核查（通信类） | `TWILIO_*`（独立 SDK 核查）、`WHATSAPP_*`（GPL 链专项核查）——**两者不合并认定** |
| 处置候选 | WeCom/社交/广告配置项、fake MCP 生产配置、Odoo deprecated 痕迹 |

V0.4 §4.1 补充要求：**配置、密钥、数据目录与程序版本分离管理**，交付文档需覆盖 §4.2 的七类内容。

### 6.2 部署服务

| 服务 | 结论 |
| --- | --- |
| `mysql`、`backend-migrate`、`backend`、`gateway`、`redis`(需纳入 compose 或外部实例)、`prospect-worker` | **保留** |
| 备份/恢复脚本 | **保留** |
| `communication`、`communication-migrate`、`postgres` legacy profile | **暂缓，不部署**；最终处置服从批次 4 的 WhatsApp / Twilio / Communication 分项审查 |
| `whatsapp-plugin` 根构建脚本 | **待 GPL 专项审查后处置**；审查完成前不得删除许可证或声明 |
| 前端生产构建 | **必须先修复**：`three`、`@types/geojson`、`@types/topojson-specification` 显式依赖缺口（Globe 相关） |

### 6.3 工程基线（阶段 1 前置）

- 统一 npm / pnpm workspace 方案（根目录目前只有 npm `workspaces`，pnpm 需 `pnpm-workspace.yaml`）。
- 复现并分级构建、测试、跨平台和 Docker/迁移问题；区分代码缺陷与环境阻断。
- 已核验构建通过：`integration-sdk`、`backend`、`integration-worker`、`goodjob-runner`；前端构建失败待修。
- 已核验 E2E 64 个用例，Windows WebServer 命令不兼容，未完成实跑；Docker CLI 不可用，迁移仅静态审查。

---

## 7. 批次执行计划（审阅修订版）

原 V0.2 的“批次 2 物流履约类裁剪”**已取消**，改为“保留模块质量验证”。批次 3 口径按审阅意见第 6 条修订。

| 批次 | 名称 | 动作 | 验收 | 回滚 |
| --- | --- | --- | --- | --- |
| 0 | 基线冻结与启用范围降级 | 锁定版本/许可证；不启动 `communication` / `communication-migrate`；隐藏社交、考试、提成、WhatsApp、企微、广告入口；关闭外部自动发送 | 构建通过、登录通过、核心 CRM 可用；**不删任何代码或表** | 恢复 compose profile 与导航配置 |
| 1 | 工程基线修复 + 保留模块质量验证 | 修前端依赖与构建；统一 workspace；分级测试问题；按 A2 逐项核验物流、Globe、知识库、训练能力 | 四个工作区构建通过、前端可构建、保留模块有验证记录或明确修复任务 | 保留修复前提交/分支 |
| 2 | 移除 SaaS/租户专属与社交运营入口 | 先解耦 `store.ts`/`mysql-store.ts`；再移除平台运营/MFA/租户迁移专属逻辑与社交、企微、广告运营路由/页面；**保留合法数据整合能力** | 单企业登录、权限、审批正常；无跨租户逻辑残留；数据整合链未受损 | 恢复解耦提交；表暂不删 |
| 3 | 专项评估模块处置 | 在线考试、提成对账、销售训练/蒸馏、Odoo deprecated：**评估 → 形成处置决定 → 解耦 → 停路由/导航 → 验证影响 → 备份 → 经批准后决定归档或删除代码 → 数据库最后处理** | 每项有处置决定、影响验证、备份记录、审批记录、回滚方式；知识/Agent 训练未受影响 | 恢复路由与前端 import；必要时从备份恢复 |
| 4 | 通信与许可分项审查处置 | WhatsApp：GPL 依赖及传递依赖专项核查，定移除/隔离；Twilio：独立核查许可证、用途、价值；Communication：评估是否整体退出；保留全部许可文件 | 三项各有独立结论；核心 Apache-2.0 分发不混入未审查 GPL 代码；有可交付许可处置说明 | 归档分支保留原代码 |
| 5 | 数据库清理（最后） | 仅对批次 2–4 已稳定且批准处置的表执行；生成迁移脚本与备份恢复记录 | 备份恢复演练通过；回滚脚本可执行 | 使用备份恢复 |

**批次 3 执行口径（审阅修订 6，必须逐字遵循）：**

> 评估 → 形成处置决定 → 解耦 → 停路由/导航 → 验证影响 → 备份 → 经批准后决定归档或删除代码 → 数据库最后处理。

原口径“评估 → 解耦 → 停路由/导航 → 保留代码与数据”已废止，因为它与 C2“专项评估后可以删除”存在冲突，新口径补上了“形成处置决定”“验证影响”“备份”“经批准后归档或删除”四个必需环节。

**当前执行状态：批次 0 尚未开始。本轮只修订清单，不执行任何批次。**

---

## 8. 每批执行前的依赖检查清单

- [ ] `backend/src/server.ts` 是否注册该路由；
- [ ] `backend/src/server-core.ts` 是否直接 import（已核验：`knowledge-governance`、`resource-hub`、`sales-distillation`、`sales-training`、`customs-export` 均被引用）；
- [ ] `backend/src/store.ts` / `mysql-store.ts` 是否引用其接口或表（SaaS 专属三个文件均被引用）；
- [ ] `backend/src/types.ts` 是否定义其类型；
- [ ] 是否有 BullMQ job、定时任务或 Agent Trigger 引用；
- [ ] `frontend/index.html` 是否有 `data-view`（已核验存在 `exam`、`commission`、`whatsapp`、`wecom`、`lead-ads`、`packaging-plans`、`shipments`、`global-map`、`kb-training`、`sales-distillation` 等）；
- [ ] `prototype-api.ts` 是否 import 该模块，是否存在其他前端反向引用；
- [ ] `.env.example` 是否有专属配置；
- [ ] `package.json` 是否有专属测试/构建脚本；
- [ ] Playwright specs 是否覆盖该页面；
- [ ] `compose.yml` 是否有专属服务；
- [ ] 是否涉及 GPL / LGPL 依赖链（WhatsApp 链路须单独核查）；
- [ ] 是否有数据库表和存量数据；
- [ ] 是否已备份并验证恢复；
- [ ] 是否有回滚分支或提交记录；
- [ ] 是否属于明确保留的物流 / Globe / 知识库 / 训练能力（若是，停止删除，改走质量验证）；
- [ ] 是否属于合法外部数据整合能力（若是，停止删除，保留）；
- [ ] 处置决定是否已形成并获批准（批次 3 必需）。

---

## 9. HandanMart 与新增能力约束

- HandanMart **仅登记为待接入平台**，阶段 7 才启动；取得官方培训资料、入口、账号权限和接口/导入导出资料后，先做只读适配和字段映射。
- 不猜测 endpoint、OAuth URL、工具名或 schema；未经官方资料确认，**不开发写入能力**。
- 写入操作若获授权，必须人工审批、写后回读并保存回执。
- OPC 新增模块一律采用边界清晰的独立文件/路由/页面，不改 `server-core.ts`，不整体重写前端。
- 成本数据区分真实 Provider usage 与估算；估算值必须明确标注。
- Agent 首期串行与有限并行，不建复杂自治；写入、外部发送、报价和订单动作沿用审批、权限与回执机制。

---

## 10. 最终结论与当前状态

| 类别 | 最终数量口径 | 关键变化 |
| --- | --- | --- |
| **保留** | 核心底座 + CRM + 获客 + Agent 内核 + 集成核心 + 前端基础壳 + 许可文件 | 物流/包装/集装箱、Globe、知识库与训练能力明确保留 |
| **保留（需质量验证）** | 4 组：物流、Globe、知识治理、训练能力 | 底层实现可换，产品能力不删 |
| **保留并扩展** | 8 个指定文件 + Skills 扩展 + 6 张候选表 | 表设计评审后才新增；知识库与训练为独立产品模块 |
| **暂缓** | Runner、自动外发、收件监控、汇率同步、自动更新、非核心连接器 | 代码保留，部署/导航不启用 |
| **明确排除 / 处置** | SaaS/租户专属、社交运营/企微/广告入口、通信三项（WhatsApp / Twilio / Communication 分开处置） | 通信类不再合并认定；数据整合能力不在排除范围 |
| **专项评估后处置** | 在线考试、提成对账、销售训练/蒸馏、Odoo deprecated | 按批次 3 新口径，批准后方可归档或删除 |

**执行纪律：先修复工程基线（批次 0→1），再移除 SaaS/社交运营（批次 2），再评估独立功能（批次 3），再做通信与许可分项审查（批次 4），数据库清理永远最后（批次 5）。开发 Agent 不得自行扩大删除范围。**

**本清单经审阅原则性通过，修订后冻结，作为 GoodJob 后续改造的执行依据。当前不执行删除、不修改数据库、不执行实际裁剪。下一阶段进入工程基线修复；不再开展新一轮大范围模块盘点。**
