# 17 架构映射报告：GoodJob 现状 ↔ 金方砖 AI OPC V0.5 目标架构

> **映射基线声明**：本映射基于索引 SHA `21d66b89534b959b3a657339adf18fe40b7c67d7`（01/02 号索引捕捉值）；**索引与代码不一致时以代码为准**。本报告生成时仓库 HEAD 已推进至 `88ad08c`（批次 0/1 产物已入库，工作区干净），因此 14 号报告所述"未提交的 frontend/package.json 依赖补齐"在当前 HEAD 应已入库，引用其结论时以该报告原始记录为准。
>
> **输入材料**：`docs/repo-index/01-repo-structure.md`、`02-code-relations.md`（代码现状事实）；`金方砖_AI_OPC_开发总计划_V0.5.md`（目标架构，下称 V0.5）；根目录 `11-module-retention-execution-list.md`、`12-module-governance-execution-checklist.md`（治理状态）；`docs/goodjob-assessment/13`（A2 验证）、`14`（构建分级）。
>
> **n8n 许可核查报告（16 号）状态：本报告起草期间已由并行 Agent 生成完毕**（`docs/goodjob-assessment/16-n8n-license-review.md`，2026-12-13）。本文档引用其核心结论：SUL 属 fair-code 非 OSI 开源；六场景裁定中场景 1（客户自有服务器）/2（服务商内部使用，客户只接收输出）/3（不可见后台引擎，金方砖方构建工作流）在 SUL 下**允许**，场景 4（客户经编辑器/API/MCP/Agent 配置工作流）/5（OEM/白标）/6（源码/镜像作为交付物分发）**需商业授权或基本禁止**；V0.5 默认边界（不纳入自有源码交付、不开放客户工作流编辑）与 SUL 一致，为安全边界。
>
> **纪律**：只读分析；四象限中"已有"均附索引/代码证据；"缺失"仅指 V0.5 明确要求的待建项（以 01 号索引 §8 扫描结果为准）；不把 GoodJob 原生能力拔高成 V0.5 目标能力，也不把目标能力说成已有。不估工作量（按治理纪律，工作量估算属边界决策后事项）。

---

## 1. 四象限清单

### 1.1 已有能力（可直接复用，附证据与差距）

| # | 能力 | 代码/索引证据 | 现状形态 | V0.5 期望形态 | 差距 |
|---|---|---|---|---|---|
| A-1 | CRM 核心（客户/线索/商机/待办/提醒/日报/报表） | `routes/customers.ts`(25)、`leads.ts`(18)、`deals.ts`(16)、`workspace.ts`(61)、`reports.ts`(6)；11 清单 A1 | 成熟的多端点 CRM 域 | 比赛工作流的业务底座 | 无结构性差距；缺聚合视图（见缺失项 M-6） |
| A-2 | 智能获客链路（Provider/清洗/去重/ICP/调度/Worker） | `prospect-*` 约 50 文件（01 §2.1）、`prospect-scorecard.ts` 扇入 7（02 §4.2）、`ProspectWorkerService`/`ProspectScheduler`（02 §4.1）、BullMQ `goodjob-prospect-execution-v1`（02 §7.1） | 完整的获客执行面，含队列与死信 | 客户开发 Agent 的执行底座 | 无 Agent 岗位注册维度（缺 Registry）；provider 请求成本未按任务归集 |
| A-3 | Agent 执行内核（Mission/Run/Step/Checkpoint/审批/Trigger） | `ai-agent.ts`(3412 行，`createAgentPlan`:2008、`AgentBackgroundRunner`:3238)、checkpoint 写入/恢复(:1617-1643)、`agent-triggers.ts`(`AgentTriggerRunner`:166)、`routes/agent.ts`(66 端点)（02 §3） | 单 Mission 生命周期完整：计划→执行→暂停/恢复/取消→检查点→审批挂点 | Supervisor 复用该内核，不另造执行内核（V0.5 阶段 4、11 清单 A1） | **无 Agent 岗位注册维度**（Agent Registry 缺失）；无跨 Mission 的派单/治理层（Supervisor 缺失）；步骤不经 BullMQ，靠内存轮询（02 §3.3） |
| A-4 | Skills/Knowledge 检索注入 | `agent-skills.ts`(273)、`agent-knowledge.ts`(488)、`agent-skills/`(8 个域)、`agent-knowledge/`(10 个域)（01 §1、02 §3.1） | 单文件检索/排序/知识信封编译 | §3.5 Agent 知识库（岗位职责/操作规范/Skills/经验） | 检索机制已有；**知识内容尚未按比赛岗位（资料整理/市场研究/询盘/报价等）组织**，域别名仍挂销售蒸馏（`agent-skills.ts:114`，13 号 §4.3） |
| A-5 | 模型运行时与治理 | `ai-model-runtime.ts`、`ai-engine-{settings,prompts,jobs,service}`、`agent-model-governance.ts`(119，`callGovernedAgentModel`)（02 §3.1） | env 路由多模型、`agentModelMetrics`、评估套件；成本字段为 `estimatedTokens`/`estimatedCost`（11 清单 #13） | Cost Ledger 按 Agent/任务归集**真实 Provider usage** | 仅估算口径，真实 usage 采集缺失（Cost Ledger 前置缺口） |
| A-6 | 集成治理（SDK/Worker/OAuth/凭据加密/白名单/审批/回执） | `integration-sdk/`（manifest 契约）、`integration-worker/`（9 驱动+MCP）、`integration-credential-vault.ts`(AES-GCM)、`connector-catalog.ts` 9 连接器、`/api/integrations` 约 31 端点（02 §5） | 控制面+队列+本地 Runner 三件套齐备 | 外部系统连接的唯一执行方候选之一（§3.8 末行） | n8n 集成适配层缺失；连接器与 n8n 节点的唯一执行方裁定表未形成（见 2.3 重复象限） |
| A-7 | 权限/审批/审计/出站安全 | `backend/src/iam/`（foundation/capabilities/authorization-engine/approval-graph/platform-mfa）、`outbound-security.ts`、审批三层挂点（02 §3.2 第 4 点） | IAM 闸门 15 组前缀批量挂载、单据级审批、发信限额 | §3.8"权限、审批、风险控制"归属 GoodJob | 结构性达标；差距仅在外来调用方（n8n）的回调签名/防绕过校验待设计 |
| A-8 | 部署与运维基建 | `deploy/docker-compose/`（compose.yml+backup/restore/rollback.sh）、`deploy-ubuntu.sh`(690 行)、`scripts/windows/*.ps1`、`database-backup.ts`（01 §3） | Docker Compose 一键部署与备份恢复脚本齐备 | 可交付部署包（安装/初始化/升级/配置/培训文档，§3.2） | 脚本层已有；**七类交付文档（§4.2）未成套**（见缺失项 M-7） |
| A-9 | 知识库/训练技术底座（§3.5 四类模块的落点） | `routes/kb.ts`(515)、`kb-training/`(9 文件)、`knowledge-governance.ts`(350)、`resource-hub.ts`(1179)、`knowledge_assets` 表；13 号 §3 全组"完整可用" | 抽取/训练/治理/资源中枢链路存在，与考试路由单向解耦可行（13 号 §3.3） | §3.5 四类独立产品模块：企业知识库/Agent 知识库/Agent 训练/知识治理 | 产品化拆分未完成：导入、权限隔离、检索引用、版本管理待在阶段 3 打通（V0.5 阶段 3 验收项）；不得因代码耦合并入考试/销售训练模块 |
| A-10 | 合法外部数据整合与触达 | `mail-center`、`inbound-mail-watcher.ts`、`outbound-security.ts`、`tracking-provider.ts`(只读 17TRACK)、`market-*.ts` | 邮件收发/追踪/发件池轮换/限额，物流轨迹只读查询 | C1 附"数据整合与分析工具"能力 | 边界符合；自动外发属暂缓项（11 清单 B），启用需授权 |
| A-11 | 单企业身份与多模型解耦 | IAM 单企业逻辑保留（11 清单批次 2 边界）、`ai-model-runtime.ts` 不绑定单一供应商 | 与"不做 SaaS 多租户"决策对齐 | §1.2 交付模式 | SaaS/租户专属逻辑仍在代码中待批次 2 移除（platform-operations-service.ts 等，11 清单 C1） |

### 1.2 缺失能力（V0.5 明确要求的待建项；逐项确认索引实测"未发现"）

以下均引自 01 号索引 §8"待建项确认"（HEAD 21d66b8 实测扫描）与 V0.5 §3.2/§7；建议路径全部采用 V0.5 §7 指定候选路径，`opc/` 目录本身**未发现**。

| # | 待建项 | 索引实测结论 | 建议路径（V0.5 §7） | 依赖的既有设施 |
|---|---|---|---|---|
| M-1 | **Agent Registry**（岗位、能力、工具权限、输入输出登记） | `agent-registry` 文件名匹配**未发现**（现有 `connector-driver-registry.ts` 属集成连接器，非 V0.5 Agent Registry） | `backend/src/opc/agent-registry.ts` | IAM 权限体系（A-7）、`agent-skills.ts`/`agent-knowledge.ts`（A-4）、`types.ts`、`store.ts` |
| M-2 | **Supervisor**（Agent 级派单、Mission 依赖协调、策略校验、失败转人工；不建流程画布） | `supervisor` **未发现** | `backend/src/opc/agent-supervisor.ts` | `ai-agent.ts` 执行内核（A-3）、`AgentBackgroundRunner`、`agent-jobs.ts`、审批挂点（A-7）；**前置**：n8n 边界决策记录（V0.5 §3.8）+ 16 号许可结论 |
| M-3 | **Monitor**（统一汇总 Agent/Mission 状态、失败、审批，关联 n8n 流程运行） | `monitor` 文件名匹配**未发现** | `backend/src/opc/agent-monitor.ts` | AgentRun/AgentRunSteps 状态枚举（02 §7.4）、SSE 事件流（`/api/agent/plan/stream` 等，02 §9 待完善）、workflow_run_id 关联（依赖 M-5） |
| M-4 | **Cost Ledger**（真实 usage 采集、按 Agent/任务归集、预算） | `cost-ledger`/`CostLedger`/`costLedger` 标识符全文检索**未发现**（`prospect-provider-request-ledger.ts` 为 provider 请求台账，非成本台账） | `backend/src/opc/cost-ledger.ts` | `agent-model-governance.ts`（A-5，需扩展真实 usage 采集）、`provider_request_logs` 表 |
| M-5 | **n8n 集成适配层**（GoodJob API client、webhook/callback handler、workflow_run/agent_task 关联；仅自有代码） | `opc_*` 标识符**未发现**；`workflow_run_id`/双向关联机制未发现 | 候选为独立适配文件（V0.5 §7 未指定单一路径；不得复制 n8n 核心代码） | `integration-http-routes.ts` webhook 机制（02 §5）、`integration-credential-vault.ts`（回调签名可复用 AES-GCM 思路）；**前置**：16 号许可核查（已完成，场景 6"分发"裁定支持"不纳入自有源码交付"默认边界） |
| M-6 | **比赛工作台/经营驾驶舱**（聚合产品、客户、询盘、任务、比赛成果） | `routes/opc-dashboard.ts`、`frontend/src/modules/opc-competition-workbench.ts`、`opc-agent-console.ts` **未发现**（frontend/src/modules 现有 56 模块中无 opc 前缀，01 §2.2） | `backend/src/routes/opc-dashboard.ts`、`frontend/src/modules/opc-competition-workbench.ts`、`frontend/src/modules/opc-agent-console.ts` | `reports.ts` 仪表盘（A-1）、`daily_reports` 表、`prototype-api.ts` 聚合层（02 §2.3） |
| M-7 | **可交付部署包**（七类文档：源码清单/许可/安装/配置/Skill 配置/运维/培训，V0.5 §4.2） | docs 下无交付文档集（01 §7 仅评估类文档） | 文档资产，无单一代码路径 | A-8 部署基建；批次 5 后稳定基线（阶段 6/8） |
| M-8 | **比赛岗位 Skills**（产品资料整理、市场研究、客户开发、询盘处理、报价辅助、客户跟进、比赛日报、知识维护/岗位训练） | `agent-skills/` 现有 8 个域均为 CRM 运营域（consultation/prospecting/trade-documents 等），无上述岗位技能集（01 §1） | `agent-skills/` 新增目录条目 | A-4 检索机制；`agent-api-contracts.ts` 契约模式 |
| M-9 | **`opc_*` 候选表 6 张**（opc_agent_registry、opc_agent_task、opc_agent_run、opc_cost_event、opc_daily_report、opc_product_candidate） | 11 清单 §5"已核验 mysql-store.ts 中均不存在"（即**未占用**，属可建非必建） | 仅在设计评审后新增（11 清单硬约束："不提前建表"） | `mysql-store.ts` `migrateMysqlSchema()` 增量迁移机制 |

### 1.3 重复能力（需合并/避免重复建设）

#### 1.3.1 n8n 与 GoodJob 的重叠区（按 V0.5 §3.8 边界表裁定唯一归属方）

| 重叠区 | GoodJob 现有实现 | n8n 对应能力 | §3.8 裁定归属 | 避免重复建设的约束 |
|---|---|---|---|---|
| 定时触发 | `ProspectScheduler`(15s)、12 个内存轮询 Runner、6 个 setInterval 调度（02 §7.2/§7.3），**无 cron 库** | 原生 schedule/cron 节点 | **n8n**（"定时触发、外部事件接入"） | n8n 只负责"何时启动流程"的流程级触发；GoodJob 内部 Runner 是执行细节，保留但不对外扩张成通用调度平台 |
| 跨系统/跨 Agent 流程编排 | 仅 Mission 内步骤依赖（`agent-workflow.ts`/`agentWorkflowDependenciesSatisfied`），无跨系统画布 | 原生流程画布/DAG | **n8n**（默认验证架构） | Supervisor **不得**建设通用流程画布、完整 DAG 编辑器、跨系统流程状态机（§3.8 Supervisor 范围控制；阶段 4 工作量假设以此为前提） |
| 外部事件接入/webhook | `integration-webhook.ts` 入站 webhook、`/api/exchange` 入站 webhook（02 §1.2 #18）、`lead-ads.ts`（已列处置）、`website-leads` HMAC | 原生 webhook trigger 节点 | **n8n**（外部触发适配） | 双方都接收 webhook 时须按"同一业务动作唯一执行方"裁定，避免重复触发 |
| 外部系统连接 | `connector-catalog.ts` 9 连接器（microsoft-365/google-workspace/erpnext/easypost/wecom/2 个 fake 等）+ 9 个 provider 驱动 + SMTP 邮件栈 | 400+ 现成节点 | **逐项裁定**："n8n 或经评审的 GoodJob Integration，每项集成指定唯一主要执行方" | 裁定表尚未形成（阶段 2 验证后随架构决策记录产出）。初步风险点：邮件收发（GoodJob mail-center vs n8n 邮件节点）、通用 HTTP 调用（integration-worker vs n8n HTTP 节点）、模型调用（ai-model-runtime vs n8n AI 节点——§3.8 要求 n8n 直接调模型必须采集 usage 进统一成本口径） |

#### 1.3.2 GoodJob 内部疑似重复机制（引用 02 号索引）

| 机制组 | 证据 | 判读 |
|---|---|---|
| **任务执行机制三套并存**：① Agent 步骤内存轮询（`AgentBackgroundRunner`，不经 BullMQ，02 §3.3）；② `agent-jobs.ts` 内存持久化任务队列（queued/running/dead_letter）；③ BullMQ 两组队列（`goodjob-prospect-execution-v1`+死信、`BullMqIntegrationQueueDispatcher`） | 02 §7.1、§7.2、§3.3 | 设计上各有分工（Agent 步骤/通用任务/获客与集成），但三者之间靠 `prospect.orchestrate`/`prospect.provider.fetch` 桥接任务转换（agent-jobs.ts:6-19），桥接层是脆弱点；Supervisor/Monitor 设计时须统一观测口径，避免三套状态机重复暴露 |
| **12 个独立轮询 Runner + 6 个 setInterval**，各自 POLL_MS、各自 env 开关，无统一调度器 | 02 §7.2/§7.3 | 功能无重复但**调度设施重复建设**（12 套轮询循环）；新建 Monitor 时应做统一观测层而非新增第 13 套循环 |
| **邮件发送三入口**：`sendOutboundEmail`(:972)、`dispatchOutboundEmail`(:1216)、`sendProspectBatchEmail`(:1425) 共置 server-core.ts | 02 §2.1 | 同域共享函数非重复实现，但三个入口绕过统一出口的风险在于成本/审计归集；Cost Ledger 接入时须覆盖全部三个出口 |
| 内存 store 与 MySQL store 双实现 | `store.ts`(673) 接口+memoryStore、`mysql-store.ts`(15666) 同接口（02 §2.2） | 有意的 `CrmStore` 接口双实现，**不算重复建设**；但 15666 行单文件是维护热点，OPC 新表评审时建议评估是否延续该模式 |

### 1.4 待验证能力（有代码但未证实可用）

| # | 对象 | 代码现状 | 待验证内容 | 依据 |
|---|---|---|---|---|
| V-1 | 在线考试 | `routes/knowledge-exams.ts`(34 端点)、`exam_*` 6 表、`modules/exams.ts`；批次 0 导航已隐藏但路由/代码完整 | 功能价值与处置决定（保留/归档/删除）；解耦点已核验为单向"考试→知识"，解耦成本低（13 号 §3.3） | 批次 3 C2；11 清单 #8 |
| V-2 | 提成对账 | `routes/commission.ts`(18 端点)、`commission_*`、`monthly_sales_records`；导航已隐藏 | 功能价值与处置决定；前端被 dashboard/deals/workspace 引用需先解除 | 批次 3 C2；11 清单 #9 |
| V-3 | 销售训练/蒸馏/客户维护 | `sales-distillation.ts`(222)、`sales-training.ts`(318)、`customer-maintenance.ts`(390)；入度含 `ai-agent.ts:27`、`routes/agent.ts:22-26`、`server-core.ts`；三件套内部互耦（customer-maintenance.ts:6 → sales-distillation.ts） | 处置决定；**关键解耦点：`agent-knowledge.ts:183` 运行时读取 `store.salesDistillations`**（重点反向耦合，删除前须做能力开关/空实现兜底，13 号 §4.3） | 批次 3 C2；13 号 §4 |
| V-4 | Odoo deprecated 连接器 | `connector-catalog.ts:186` status="deprecated" | 实际使用与依赖核实后从生产目录移除 | 批次 3 C2；11 清单 #10 |
| V-5 | **WhatsApp** | `whatsapp-plugin/`（GPL-3.0-only，64 文件）、`whatsapp-web.js ^1.34.7`、`whatsapp-service.ts`、`whatsapp-followup-sync.ts`；批次 0 导航隐藏、compose `legacy-comm` 隔离，但**代码与路由仍完整保留** | GPL 依赖及传递依赖链（含 libsignal）核查，移除或隔离方案；"不得仅靠关闭 Docker 服务认定风险消除" | 批次 4；11 清单 #5a |
| V-6 | **Twilio** | `twilio ^6.0.2`、`routes/communication.ts` 中调用 | 许可证、实际用途、产品价值**独立核查**，不与 WhatsApp 合并认定 | 批次 4；11 清单 #5b |
| V-7 | **Communication 模块** | `routes/communication.ts`(27 端点)、`compose.yml` communication/communication-migrate（已 `legacy-comm` 隔离） | 功能模块是否整体退出；含合法数据整合能力则按批次 2 保留原则处理 | 批次 4；11 清单 #5c |
| V-8 | Globe/地球可视化（A2"需修复"项） | `planet.ts`(367)、`customer-map.ts`(416)、`prospect-radar.ts`(601)；14 号报告确认**前端构建已通过**（三依赖已补） | 残余项：`planet.ts` 首行 `// @ts-nocheck` 待移除评估（13 号 §2.4）、`@types/three` 0.179 与 `three` 0.185 版本对齐（14 号 §2.3）、chunk 体积分割（index.js 4.1MB） | 13 号 §2；14 号 §4/§6 |
| V-9 | 前端自检（lead-finder 链路） | `frontend/src/self-test.ts:2078` 断言失败："终态失败的 Lfind 任务必须清掉任务号"——测试与模块拆分后源码漂移 | 改测试或源码；**关联能力：lead-finder/自动流获客的任务终态清理** | 14 号 §5 |
| V-10 | Agent 契约（lead-finder Excel 导入） | `backend/src/agent-api-contracts-test.ts:37` 失败：`POST /api/lead-finder/excel-imports` 缺严格 Agent 操作契约 | 补契约或修正实现；**关联能力：lead-finder Excel 导入的 Agent 可调面** | 14 号 §5 |
| V-11 | goodjob-runner（Windows） | runner-test 失败：npm script `NODE_ENV=test` 前缀 cmd.exe 不兼容 + `workbuddy-adapter.ts:346` spawn EFTYPE（errno -4028） | Windows 平台兼容（环境阻断级）；该模块属暂缓项（11 清单 B），不阻塞主线 | 14 号 §5 |
| V-12 | 后端长尾测试 | 68 用例链在第 20 个短路，mail-center、kb-training、file-storage 等约 48 个用例未执行 | 需修复 V-10 后逐段执行，区分代码缺陷与环境阻断 | 14 号 §5 |
| V-13 | E2E（Playwright） | `frontend/tests/` 5 个 spec；Windows WebServer 命令不兼容未实跑 | 跨平台修复后实跑 | 11 清单 §6.3 |

---

## 2. 双引擎能力对照表（按 V0.5 §3.8 边界表逐行）

对照三方：**GoodJob 现有能力**（索引证据）/ **n8n 能力**（通用认知，未经部署验证）/ **金方砖需自建**（V0.5 §3.2 待建项）。"归属方"按 §3.8 原文裁定。

| §3.8 能力行 | 归属方 | GoodJob 现状 | n8n 现状 | 金方砖自建项 | 差距与待办 |
|---|---|---|---|---|---|
| 定时触发、外部事件接入 | n8n | 已有 12 Runner+6 setInterval（自用执行细节，02 §7） | 原生 schedule/webhook trigger | —（无自建项，但需适配层 M-5） | n8n 未部署验证（阶段 2 C 类）；流程级触发与 GoodJob 内部 Runner 的分工规则未成文 |
| 跨系统/跨 Agent 流程编排 | n8n | 仅 Mission 内步骤依赖（`agent-workflow.ts`），无跨系统编排 | 原生画布/DAG/等待/分支 | — | `workflow_run_id` 全局关联机制缺失（§3.8 跨系统运行约束）；编排边界决策记录未形成（阶段 4 前置） |
| Agent 岗位与能力注册 | GoodJob | **无 Registry**；仅有 skills/knowledge 检索（A-4） | —（不在 n8n 职责内） | M-1 `opc/agent-registry.ts` | 全量缺口；`connector-driver-registry.ts` 不可复用为 Agent Registry（01 §8 明确区分） |
| Agent/Mission 任务执行 | GoodJob | **已有完整内核**（A-3：Mission/Step/Checkpoint/审批/恢复） | — | — | 差距最小的一行；需由 Supervisor 包装暴露，"避免另造互相冲突的执行内核"（V0.5 阶段 4） |
| Agent 级分派与治理 | GoodJob Supervisor | **无 Supervisor**；最接近的是 `AgentTriggerRunner`（仅事件→Mission 工厂，agent-triggers.ts:26）与 `agent-jobs.ts` 队列，均非治理层 | — | M-2 `opc/agent-supervisor.ts` | 全量缺口；**前置**：n8n 边界决策记录批准前不启动详细开发（§3.8）；不建画布/DAG/跨系统状态机 |
| 权限、审批、风险控制 | GoodJob | **已有**：IAM 闸门、三层审批挂点、outbound-security、回执（A-7） | n8n 自有凭据体系，与 GoodJob 不共享 | — | 结构达标；待设计：n8n 回调签名校验、"n8n 不得绕过权限审批直接执行高风险动作"的强制点（§3.8） |
| 流程级运行记录 | n8n | — | 原生 execution 记录 | — | n8n 执行记录与 GoodJob `agent_task_id`/`mission_id` 的双向关联缺失（依赖 M-5） |
| Agent 运行监控与成本归集 | GoodJob Monitor/Cost Ledger | 监控散落：各 Runner 自查、SSE 流、`agentModelMetrics`；成本仅估算口径（A-5） | — | M-3 `opc/agent-monitor.ts`、M-4 `opc/cost-ledger.ts` | 双模块全量缺口；真实 Provider usage 采集缺失是 Cost Ledger 硬前置（§5.6、11 清单 #13） |
| 外部系统连接 | n8n 或经评审的 GoodJob Integration | 9 连接器目录（1 个 deprecated、2 个 fake）+ provider 栈 + SMTP | 400+ 节点 | — | **唯一执行方裁定表未形成**——双引擎落地最大结构性缺口之一；裁定前禁止两侧同时接入同一外部系统 |

**对照结论**：9 行中 GoodJob 在"任务执行"与"权限审批"两行结构性达标；"注册/治理/监控/成本"四行（金方砖自建核心）全量缺失；"触发/编排/连接"三行依赖 n8n 部署验证与唯一执行方裁定。n8n 许可维度（§3.7 六场景）已由 16 号报告裁定：场景 1/2/3 允许、场景 4/5/6 需商业授权或基本禁止。

---

## 3. 改造任务建议排序（阶段 3/4 前候选任务清单）

> 只列任务与依赖关系，**不估工作量**（治理纪律：工作量估算属边界决策后事项，V0.5 阶段 4 明文）。任务类别沿用 V0.5 阶段 1 的 A/B/C/D 标注。

| 序 | 任务 | 类别 | 依赖 | 对应象限 |
|---|---|---|---|---|
| T1 | A2 收尾验证：移除 `planet.ts` `@ts-nocheck` 评估、`@types/three` 版本对齐、chunk 分割 | A | 14 号构建基线（已通过） | V-8 |
| T2 | 测试缺陷修复：self-test Lfind 断言漂移、`agent-api-contracts` excel-imports 契约、npm script 跨平台（cross-env）、后端长尾用例逐段执行 | A/B | T1 无依赖，可并行 | V-9~V-12 |
| T3 | n8n 许可核查结论合入（16 号报告已完成：六场景裁定表）→ 作为 §3.7/§3.8 边界决策输入 | C | 16 号报告（已完成） | M-5 前置 |
| T4 | n8n 独立部署验证 + GoodJob API/回调连通性验证（阶段 2 C 类） | C | T3；批次 0-2 稳定基线 | M-5 前置 |
| T5 | 批次 2 执行：解耦 store/mysql-store 平台专属逻辑，移除 SaaS/租户与社交运营入口 | D（已获批准范围内） | 12 号清单第 4 节逐项勾选；**暂停点**：底座未定不扩 D 类 | A-11 残余 |
| T6 | 批次 3 专项评估四项（考试/提成/销售训练/Odoo）：先解耦 `agent-knowledge.ts:183` 反向耦合 | B→D | 13 号 §4.3 兜底方案；逐项批准 | V-1~V-4 |
| T7 | 批次 4 通信三项分项审查（WhatsApp GPL 链/Twilio/Communication） | B→D | 16 号外围结论可参考；逐项批准 | V-5~V-7 |
| T8 | 比赛工作台 MVP（阶段 3）：`opc-competition-workbench.ts` + `routes/opc-dashboard.ts` + 知识库四类模块打通（导入/权限隔离/检索引用/版本管理） | A/B（新增独立模块，非 D 类裁剪） | T5 完成后的干净基线；复用 A-1/A-2/A-9 设施 | M-6、A-9 |
| T9 | 比赛岗位 Skills 建设（7 岗位 + 知识维护/岗位训练） | A | T8 知识模块先行；复用 A-4 检索 | M-8 |
| T10 | Agent Registry 设计与实现 `opc/agent-registry.ts` | B | IAM/skills/knowledge 既有设施；设计评审可与 T8 并行 | M-1 |
| T11 | 唯一执行方裁定表（每项外部集成指定 n8n 或 GoodJob Integration） | C（架构决策输入） | T4 连通性验证结果 | 1.3.1 |
| T12 | 架构决策记录（双引擎边界冻结）→ 解锁阶段 4 | 决策 | T3+T4+T11 | §3.8 收尾 |
| T13 | n8n 集成适配层 + `workflow_run_id`/`agent_task_id` 双向关联 + 回调签名 | C | T12 | M-5 |
| T14 | Supervisor `opc/agent-supervisor.ts`（首期串行/有限并行） | B | **T12 批准后启动**（V0.5 阶段 4 硬前置）；复用 A-3 内核 | M-2 |
| T15 | Monitor `opc/agent-monitor.ts` | B | T13（关联 ID）、T14 | M-3 |
| T16 | Cost Ledger `opc/cost-ledger.ts`：先扩 `agent-model-governance.ts` 真实 usage 采集 | B | 可先行设计；落地依赖 T13 统一成本口径（含 n8n 调模型场景） | M-4、A-5 差距 |
| T17 | `opc_*` 表设计评审与迁移 | B | T10/T14/T16 字段确定后；11 清单"不提前建表" | M-9 |
| T18 | 可交付部署包七类文档（阶段 6/8） | A | 批次 5 后稳定基线 | M-7 |

**关键依赖链**：T3→T4→T12→{T13→T15、T14}；T5→T8→T9；T16 设计先行、落地挂 T13。治理红线：底座选型与职责边界（T12）批准前，不执行 D 类不可逆改造（T5/T6/T7 按已批准清单逐项推进除外），不启动 Supervisor 详细开发（V0.5 §3.8"批准前不启动阶段 4 详细开发和工作量承诺"）。

---

## 4. 更新记录

| 版本 | 日期 | 作者 | 变更 |
|---|---|---|---|
| v1.0 | 2026-12-13 | 架构映射 Agent（general-purpose-2，只读） | 初版：基于索引 SHA 21d66b8 与 V0.5 计划完成四象限（已有 11 / 缺失 9 / 重复 9 / 待验证 13）、双引擎 9 行对照、18 项任务排序。起草时 16 号 n8n 许可核查尚未完成、按"生成中"处理；定稿前 16 号已由并行 Agent 生成，已合入其六场景核心结论。 |

*本报告为只读新增文件，未修改任何现有文件，未运行构建/测试，未执行 git 操作。*
