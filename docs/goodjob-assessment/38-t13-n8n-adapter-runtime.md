# 38 — T13 n8n 适配层运行时实现记录

- **日期**: 2026-12-14
- **性质**: 29 号接口设计（接口先行稿）的运行时落地。24 号 §7.1 已批准 T13；37 号 T4 连通性验证提供部署与 API 形态实测输入。
- **范围**: 回调处理管线、签名校验、幂等、关联存储、观测镜像、GoodJob→n8n API client、回调路由挂载（默认关闭）。**未**实现任何邮件发送调用；**未**触碰 `ai-agent.ts`；**未**新增数据库表（复用 36 号已建 4 张 opc_* 表）。

## 1. T4 对 29 号开放问题的收敛

| 开放项 | T4 实测输入 | 本实现取值 |
| --- | --- | --- |
| OQ-1 网络拓扑 | n8n 与 GoodJob **同机**（127.0.0.1:5678 / 127.0.0.1:4188） | `N8N_BASE_URL` 指向本机 n8n；回调端点同进程接收；Redis 不可用 → nonce 缓存用**进程内 TTL 缓存**（单实例 Node 服务可用，多实例需共享存储——见 §8 遗留） |
| OQ-3 幂等与关联 ID | webhook 触发响应为 lastNode 输出，**不含 execution id**；`/api/v1/executions/{id}` 返回裸对象；`POST /executions/{id}/stop` 存在且对非 running/waiting 返回 409 | `workflowRunId` **由 GoodJob 生成下发**（29 号默认建议据此固化）；`n8nExecutionId` 走延迟回填；幂等键 `sha256(workflowRunId\|eventId)` 定长 64，落地 `opc_monitor_event_log.event_id` 唯一列；**兜底派生键不启用**（要求 n8n 侧稳定提供 eventId） |
| OQ-4 回调端点注册位置 | — | `registerN8nAdapterRoutes(app)` 独立函数，在 `server.ts` 末尾（`registerSwagger` 之前）注册；`server-core.ts` 的 `jsonBodyOptions.verify` 增 `/api/n8n/callbacks` rawBody 捕获 |
| OQ-5 存储通道 | 36 号已建 `opc_n8n_engine_link` / `opc_n8n_observed_mirror` / `opc_monitor_reconciliation` / `opc_monitor_event_log` | 适配层自持 `N8nLinkStore` 接口，memory + MySQL 双实现；**不改 `store.ts` / `mysql-store.ts` 主接口**，MySQL 用独立小连接池（`connectionLimit: 2`、`timezone: "Z"`、会话 `SET time_zone='+00:00'`，规避已知时区错位） |
| OQ-2 凭据托管 | — | **仍留白**（待 T11 唯一执行方裁定）：本实现只从环境变量读 `N8N_API_KEY` / `N8N_CALLBACK_SIGNING_KEY`，未接入 `integration-credential-vault` 加密存储 |
| OQ-6 高风险分级表 | — | **仍留白**（待 T14 Supervisor）：当前仅 `outbound.request` 判为高风险并直接 503；其余事件为低风险 |

## 2. 交付文件

| 文件 | 行数 | 职责 |
| --- | --- | --- |
| `backend/src/opc/n8n-adapter.ts` | 966 | 配置解析、签名密钥派生与校验、nonce 重放守卫、信封 Zod schema、风险分级、状态映射、`N8nLinkStore`（memory + MySQL）、回调处理管线、观测通知构造 |
| `backend/src/opc/n8n-api-client.ts` | 258 | `triggerWorkflow` / `getExecution` / `cancelExecution` + 29 号 §1.4 错误分类与 `N8nAdapterError` |
| `backend/src/opc/n8n-adapter-routes.ts` | 108 | `POST /api/n8n/callbacks`（默认关闭开关、限流、审计、rawBody 强制） |
| `backend/src/opc/n8n-adapter-test.ts` | 435 | 27 项单元测试 |
| `backend/src/server.ts` | +4 | 注册 `registerN8nAdapterRoutes`（26 个 `register*Routes`） |
| `backend/src/server-core.ts` | +4 | `jsonBodyOptions.verify` 捕获 `/api/n8n/callbacks` 原始字节 |

## 3. 回调处理管线（顺序即强制顺序）

```
⓪ 配置闸门（签名密钥缺失 → 503，不处理 body）
→ ① 签名校验（复用 integration-webhook.ts verifyHmacWebhookSignature；失败一律 401，不区分原因、不解析 body、无副作用）
→ ①-b nonce 重放（验签通过后才登记，防伪造请求污染缓存）
→ ② JSON 解析 + 信封 schema（失败 422）
→ ③ 幂等判重（先于关联解析；命中 → 200 replayed:true）
→ ④ 关联解析（workflowRunId 查无记录 → 410，不自动建关联）
→ ⑤ 风险分级（信封内 approval/confirmed 类字段一律忽略，仅审计对照）
→ ⑥ outbound.request → 503 N8N_OUTBOUND_NOT_AVAILABLE（不登记幂等，允许 n8n 重试）
→ ⑦ 冲突检测（终态互斥 / executionId 不一致 → 冻结镜像 + 写对账，保留双方原值）
→ ⑧ 只写观测镜像与 link 摘要（绝不改写 Mission/Step 权威状态）
```

响应语义：200（受理/重放）、401（签名类失败统一文案）、410（孤儿）、422（schema）、503（未配置 / outbound 过渡期 / 处理失败）。处理失败时**撤销幂等占位**，允许 n8n 重试重新投递。

## 4. 签名校验落地（29 号 §3）

- 密钥派生：`HMAC-SHA256(master, "goodjob-n8n-callback-v1\n<deploymentId>")`（base64url），主密钥 `N8N_CALLBACK_SIGNING_KEY` ≥32 字符，独立于 `INTEGRATION_CREDENTIAL_KEY`。
- 校验实现**直接复用** `integrations/integration-webhook.ts` 的 `verifyHmacWebhookSignature`（签名串 `${t}.${nonce}.${rawBody}`、容差默认 300s、nonce 格式 `[A-Za-z0-9._:-]{16,128}`），全仓 webhook 签名格式统一。
- 请求头沿用全仓既有约定：`X-GoodJob-Signature` + `X-GoodJob-Nonce`。
- nonce 重放守卫：进程内 Map + TTL（≥ 2×容差窗口）+ 条目上限裁剪。
- **rawBody 强制**：路由只接受 verify 捕获的原始字节；缺失时 401，**不以重新序列化的 JSON 兜底**（重序列化会破坏签名字节）。

## 5. 状态权威与冲突冻结（24 号 §6.1 约束 2）

- 适配层只写 `observed_n8n_status` / `observed_at` / `last_event_*` / `dispatch_status` 与 `opc_n8n_observed_mirror` 镜像列；**不存在任何写 Mission/Step 状态的代码路径**。
- 冲突（终态互斥、executionId 不一致）→ `freezeMirror()` 置 `frozen=1` + 写 `opc_monitor_reconciliation`（`pending_reconciliation`），镜像保留双方原值，交 T15 Monitor 对账；**自动 last-writer-wins 被禁止**。
- `node.result` / `cost.usage` 不改观测状态，仅更新 last_event 摘要。

## 6. 安全落地

| 项 | 落地方式 |
| --- | --- |
| 默认关闭 | `N8N_ADAPTER_ENABLED !== "true"` 时 `registerN8nAdapterRoutes` 不注册任何路由（对齐 outbound-mail-gateway 默认旁路模式） |
| 身份闸门 | 引擎级端点，**不挂 `requireAuth`**；身份由签名确立，不接受任何用户凭据 |
| 防伪造 | 信封及 payload 中 `approval`/`approved`/`confirmed`/`skipApproval` 等字段一律忽略 |
| 对外发送 | `outbound.request` 过渡期固定 503（24 号 §6.1 约束 4；三入口治理见 31 号） |
| 审计 | 每次处理产出结构化审计事件（outcome/httpStatus/workflowRunId/eventId/payloadHash/reason），**不含 payload 本体与任何密钥** |
| 限流 | 回调端点独立 limiter（120 次/分钟，测试环境放宽） |

## 7. 验证

| 项 | 结果 |
| --- | --- |
| `npx tsc --noEmit`（backend） | 通过 |
| `opc/n8n-adapter-test.ts` | **27 项全绿**（签名正反例、nonce 重放、schema、幂等重放、孤儿 410、outbound 503、approval 忽略、状态映射、延迟回填、终态、冲突冻结、审计、client 错误分类/解析/409/幂等冲突） |
| opc 既有回归 | outbound-mail-gateway 11 项全绿；agent-registry / agent-supervisor / agent-monitor 退出码 0 |
| `node scripts/repo-index-cli.mjs check` | 退出码 0（一致；routes/ 端点基线 585 不变，新端点位于 `opc/` 目录） |
| 真实 HTTP 端到端（临时脚本，已删除） | 开关关闭 → `Cannot POST /api/n8n/callbacks`（未注册）；开关开启 → 无签名 **401**、错签名 **401**、**合法签名 410**（孤儿回调，证明 rawBody 捕获与验签链路真实生效）、GET **404** |

## 8. 遗留与待办

- **OQ-2 凭据托管**：`N8N_API_KEY` / 签名密钥仍为环境变量，未接入 `integration-credential-vault` 加密存储——待 T11 唯一执行方裁定后处理。
- **OQ-6 高风险分级表**：当前仅 `outbound.request` 一项；取消他人 execution、业务单据写入等分级待 T14 Supervisor 收敛（`N8nCallbackOutcome` 的 202 审批挂起分支已预留，未产生）。
- **nonce 缓存与 memory store 为进程内**：多实例部署需共享存储；MySQL 模式下 nonce 缓存仍是进程内。
- **取消动作的审批强制点**：`cancelExecution` 只做 HTTP 调用与错误分类，未接 R6 审批挂点——由调用方（Supervisor/路由）负责。
- **n8n 侧工作流约定未落地**：工作流需从触发载荷读取 `workflowRunId` 并在回调中回传，且每次事件投递生成稳定 `eventId`——属 n8n 工作流模板事项，随 T11/实施清单推进。
- **适配层未接业务调用方**：目前无任何路由/Runner 调用 `triggerWorkflow`；接入点（Supervisor 派单或显式 API）待 T14。

## 更新记录

| 版本 | 日期 | 变更 |
| --- | --- | --- |
| v1.0 | 2026-12-14 | 初版：T4 输入收敛、回调管线与签名校验落地、存储双实现、API client、路由挂载（默认关闭）、验证记录、遗留清单。 |
