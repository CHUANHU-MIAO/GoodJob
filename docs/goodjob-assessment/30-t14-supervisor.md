# 30 · T14 Agent Supervisor 设计与实现说明（M-2，2026-12-14）

- **任务编号**: T14（17 号 §3 排序；24 号 §7.1 路线第 3 顺位）
- **日期**: 2026-12-14
- **状态**: 实现完成，待评审
- **依据**: 24 号边界决策记录 R5（批准项 A-6 **附条件批准**）+ §6.1 **约束 1**（Supervisor 边界铁律）+ **约束 2**（状态权威来源表）+ §7.1（T14 依赖 R2/Z1 范围约束、R4 包装复用、T13 契约）；17 号架构映射报告 M-2（"AgentTriggerRunner 仅事件→Mission 工厂、agent-jobs.ts 队列，均非治理层"）；28 号 T10 Agent Registry 交付；29 号 T13 适配层契约
- **产物**: `backend/src/opc/agent-supervisor.ts`（实现 + 类型）、`backend/src/opc/agent-supervisor-test.ts`（单元测试，16 组断言）、本说明
- **纪律声明**: 本任务未修改 `server.ts`（不挂载路由，挂载随后续集成统一进行并同步索引）；**未触碰 `ai-agent.ts` 执行内核**（本文件不 import 该模块，运行时零依赖）；未新增任何轮询循环（无 timer/setInterval，重试为显式触发 + 创建期有限内联退避）；未执行任何 SQL/DDL、未创建任何数据库表；未发起网络请求；未执行 git commit/push。
- **并发说明**: 执行期间工作区出现另一任务的并行改动（`agent-model-governance*`、`ai-model-runtime.ts`、`server-core.ts`、`types.ts`、`outbound-mail-gateway*`、docs 31/32），本任务未触碰上述文件；本任务全部验证在含并行改动的当前工作区状态下复跑通过。

---

## 1. 范围界定（R5 / 24 号 §6.1 约束 1 对齐）

Supervisor 只做 **Agent 级任务分派** 五件事，对应实现如下：

| # | 职责 | 实现入口 |
| --- | --- | --- |
| 1 | Agent 选择 | `selectOpcAgentCandidate`：按任务需求（skills/knowledge/tools/models/permissionCodes）与岗位声明逐维求差 + `getAgentSkill` 可解析性校验 + `hasIamPermission` 权限码求交；覆盖率排序（覆盖率降序 → 编码升序，确定性） |
| 2 | 权限检查 | 三层闸门：① `agent.use` 前置闸（hasIamPermission）② 选择期需求权限码求交 ③ 派单闸门复用 T10 `planOpcAgentDispatch` → `resolveOpcAgentPositionCapabilities`（岗位声明的**全部**权限码必须已授予操作者，权限审批不得绕过） |
| 3 | 任务协调 | `dispatchOpcAgentTask`：taskKey 幂等 → 选择 → 闸门 → 并发熔断（`maxConcurrentMissions`，首期串行/有限并行）→ 经注入工厂创建 Mission → 关联留痕 |
| 4 | 失败恢复 | `reportOpcSupervisorMissionFailure`（失败上报）→ `retryOpcSupervisorDispatch`（首期有限重试，显式触发非轮询）→ 重试耗尽自动转人工 `escalateOpcSupervisorDispatch` / 人工处置 `resolveOpcSupervisorEscalation` |
| 5 | 审计关联 | `OpcSupervisorAuditEvent`：每次分派/重试/转人工/拒绝均留痕（谁派给谁、为什么、依据什么能力 `capabilityBasis`、Mission id、attempt） |

**明确不做**（约束 1 / R2 / Z1）：通用流程画布、跨系统 DAG、独立跨系统流程状态机（跨系统编排唯一归 n8n）；大规模并发调度（`maxConcurrentMissions` 熔断封顶）；不新增第 13 套轮询循环。

## 2. 分派流程（顺序即强制顺序，任一步失败即终止并留痕）

```
① 输入校验（zod，taskKey 团队内幂等键）
→ ② taskKey 幂等判重（命中直接返回既有分派，无副作用）
→ ③ agent.use 权限闸门（hasIamPermission）
→ ④ Agent 选择（selectOpcAgentCandidate：能力匹配 + 权限求交；preferredPositionId 必须命中有效候选）
→ ⑤ T10 派单计划（planOpcAgentDispatch：能力全量可解析性强校验 + 岗位声明权限码授予校验 + goalTemplate 组装）
→ ⑥ 并发熔断（dispatched/retrying 占用计数 ≥ maxConcurrentMissions 即拒绝，首期不超派）
→ ⑦ Mission 创建（注入工厂包装内核；创建失败按 maxAttempts（1-5，默认 2）有限内联重试）
→ ⑧ 审计留痕（dispatched / mission_create_retry / escalated）
```

失败恢复子流程（Mission **执行期**失败，由集成层/后续 Monitor 显式上报，本模块不探测）：

```
reportOpcSupervisorMissionFailure
  → attemptCount < maxAttempts：置 retrying，留痕 retry_scheduled（等待显式重试）
  → 额度耗尽：自动转人工（open escalation 记录 + dispatch 置 escalated）
retryOpcSupervisorDispatch（显式触发）
  → 重新经工厂创建新 Mission，更新 missionRunId，留痕 retry_dispatched / retry_failed
  → 创建再失败且额度耗尽 → 自动转人工
resolveOpcSupervisorEscalation（处置人或 agent.manage）
  → escalation resolved + dispatch resolved（终态），留痕 escalation_resolved
```

### 2.1 状态机（仅 Agent/Mission 级，权威归 GoodJob）

```
分派记录（Supervisor 协调态，非 Mission 本体权威）：
  dispatched ⇄ retrying → escalated → resolved（终态）
  （创建重试耗尽直接 → escalated）
转人工记录：open → resolved
Mission 本体状态机：完全归内核 ai-agent.ts（agr_*），Supervisor 只存 missionRunId 关联，
  不覆盖、不复制内核状态（约束 2：Mission 状态权威 GoodJob 内核）
n8n 侧状态：本模块不触碰；跨引擎关联归 T13 适配层（约束 2 / 29 号 §5）
```

## 3. 与 T10 Agent Registry 的对接点

| 对接点 | 用法 |
| --- | --- |
| `selectOpcAgentCandidate` 输入 | `registry.listOpcAgentPositions()`（active + 团队可见，对齐 T10 访问语义） |
| `getAgentSkill`（17号-A4 复用） | 选择期技能引用可解析性校验 |
| `hasIamPermission`（17号-A7 复用） | 选择期需求权限码求交 + `agent.use` 闸门 + 转人工/重试操作权限 |
| `planOpcAgentDispatch` | 派单闸门 + goal 组装 + `maxConcurrentMissions`/`escalationUserId`/`requireApprovalForExternalWrite` 参数 |
| `resolveOpcAgentPositionCapabilities`（经 plan 间接调用） | 岗位声明**全部**权限码必须已授予操作者的强制点；knowledgeRefs 全量可解析性强校验（选择期不重复实现） |
| 28 号 OQ-4 落定 | `planOpcAgentDispatch` 的 goal 拼装**直接采用**（本期不经 `compileAgentGoalSpec` 二次解析，内核规划阶段自带目标域解析） |

## 4. 与 T13 n8n 适配层契约的对接点（本期仅对接约定，无运行时 n8n 调用）

| 对接点 | 约定 |
| --- | --- |
| 关联 ID（29 号 §4） | `conversationId = agc_supervisor_<dispatchId>` 随 Mission context 下发内核，与 `missionRunId` 一起构成未来 `opc_n8n_engine_link` 的 `mission_id` 双向查询键来源 |
| 状态权威（29 号 §5 / 约束 2） | Supervisor 分派记录为 GoodJob 侧协调态，**不消费 n8n 观测镜像，不覆盖内核 Mission 状态**；T13 回调 `execution.failed` 未来由集成层映射为 `reportOpcSupervisorMissionFailure` 调用 |
| 审批强制点（29 号 §6 / R6） | `requireApprovalForExternalWrite=true` 的岗位派单以 `automationPolicy="approval"` 进入内核既有审批通道（ai-agent.ts 内挂点），**不新建第四条审批通道**；n8n 回调参数不得绕过 |
| 风险分级表（29 号 OQ-6） | Supervisor 派单侧默认口径：外部写岗位（requireApprovalForExternalWrite=true）→ approval 档；其余 → internal 档，供分级表收敛参考 |

## 5. 与 AgentTriggerRunner 的关系（建议：共存过渡 → 长期收编，本期不实施）

- **现状定位**：`AgentTriggerRunner`（agent-triggers.ts:166）是"事件扫描 → Mission 工厂"的轮询 Runner，`agent-jobs.ts` 是获客域任务队列；二者均无选择/权限/熔断/转人工/审计，不构成治理层（17 号 M-2 判定）。
- **共存（本期）**：Supervisor 不接管 Runner 触发，不改动其任何代码；二者工厂形态同构（`AgentTriggerMissionFactory` ↔ `OpcSupervisorMissionFactory`）。
- **收编建议（后续集成任务，非本期）**：
  1. 短期：`AgentTriggerRunner` 的 `createMission` 工厂改由集成层以 Supervisor 派单入口组装（事件 fact 作为 taskKey 需求输入），触发节奏仍归 Runner（R1 裁定流程级触发归 n8n 后该 Runner 属"既有域内部 Runner 封顶"范围，不新增同类）；
  2. 长期：规则触发的派单决策（选岗/权限/熔断/转人工/审计）统一走 Supervisor，`AgentTriggerRunner` 退化为纯事件探测器；`agent-jobs.ts` 队列维持获客域现状，不并入（Q5 三套任务机制收敛问题留给 T15/Monitor 设计时讨论）。
- 本建议仅为设计意见，未对两者做任何代码改动。

## 6. 内核包装方式与缺口（R4 / A-5）

**包装方式**：`OpcSupervisorMissionFactory` 注入式工厂，集成侧组装为
`(actor, goal, context) => createAgentPlan(store, actor, goal, context)`（同 server-core.ts:6800 对 AgentTriggerRunner 的组装形态）；Supervisor 模块本体**不 import ai-agent.ts**，无内核版本耦合。

**内核包装缺口（已登记，不强改内核）**：

| # | 缺口 | 现状影响 | 本期处理 |
| --- | --- | --- | --- |
| G-1 | 内核无"派单后自动执行到终态"的入口：`createAgentPlan` 只产出计划，步骤执行需 `executeAgentStep`（带签名/确认）或 `AgentBackgroundRunner`（既有轮询 Runner，禁止再新增轮询） | Supervisor 首期保证"创建 + 关联 + 协调态"；**步骤级自动推进依赖既有 AgentBackgroundRunner**（server-core 已挂载），Supervisor 不复制该机制 | 集成侧挂载时由组装方决定是否把派单工厂接到既有 Runner 生态；本期不新增轮询 |
| G-2 | 内核无 Mission 终态回调/通知钩子：失败上报 `reportOpcSupervisorMissionFailure` 需外部方调用（未来 Monitor/T15 或集成层），内核不会主动通知 Supervisor | 失败恢复依赖调用方接入；未接入前失败不会自动转人工 | 显式上报 API 已就绪；T15 统一观测层是预期接入方（29 号 §5：n8n failed 事件亦汇入） |
| G-3 | `AgentPlanContext` 无派单元数据字段（positionId/taskKey 无法随 Mission 落库） | 分派 ↔ Mission 关联本期靠 `conversationId = agc_supervisor_<dispatchId>` + Supervisor 侧 missionRunId 双写 | 够用；若 T17 评审要求强关联，需内核扩展 context 字段（登记，不强改） |

## 7. 复用点清单

| 复用设施 | 文件 | 用途 |
| --- | --- | --- |
| 17号-A7 IAM 权限校验 | `backend/src/auth.ts` `hasIamPermission` | agent.use 闸门、需求权限码求交、失败上报/重试/转人工操作权限 |
| 17号-A4 技能检索 | `backend/src/agent-skills.ts` `getAgentSkill` | 选择期技能引用可解析性 |
| T10 Registry | `backend/src/opc/agent-registry.ts` `planOpcAgentDispatch`/`listOpcAgentPositions`/`findOpcAgentPositionById` | 候选集、派单计划、escalationUserId 读取 |
| 内核工厂形态 | `backend/src/agent-triggers.ts` `AgentTriggerMissionFactory` | 注入式工厂形态对齐（不引运行时依赖） |
| 校验/存储/测试模式 | `agent-registry.ts` / `agent-registry-test.ts` | zod strict schema、CrmStore 式双实现、断言脚本式测试 |

## 8. `opc_agent_dispatch` / `opc_agent_dispatch_audit` / `opc_agent_escalation` 字段设计草案（不执行）

完整草案以数据结构内置于实现（`OPC_AGENT_SUPERVISOR_MYSQL_FIELD_DESIGN_DRAFT`，3 表逐字段，供 T17 评审程序化引用）。要点：分派表 `UNIQUE(team_id, task_key)` 幂等；审计表事件追加式；转人工表 `escalation_user_id` 可空（空 = 仅标记未指定处置人）。**不执行任何 DDL**（11 清单硬约束 / A-14 语义补充）。

## 9. 验证结果

| 项 | 命令 | 结果 |
| --- | --- | --- |
| tsc 编译 | `npx tsc -p tsconfig.json --noEmit`（backend） | ✅ 通过（0 错误；未执行完整 build，避免触发 dist 清理保护钩子） |
| 测试文件类型检查 | `npx tsc --noEmit --strict --target ES2022 --module NodeNext --moduleResolution NodeNext --skipLibCheck --esModuleInterop src/opc/agent-supervisor-test.ts` | ✅ 通过 |
| 新增测试 | `node scripts/run-with-env.mjs NODE_ENV=test npx tsx backend/src/opc/agent-supervisor-test.ts` | ✅ 通过（16 组断言：选择匹配/能力不匹配/权限求交失败/agent.use 拒绝/派单审计/幂等/并发熔断/创建重试/重试耗尽转人工/失败上报-重试-转人工-处置闭环/手动转人工权限闸/失败上报状态闸/指定岗位拒绝/MySQL 预留抛错/字段草案） |
| 既有测试回归 | `agent-triggers-test` / `ai-agent-test` / `agent-workflow-test`（run-with-env + tsx 单跑） | ✅ 全部通过（exit 0×3） |
| 索引一致性 | `node scripts/repo-index-cli.mjs check` | ✅ 结论"一致"（exit 0，HEAD `5f0b8ec`，585 端点基线未漂移） |

## 10. Open Questions

1. **G-1 执行编排落点**：派单后的步骤级自动推进是否复用既有 `AgentBackgroundRunner`（零新增轮询）还是等待 T15 统一观测层统一接管？属集成挂载任务（随路由挂载一并定）。
2. **G-2 失败上报接入方**：Mission 终态→Supervisor 失败上报的通知通道由 T15 Monitor 统一实现还是集成层逐点接线？倾向 T15（统一观测层，29 号 §5 n8n failed 事件同源汇入）。
3. **G-3 关联字段强化**：是否需要内核 `AgentPlanContext` 增加派单元数据字段（positionId/taskKey/attempt），还是 `conversationId` 关联通道已满足审计与 T13 双向查询？随 T17 建表评审定。
4. **重试语义细化**：首期有限重试为"重新创建 Mission"；是否需要"同 Mission 步骤级重试"（内核已有 checkpoint/恢复机制，`resumeAgentMission`/`restoreAgentMissionCheckpoint`）由 Supervisor 编排？留待 T15/实际运行数据后定。
5. **转人工队列的消费面**：escalation 记录目前仅内存 + 预留表设计；人工处置界面（列表/认领/改派）归前端任务，未在本期范围。
6. **并发熔断口径**：`maxConcurrentMissions` 以 Supervisor 分派占用计数（dispatched/retrying）为准，未直接统计内核 running Mission；是否需要与内核实际运行态对账，随 T15 观测层定。
7. **opc_* 表评审**：随 T17（T10/T14/T16 字段确定后）统一评审；本模块 MySQL 实现维持接口层预留抛错。

## 11. 更新记录

| 版本 | 日期 | 作者 | 变更 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-14 | T14 Supervisor 执行 Agent | 初版：实现 `backend/src/opc/agent-supervisor.ts` + 单元测试 + 本设计说明；未建表、未挂路由、未动 server.ts / ai-agent.ts / store.ts，无 git 操作。 |
