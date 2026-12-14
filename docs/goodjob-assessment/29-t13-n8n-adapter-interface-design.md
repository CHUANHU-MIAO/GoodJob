# 29 · T13 n8n 集成适配层接口设计（M-5，接口先行，2026-12-14）

> **任务依据**：24 号边界决策记录 §7.1 顺序 2「T13 n8n 适配层接口设计可先做」（A-14 附条件批准解锁）；本任务只做接口设计，**不做任何网络请求、不挂载任何 webhook handler、不建任何数据库表、不触碰 `ai-agent.ts`/`server.ts`**。连通性验证依赖 T4（服务器未就绪）。
>
> **输入依据**：24 号（§4 四区唯一归属、§5 R1-R9 九行裁定、§6.1 八条附加约束、Q2/Q3/Q4 开放问题）；16 号许可报告（SUL 六场景裁定：适配层不得引入场景 4/5/6 形态）；02 号代码关系索引 §5/§7（integration-credential-vault AES-GCM、integration-webhook HMAC、BullMQ 队列模式）；17 号架构映射 M-5。
>
> **纯类型辅交付**：`backend/src/opc/n8n-adapter-types.ts`（无副作用、无运行时逻辑，供 T14 Supervisor / T15 Monitor / T16 Cost Ledger 消费）。

---

## 0. 设计总则

| # | 原则 | 依据 |
| --- | --- | --- |
| P1 | **仅自有代码**：适配层全部代码为金方砖自有源码（GoodJob 仓库内新建文件），不复制、不引用 n8n 源码/构建产物/镜像，不构成任何 SUL 分发形态 | 16 号场景 6、24 号 L-4 |
| P2 | **仅后端通信**：只有 GoodJob 后端与 n8n 通过明确 API + 回调签名通信；客户不获得任何工作流配置入口（编辑器/API/MCP/Agent 代建均不开放给客户） | 24 号 D-2/D-3、L-2；16 号场景 3 |
| P3 | **适配层只做关联，不做状态权威**：任何一侧不得覆盖另一侧原始状态（§6 状态权威来源表） | 24 号 §6.1 约束 2 |
| P4 | **n8n 回调不构成权限旁路**：回调触发的对外写/高风险动作必须走既有审批机制 | 24 号 R6/A-7 |
| P5 | **对外发送唯一出口为接口预留目标态**：三入口治理完成前不实现任何邮件发送调用 | 24 号 §6.1 约束 4 |
| P6 | **现状与目标严格分离**：文中所有端点路径、字段名、队列名均为设计建议（草案），标注「待定」处等待 T4/T11/T14 输入后收敛 | AGENTS.md 纪律 |

n8n 版本**不锁定**（24 号 §6.1 约束 6）：本文涉及的 n8n REST API 路径以「Community 版公开 API 通用形态」表述，最终路径以 T4 部署验证的实际版本为准。

---

## 1. GoodJob → n8n API client 接口设计

### 1.1 配置与凭据（草案）

| 项 | 设计建议 | 状态 |
| --- | --- | --- |
| `N8N_BASE_URL` | n8n 实例根地址（如 `http://n8n:5678`），仅限 GoodJob 后端可达 | 待 Q2 网络拓扑确定 |
| `N8N_API_KEY` | n8n API key，**由 GoodJob 侧持有，存入 `integration-credential-vault.ts` 同源加密存储（AES-256-GCM，`v1.<iv>.<tag>.<payload>` 格式）**，不落明文配置 | 密钥来源待 Q3 |
| 出站白名单 | n8n 基址须纳入连接器 `approvedHosts`/`allowedPorts` 同级治理；`outbound-security.ts` 的 `assertPublicHttpUrl` 是否豁免内网 n8n 地址，**取决于 Q2 是否同机部署**，留白 | 待 Q2/T4 |
| 超时 | 建议连接 5s / 总 30s（触发类）；查询类 10s。具体参数属 Q4 留白 | 待定 |

### 1.2 客户端方法签名（接口定义，运行时实现属后续任务）

```ts
// 完整类型见 backend/src/opc/n8n-adapter-types.ts（N8nApiClient）
interface N8nApiClient {
  /** 触发预建工作流（仅触发金方砖方构建的工作流，D-3/L-2） */
  triggerWorkflow(request: N8nTriggerWorkflowRequest): Promise<N8nTriggerWorkflowResult>;
  /** 查询 execution 快照（流程级运行记录权威来源在 n8n，本方法只读拉取） */
  getExecution(n8nExecutionId: string): Promise<N8nExecutionSnapshot>;
  /** 取消执行（属业务动作，须记录操作人与关联 ID，不走自动重试） */
  cancelExecution(n8nExecutionId: string, request: N8nCancelExecutionRequest): Promise<N8nCancelExecutionResult>;
}
```

### 1.3 入参出参要点

- **triggerWorkflow**：入参含 `workflowCode`（金方砖侧工作流注册名，非 n8n 内部 id——n8n id 映射由 GoodJob 配置持有）、`workflowRunId`（关联 ID，见 §4）、`initiator`（agentTaskId/missionId/人工操作者）、`payload`（业务载荷，白名单字段，禁自由透传）。出参含 `n8nExecutionId`（n8n 返回）或 `accepted`（webhook 触发形态下 n8n 仅回执，executionId 待首个回调补齐——见 §4.3 延迟回填）。
- **getExecution**：返回 n8n 权威状态快照（status、stoppedAt、retryOf、节点级摘要可选），适配层只落「观测镜像」字段（§6），不改 Mission 状态。
- **cancelExecution**：记录 `requestedBy` 与 `workflowRunId`；取消动作本身视为对外写操作，若由 Agent 发起须经 R6 审批强制点（§7）。

### 1.4 错误分类（N8nAdapterErrorCode，类型文件同名枚举）

| 错误码 | 触发条件 | 重试策略 | 状态同步动作 |
| --- | --- | --- | --- |
| `N8N_NETWORK_ERROR` | DNS/连接拒绝/无路由（fetch 抛错且无响应） | 指数退避重试（建议 3 次，BullMQ `attempts`+`backoff`，模式对齐 `integration-queue.ts`） | 记录观测事件，关联状态置 `dispatch_failed`（镜像字段，非权威） |
| `N8N_TIMEOUT` | 超时上限到达 | 同上重试；**重试必须携带同一 `workflowRunId` + `idempotencyKey`，禁止产生新工作流实例** | 同上 |
| `N8N_AUTH_ERROR` | n8n 401/403 | **不重试**；告警 + 凭据轮换流程 | 关联状态置 `dispatch_failed` |
| `N8N_NOT_FOUND` | n8n 404（工作流 id 映射失效/execution 不存在） | 不重试；工作流注册表核查 | 同上 |
| `N8N_VALIDATION_ERROR` | n8n 400/422（payload 不合法） | 不重试；属调用方缺陷，回写 Mission 侧失败事件 | 同上 |
| `N8N_RATE_LIMITED` | n8n 429 | 按 `Retry-After` 退避重试 | — |
| `N8N_SERVER_ERROR` | n8n 5xx | 指数退避重试 | — |
| `N8N_IDEMPOTENCY_CONFLICT` | 同一 `workflowRunId` 已存在进行中的触发（n8n 409 或 GoodJob 本地登记冲突） | **不重试**；返回既有关联记录，调用方据此判重 | 保留原关联，不新建 |
| `N8N_OUTBOUND_NOT_AVAILABLE` | 走到约束 4 唯一出口接口但三入口治理未完成（§8） | 不重试；直接 503 形态返回 | — |
| `N8N_UNKNOWN` | 其余未分类 | 不重试；留审计 | — |

**幂等原则（Q4 未定部分的已定底线）**：无论 Q4 最终参数如何收敛，`workflowRunId` 必须端到端贯穿 trigger→n8n 执行→回调全程，重试与幂等冲突判定都以它为键。

---

## 2. n8n → GoodJob 回调契约（只做设计，不挂载实现）

### 2.1 端点路由草案

| 项 | 草案 | 说明 |
| --- | --- | --- |
| 路径 | `POST /api/n8n/callbacks`（**单入口**，事件类型由信封字段区分） | 单入口便于统一签名校验、限流与审计；备选 `/api/n8n/callbacks/:eventType` 待 T4 后定 |
| 方法 | POST，`Content-Type: application/json` | raw body 必须原样缓存供签名校验（对齐 `integration-webhook.ts` 先 raw 后 JSON 的模式） |
| 注册方式 | 未来作为独立 `registerN8nAdapterRoutes(app)` 在 `server.ts` 注册（**本任务不修改 server.ts，不新建路由文件**） | server.ts 注册顺序纪律（02 §1.1） |
| IAM | 引擎级端点：不以 `requireAuth` 用户会话鉴权，而以 §3 签名校验为身份闸门；端点内不携带任何用户凭据 | R6：n8n 回调≠用户身份 |
| 限流 | 复用/新增专用 limiter，签名失败连续超限后临时封禁 | 草案 |

### 2.2 请求体 schema（信封草案，Zod 定义留待实现任务）

```jsonc
{
  "schemaVersion": "v1",                    // 固定 v1，向后演进升版本
  "eventId": "<由 n8n 工作流生成的一次性事件 ID>",   // 幂等键要素，见 2.3
  "workflowRunId": "wfr_<uuid>",            // GoodJob 下发的关联 ID（§4）
  "n8nExecutionId": "<n8n execution id>",   // 首回调可缺省，见 4.3
  "workflowCode": "<金方砖工作流注册名>",
  "eventType": "execution.started | execution.succeeded | execution.failed
              | execution.canceled | execution.crashed | node.result
              | cost.usage | outbound.request",
  "occurredAt": "<ISO 8601>",
  "attempt": 1,                             // n8n 重试语义下的第几次投递
  "payload": { ... },                       // 白名单字段，按 eventType 子 schema 校验
  "costUsage": { ... }                      // 可选；n8n 工作流内模型调用的 usage 回传（约束 3 供 T16）
}
```

事件类型说明：

- `execution.*`：n8n execution 生命周期事件——流程级状态权威在 n8n（约束 2），GoodJob 只更新观测镜像。
- `node.result`：工作流中间产物回传（如检索结果、外部数据），交由触发它的 mission/agentTask 消费。
- `cost.usage`：模型 usage 回传统一成本口径（24 号 §6.1 约束 3），载荷字段由 T16 定义，本设计只预留通道。
- `outbound.request`：n8n 请求 GoodJob 代发邮件/通知（Z4 裁定：n8n 不得经邮件节点直发）——见 §8，治理完成前一律 503。

### 2.3 幂等键设计（**Q4 开放项，格式为建议、显式待定**）

- **建议格式**：幂等键 = `workflowRunId + "|" + eventId`，落地为 `(workflow_run_id, event_id)` 联合唯一约束（设计层面，不建表）；`eventId` 由 n8n 工作流内对每次事件投递生成一次并在重试时保持不变。
- **兜底**：若回调缺 `eventId`，以 `sha256(workflowRunId|eventType|attempt|occurredAt|payloadHash)` 兜底派生，但该兜底**只允许在 T4 验证确认 n8n 侧无法稳定生成 eventId 后**才启用。
- **待定原因**：Q4 明确「幂等/重试/超时/取消的具体参数」属 T13 设计范围但需 T4 连通性输入（n8n webhook 节点重试行为、execution id 回传时机均未验证）；`workflowRunId` 生成方（GoodJob 下发 vs n8n 生成回传）在 Q4 未裁定前，本设计**默认建议 GoodJob 生成下发**（理由：GoodJob 持有关联与审批语境、可前置幂等登记），最终以 T4/T11 结论为准——**标注：开放项，待定**。
- 重放处理：同幂等键重复投递返回 200 + `replayed: true`，不重复执行业务副作用。

### 2.4 响应语义草案

| HTTP | 含义 |
| --- | --- |
| 200 | 已受理并处理完成；重放场景附 `replayed: true` |
| 202 | 已受理但高风险动作进入审批挂起（§7），审批结果不回 n8n，由 GoodJob 侧推进 |
| 401 | 签名校验失败（§3），不处理 body |
| 404/410 | `workflowRunId` 无法关联（未登记或已归档） |
| 422 | schema 校验失败 |
| 503 | `outbound.request` 在三入口治理完成前的固定响应（§8） |

---

## 3. 回调签名校验方案（复用 integration-credential-vault.ts AES-GCM 思路）

### 3.1 密钥派生（复用 vault 思路）

`integration-credential-vault.ts` 的核心思路是：主密钥 ≥32 字符 → SHA-256 派生密钥 → 以上下文四元组作 AAD 绑定用途，防止密文跨上下文挪用（vault :3-10/:18-19）。回调签名方案复用同一思路做**密钥派生与用途绑定**：

- 新增环境变量 `N8N_CALLBACK_SIGNING_KEY`（≥32 字符，独立于 `INTEGRATION_CREDENTIAL_KEY`，避免与凭据加密域交叉）；派生：`key = HMAC-SHA256(keyFromMaster(master), "goodjob-n8n-callback-v1\n<deploymentId>")`——与 vault 的 `keyFromMaster` + `aad(context)` 结构同源，与 `integration-webhook.ts:9 deriveWebhookSecret` 的上下文派生模式一致。
- 派生结果仅用于 HMAC 签名验签（回调信道是对称共享密钥场景，签名而非加密；n8n 侧用同一派生密钥产出签名）。若未来 Q3 裁定需对回调 payload 本体加密（如含客户敏感数据），则在该派生密钥上沿用 vault 的 AES-256-GCM `v1.<iv>.<tag>.<payload>` 封装——本设计预留，不实现。

### 3.2 签名头与防重放（对齐既有 verifyHmacWebhookSignature 格式）

- 请求头：`X-GoodJob-Signature: t=<unix秒>, v1=<hex(hmac-sha256)>`；签名串 = `${t}.${nonce}.${rawBody}`（与 `integration-webhook.ts:56-60` 完全同构，统一全仓 webhook 签名格式）。
- `nonce`：n8n 侧每次投递生成的随机值（≥16 字符，`[A-Za-z0-9._:-]`）；GoodJob 侧校验格式 + **nonce 重放缓存**（Redis `SETNX` + TTL ≥ 2×容差窗口；Redis 不可用时的本地降级缓存方案待 Q2 拓扑定夺——**留白**）。
- 时间戳容差：默认 ±300s（对齐 integration-webhook.ts:53 缺省值），超窗拒绝。
- 密钥轮换：支持当前密钥 + 前任密钥双验窗口（轮换期 ≤ 容差×2），轮换流程属实现任务。

### 3.3 校验失败行为（R6 红线）

1. 任何失败（格式错/超窗/签名不符/nonce 重放）→ 统一 401 + 通用错误文案，**不区分具体失败原因**（防探测），不解析 body，不产生任何业务副作用。
2. 记录安全审计事件（来源 IP、nonce、payloadHash、失败码），供权限审计视图消费。
3. 连续失败达到阈值触发临时封禁（限流器草案）。
4. 校验失败**永不降级放行**：不存在「签名失败但内网可信所以放行」的分支（Q2 网络白名单不是身份凭证，只是纵深防御一层）。

---

## 4. 双向关联 ID 设计（workflow_run_id / agent_task_id / mission_id）

### 4.1 三个 ID 的语义

| ID | 含义 | 生成方 | 生命周期 |
| --- | --- | --- | --- |
| `workflowRunId` | 一次 n8n 工作流实例在 GoodJob 侧的关联锚点 | **建议 GoodJob 生成**（`wfr_` + UUID），触发时随 payload 下发；**Q4 未定，开放项待定** | 触发前登记 → 终态后归档保留 |
| `missionId` | GoodJob Mission/AgentRun id（既有 `types.ts:7` 状态机） | GoodJob `createAgentPlan` | 既有机制，不改 |
| `agentTaskId` | Agent 任务 id；**为 M-9 `opc_agent_task` 预留，当前可空** | 待 T10/T14 定义 | 预留 |

### 4.2 关联数据结构与存储建议（**建议建 `opc_*` 表，但建表需另行设计评审，本任务不建表**）

按 11 清单硬约束与 24 号 A-14 语义补充，以下仅为字段设计建议（表名候选 `opc_n8n_engine_link`），**不执行任何 DDL**，待 T10/T14/T16 字段确定后随 M-9 设计评审一并裁定：

```
opc_n8n_engine_link（建议字段，未建表）
  id                     PK
  workflow_run_id        unique            -- GoodJob 生成
  n8n_execution_id       unique, nullable  -- 首个回调/查询回填（4.3）
  n8n_workflow_id        -- n8n 侧工作流 id（配置映射）
  workflow_code                            -- 金方砖注册名
  mission_id             nullable, index   -- 双向查询键 A
  agent_task_id          nullable, index   -- 双向查询键 B（预留）
  trigger_actor_id                         -- 发起者（用户/Agent/Scheduler 语境）
  observed_n8n_status    -- n8n 状态的观测镜像（非权威，§6）
  observed_at
  last_event_type / last_event_at          -- 最近回调摘要
  dispatch_status                          -- goodjob→n8n 派发镜像（§1.4）
  cost_usage_ref         nullable          -- 指向成本事件（T16，约束 3）
  created_at / updated_at
```

存储通道建议：短期先随既有 `CrmStore` 双实现模式落内存+MySQL 同构记录（不新建表、复用现有集合/表迁移机制之外的评审流程由 M-9 决定）；**是否独立建 `opc_*` 表由后续设计评审裁定，本任务不建表、不写迁移。**

### 4.3 双向查询路径

- **GoodJob → n8n**：`missionId`（或 `agentTaskId`）→ 按 mission_id 索引查 link 记录 → 取 `n8nExecutionId` → T15 Monitor 可调 `getExecution` 拉快照或读观测镜像。
- **n8n → GoodJob**：回调携 `workflowRunId` → 查 link → 得 `missionId/agentTaskId` → 路由到对应 Mission 上下文；`n8nExecutionId` 亦建唯一索引，支持 n8n 侧仅知 execution id 的补偿查询。
- **延迟回填**：webhook-trigger 形态下 n8n 可能不即时返回 executionId——`workflowRunId` 为唯一可靠锚点，首个回调或首次 `getExecution` 成功后回填 `n8n_execution_id`；回填前 link 状态置 `awaiting_execution_id`。
- **孤儿回调**：`workflowRunId` 查无记录 → 410 + 审计事件，不自动建关联（防止伪造/错投污染）。

---

## 5. 状态权威来源表落地规则（24 号 §6.1 约束 2）

### 5.1 状态映射表（n8n execution → GoodJob 观测镜像）

| n8n execution 状态（权威在 n8n） | link 观测镜像字段值 | 适配层动作 | **禁止动作** |
| --- | --- | --- | --- |
| new / running | `observed_n8n_status = running` | 更新镜像 + last_event | 禁止改动 Mission/Step 状态字段 |
| waiting（等待输入/子流程） | `running`（附 waiting 标记事件） | 通知层事件（供 Supervisor 感知） | 禁止自动推进 Mission |
| succeeded | `succeeded` | 发 Mission 侧结果事件（node.result 已回传则附载荷）；**Mission 是否转 completed 由 GoodJob 自身状态机决定** | 禁止直接把 Mission 置 completed |
| failed / crashed | `failed` | 发失败事件供 Supervisor 决定重试/转人工（R5 语义） | 禁止直接把 Mission 置 failed |
| canceled | `canceled` | 记录取消来源（本端 cancelExecution 产生的取消需对账） | 禁止覆盖 Mission 已有终态 |
| unknown / 回调缺失超时 | `stale`（T15 探测） | 只标观测异常，不推断终态 | 禁止凭超时「推断」n8n 终态并写入 |

反向（GoodJob Mission 状态 → n8n）：**不存在自动反向同步**。GoodJob Mission/AgentTask/执行结果状态权威在 GoodJob，适配层不调用 n8n 修改其 execution 状态；唯一例外是用户/Agent 显式发起的取消（§1.2 `cancelExecution`），该操作记审计并留下 cancelled_by_goodjob 对账标记。

### 5.2 冲突处理规则

1. **镜像≠权威**：link 表所有 `observed_*` 字段都是镜像，任何读取方（Monitor/前端）展示时必须区分「n8n 权威状态（经适配层只读透传）」与「GoodJob 权威状态」，不得混写为一个字段。
2. **冲突事件**：语义矛盾时（如 n8n=failed 但对应 GoodJob Step 已 succeeded，或同一 executionId 收到互斥终态事件）→ 写冲突审计事件 + 冻结该 link 的镜像更新（保留双方原始值），交 T15 Monitor 对账界面裁决；**自动 last-writer-wins 被禁止**。
3. **晚到事件**：n8n 终态事件晚于 GoodJob 侧人工裁决到达 → 只追加事件日志，不回滚任何已发生的 GoodJob 侧状态。
4. **适配层自身无状态机权威**：适配层仅维护 `dispatch_status`（派发信道健康）与 `observed_*`（镜像）两类字段，二者均不被任何业务读取方当作业务终态使用。

---

## 6. 权限审批强制点（R6 / A-7）

n8n 回调处理管线（顺序即强制顺序，前一步失败即终止）：

```
raw body 缓存 → ①签名校验(§3) → ②schema 校验(§2.2) → ③幂等判重(§2.3)
→ ④关联解析(workflowRunId→mission/agentTask, §4.3, 孤儿即拒)
→ ⑤风险分级 → ⑥a 低风险(只读/内部写) 直接处理
             ⑥b 高风险(对外写/审批级) → ⑦既有审批机制挂点 → 202 受理
→ ⑧副作用执行(全部经 GoodJob 既有通道, 不经 n8n)
```

- **风险分级表（草案）**：高风险 = `outbound.request`（对外发信）、取消他人 execution、任何落库到业务单据的写入；低风险 = execution 生命周期回传、`cost.usage`、只读 node.result。分级表待 T14 Supervisor 与 IAM 能力目录收敛——**标注：草案**。
- **三层既有审批挂点复用**（02 §3.2，不新建审批机制）：① Run 级 `awaiting_confirmation`/`askUser` 审批事件（ai-agent.ts:1505 形态）；② AgentTrigger 规则 `approval` 模式（types.ts:137）；③ 业务单据 submit-approval 流（iam approval-*）。适配层 ⑥b 一律转入其一，**不得新建第四条审批通道，更不得由 n8n 回调参数「自带审批通过标记」绕过**——回调信封中的任何 approval/confirmed 字段一律忽略（防伪造）。
- **身份模型**：回调是引擎身份（经 §3 签名确立），不是用户身份；凡涉及用户语境的动作，必须经 link 记录的 `trigger_actor_id` 映射回 GoodJob actor，并走与内部调用完全相同的 IAM 校验；无法映射的匿名动作只允许落在低风险档。
- **审计**：⑥b 每次进入审批挂起记录审计事件（workflowRunId、风险档、挂点类型、actor），供权限审计（17号-A7）消费。

---

## 7. 对外发送唯一出口接口位（Z4 / 24 号 §6.1 约束 4）

**现状声明（不得把现状说成目标态）**：当前对外邮件发送存在三入口（`sendOutboundEmail` server-core.ts:972、`dispatchOutboundEmail` :1216、`sendProspectBatchEmail` :1425），未经统一出口治理。**三入口治理（统一审批、限额、回执、审计、成本归集）完成前，「对外发送归 GoodJob 唯一出口」属目标态，本任务不实现任何邮件发送调用。**

目标态接口形状（仅类型预留于 `n8n-adapter-types.ts`，无实现）：

```ts
interface N8nOutboundGateway {
  requestOutboundEmail(request: N8nOutboundEmailRequest): Promise<N8nOutboundReceipt>;
  requestOutboundNotification(request: N8nOutboundNotificationRequest): Promise<N8nOutboundReceipt>;
}
```

- 回调 `outbound.request` 事件在未来实现时唯一路由到该 Gateway；Gateway 内部再接统一出口（治理后的单入口）。
- **过渡期行为**：`outbound.request` 一律返回 503 `N8N_OUTBOUND_NOT_AVAILABLE` 并审计记录，n8n 工作流不得配置邮件节点直发（Z4 裁定）；部署核查清单（D-4）中应加入「n8n 工作流无 SMTP/邮件节点直发」检查项——建议项，落地属 T11/实施清单。
- 本任务**不改动**三个既有入口的任何代码。

---

## 8. 仅自有代码声明（L-4 / 场景 6 合规）

- 适配层全部为 GoodJob 仓库内自有源码：类型文件 `backend/src/opc/n8n-adapter-types.ts` 与未来实现文件（建议 `backend/src/opc/` 下，路径随 24 号 §6.1 约束 8 统一）。
- 不复制 n8n 源码、不 fork、不打包 n8n 构建产物或自制镜像进交付物；n8n 以客户/项目直接从官方渠道获取的独立部署实例存在（D-1）。
- 与 n8n 的全部交互仅为公开 API/HTTP webhook（16 号场景 3 「仅后端通信」允许形态）；不使用任何 license key 功能（L-6）。
- 本设计与 16 号六场景裁定对照：不引入场景 4（客户配置入口）、场景 5（嵌入/白标）、场景 6（源码/镜像分发）任何形态。

---

## 9. 开放问题清单（显式留白，等待 T4/T11 输入）

| # | 开放项 | 关联 | 等待输入 | 本设计采取的处理 |
| --- | --- | --- | --- | --- |
| OQ-1 | **网络拓扑**：n8n 与 GoodJob 同机（Compose 内网）还是分机；回调地址/端口暴露/反向代理/`approvedHosts` 如何覆盖 n8n 出站；Redis 不可用时 nonce 缓存降级方案 | Q2 | T4 部署验证 | 回调路径、限流、出站白名单均为草案；`assertPublicHttpUrl` 对内网 n8n 的豁免策略留白 |
| OQ-2 | **凭据托管**：`N8N_API_KEY` 与回调签名密钥的持有边界；n8n 节点直连外部系统时凭据由谁持有、如何审计 | Q3 | T11 唯一执行方裁定 | 本设计只约定 GoodJob 侧密钥经 vault 同源加密存储；n8n 侧凭据边界留白 |
| OQ-3 | **幂等与关联 ID 参数**：`workflowRunId` 生成方（本设计默认建议 GoodJob 下发）、`eventId` 由 n8n 生成是否可靠、重试/超时/取消具体参数、兜底幂等键是否启用 | Q4 | T4 连通性验证 + T11 | 所有相关字段已标注「待定」；已定底线仅一条：`workflowRunId` 端到端贯穿（§1.4） |
| OQ-4 | 回调端点注册位置与 server.ts 注册顺序（新增 `registerN8nAdapterRoutes` 的插入点） | — | 实现任务 | 本任务不修改 server.ts |
| OQ-5 | `opc_n8n_engine_link` 建表与存储通道（独立表 vs 既有集合） | M-9 | T10/T14/T16 字段确定后的设计评审 | 本任务不建表、不执行 DDL |
| OQ-6 | 高风险动作分级表与审批挂点的最终映射 | R6 | T14 Supervisor 设计 | §6 分级表为草案 |
| OQ-7 | 约束 5 复核规则提示：若 T4 结果与本设计假设（webhook 重试语义、execution id 回传时机等）冲突，按 24 号 §6.1 约束 5 暂停受影响部分并定向复核，不自动推翻 | Q6 | T4 | — |

---

## 10. 交付与验证记录

| 项 | 结果 |
| --- | --- |
| 主交付 | 本文件（新增，未改动 docs/ 既有文件） |
| 辅交付 | `backend/src/opc/n8n-adapter-types.ts`（纯类型，无运行时逻辑、无副作用、无外部 import） |
| 禁止项遵守 | 未修改 server.ts；未实现任何 webhook handler/路由挂载；未发起网络请求；未建表/未执行 DDL；未触碰 ai-agent.ts；未 git commit/push |
| 验证 | ① `npx tsc --noEmit`（backend）退出码 0，类型文件编译通过；② `node scripts/repo-index-cli.mjs check` 退出码 0，结论「一致」（585 端点基线未漂移）；③ docs/ 仅新增本文件，未改动既有文件 |

## 更新记录

| 版本 | 日期 | 作者 | 变更 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-14 | T13 任务执行智能体（接口设计先行，M-5） | 初版：API client 接口与错误分类、回调契约与幂等键（Q4 待定标注）、签名校验方案（vault AES-GCM 思路复用）、双向关联 ID 与 opc 表字段建议（不建表）、状态权威来源落地规则、R6 审批强制点、Z4 唯一出口目标态接口位、开放问题 OQ-1~OQ-7。 |

*本文件为只读新增文档 + 一个纯类型文件；未修改任何既有文件，未启动适配层运行时实现。*
