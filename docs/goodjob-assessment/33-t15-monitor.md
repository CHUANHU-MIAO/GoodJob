# 33 · T15 Monitor 统一观测层设计与实现说明（M-3，2026-12-14）

- **任务编号**: T15（17 号 §3 排序；24 号 §7.1 路线第 4 顺位）
- **日期**: 2026-12-14
- **状态**: 实现完成，待评审
- **依据**: 24 号边界决策记录 R7/R8（批准项 A-8/A-9 附条件批准）+ §6.1 **约束 2**（状态权威来源表）+ §7.1 **T15 行铁律**（统一观察两侧运行状态，不新增独立轮询机制——不新增第 13 套轮询循环）+ 29 号 T13 关联 ID/状态权威落地规则 + 30 号 T14 G-2 缺口（Mission 终态回调接收端）+ 32 号 T16 usage 采集落点（agentUsageLedgerFeed）
- **产物**: `backend/src/opc/agent-monitor.ts`（实现 + 类型）、`backend/src/opc/agent-monitor-test.ts`（单元测试，24 组断言）、本说明
- **纪律声明**: 本任务未修改 `server.ts`（不挂载路由）；未触碰 `ai-agent.ts`；未修改任何已交付 opc 文件（agent-registry / agent-supervisor / n8n-adapter-types / outbound-mail-gateway / agent-model-governance 均只读复用）；**未新增任何轮询循环（0 个 setInterval/setTimeout/timer，全部事件驱动显式接入）**；未发起网络请求；未建表/未执行 DDL（镜像/对账/事件/终态记录全部 memory store，MySQL 仅接口层预留抛错 + 字段草案常量）；未 git commit/push。

---

## 1. 事件源清单（事件驱动聚合，全部为显式接入，无定时产生）

| # | 事件源 | 来源（精确到文件/函数） | 接入方式 | Monitor 入口 |
| --- | --- | --- | --- | --- |
| E-1 | Supervisor 分派审计 | `backend/src/opc/agent-supervisor.ts` → `OpcSupervisorAuditEvent`（`dispatchOpcAgentTask`/`reportOpcSupervisorMissionFailure`/`retryOpcSupervisorDispatch`/`escalateDispatchInternal`/`resolveOpcSupervisorEscalation` 产生，经 `saveAuditEvent` 落 store） | 集成层在审计产生后显式推送（只读复制进统一事件日志；**不轮询 supervisor store**） | `ingestOpcMonitorSupervisorAuditEvent(monitor, event)` |
| E-2 | Mission 终态回调（G-2） | 30 号 §6 缺口：内核 `ai-agent.ts` 无终态钩子；预期接入方为内核挂点 / n8n 回调映射（29 号 §5 `execution.failed`）/ 集成层 / 人工 | 接收端（本任务只做接收与记录，不在内核挂钩子、不改 Supervisor 代码） | `receiveOpcMonitorMissionTerminal(monitor, supervisor, registry, actor, input)` |
| E-3 | n8n execution 状态观测 | 未来 T13 实现：回调 `N8nCallbackEnvelope`（`execution.*`）或 `getExecution` 快照（`N8nExecutionSnapshot`，`n8n-adapter-types.ts`） | 接收端（只更新 observed_\* 镜像；n8n 状态权威在 n8n） | `applyOpcMonitorN8nObservation(monitor, input)` |
| E-4 | n8n cost.usage 回传 | 未来 T13 回调 `cost.usage` 事件（`N8nCallbackEnvelope.costUsage`，字段定义属 T16） | 接收端（只登记事件 + `costUsageRef` 引用位，不换算不归集） | `recordOpcMonitorN8nCostUsage(monitor, input)` |
| E-5 | GoodJob 模型 usage | `backend/src/agent-model-governance.ts` → `agentUsageLedgerFeed(store, actor, { runId?, sinceIso? })`（32 号 §4 接口位；落库点 `callGovernedAgentModel`） | **查询时只读拉取**（拉取发生在查询调用内，非轮询；金额换算/账本聚合归 Cost Ledger） | `getOpcMonitorCostObservation(store, actor, options)` |

统一事件日志 `OpcMonitorEvent`（追加式，kind ∈ supervisor_audit / mission_terminal / n8n_observation / n8n_cost_usage）按来源 `eventId` 幂等判重，重放只标 `replayed: true`（29 号 §2.3 重放语义；幂等键格式 Q4 待定前由来源 id 兜底）。

## 2. 状态权威对照落地表（24 号 §6.1 约束 2 逐行落地）

| 状态对象（约束 2 原文） | 权威来源 | Monitor 落地方式 |
| --- | --- | --- |
| n8n 工作流实例状态 | n8n | `OpcN8nMirrorRecord.observedN8nStatus` 为**观测镜像**（`applyOpcMonitorN8nObservation` 仅由 n8n 侧事件驱动更新）；统一视图 `n8n` 区块展示并标注"镜像非权威"（29 号 §5.2 规则 1） |
| n8n 节点执行状态 | n8n | 本期不镜像节点级状态（T13 `N8nExecutionSnapshot.nodeSummary` 预留；Monitor 不落节点级镜像，避免与 n8n 权威二次失真）——登记为 open question OQ-4 |
| Agent 任务状态 | GoodJob | `OpcSupervisorDispatchRecord` 只读透传（统一视图 `goodJob.dispatch`）；Monitor 不写不复制 |
| Mission 状态 | GoodJob（内核） | 内核状态**不 import ai-agent.ts**，经注入式 `OpcMonitorMissionStateReader` 只读透传（统一视图 `goodJob.missionState`，返回 `{status, updatedAt}`）；未注入时为 null，不推断 |
| Agent 执行结果 | GoodJob | Mission 终态经 G-2 接收端记录为 `OpcMissionTerminalEvent`（回调记录，非权威）；权威仍在内核 |
| 跨引擎关联状态 | GoodJob 适配层负责关联，不覆盖双方原始状态 | 统一视图 `correlation` 区块只做三键关联汇总；镜像冻结/对账不影响任何一侧原始记录 |

**映射规则**（29 号 §5.1）：`waiting → running`（事件日志附 waiting 标记）；`unknown → stale`（观测异常，不推断终态）；`failed/crashed → failed`；`succeeded/canceled` 原值镜像。

## 3. 镜像 / 冲突 / 对账规则（29 号 §5.2 逐条落地）

| 规则 | 落地实现 |
| --- | --- |
| 1. 镜像≠权威 | `OpcN8nMirrorRecord` 全部字段不得被任何读取方当业务终态；统一视图 `n8n` 与 `goodJob` 区块物理分离，不混写 |
| 2a. n8n 侧互斥终态冲突 | 同一 `workflowRunId` 已有终态镜像又收到不同终态 → `recordConflict(kind="n8n_vs_n8n_terminal")`：镜像 `frozen=true`、**镜像原值保留**、对账条目记录 `n8nObservedValue`；禁止 last-writer-wins |
| 2b. n8n vs GoodJob 终态冲突 | n8n 终态与关联 Mission 的 GoodJob 侧终态记录矛盾（n8n failed vs GoodJob succeeded、n8n succeeded vs GoodJob failed、n8n canceled vs GoodJob succeeded/failed）→ `recordConflict(kind="n8n_vs_goodjob_terminal")`：镜像冻结，**双方原始值均保留**在对账条目（`n8nObservedValue` + `goodJobObservedValue`） |
| 3. 晚到事件 | GoodJob 侧已有终态后 n8n 同语义终态到达 → 只追加事件日志 + 镜像照常更新，**不回滚任何 GoodJob 侧状态**（测试 case 8） |
| 4. 冻结语义 | 镜像冻结期间观测只入事件日志（`lastEventType/lastEventAt` 照常记录，状态字段不动）；对账条目被 `resolveOpcMonitorReconciliation`（需 `agent.manage` 权限）标记 resolved 后镜像解冻 |
| 5. 孤儿/延迟回填 | 首观测可缺 `n8nExecutionId`（延迟回填，29 号 §4.3）；`workflowRunId` 为唯一锚点，不存在自动建关联 |

对账条目（`OpcMonitorReconciliationEntry`）与镜像记录登记了 MySQL 字段草案 `OPC_AGENT_MONITOR_MYSQL_FIELD_DESIGN_DRAFT`（4 表：`opc_n8n_observed_mirror` / `opc_monitor_reconciliation` / `opc_monitor_event_log` / `opc_mission_terminal_event`），**不执行 DDL**，随 T17 评审裁定。

## 4. G-2 接收端接口形状（30 号 §6 缺口的接收端）

```ts
// 失败/成功/取消/超时终态统一入口（本任务只做接收端与记录，不在内核挂钩子）
receiveOpcMonitorMissionTerminal(
  monitor: OpcMonitorStore,
  supervisor: OpcSupervisorStore,          // 只读复用已交付 Supervisor store
  registry: OpcAgentRegistryStore,
  actor: SessionUser,                      // 团队作用域 actor；权限闸由 Supervisor 自查
  rawInput: {
    missionRunId: string;                  // 内核 Mission id（agr_*）
    outcome: "succeeded" | "failed" | "cancelled" | "timeout_unknown";
    reason?: string;                       // ≤500 字
    source: "kernel_hook" | "n8n_callback" | "manual" | "background_runner";
    agentTaskId?: string;                  // M-9 opc_agent_task 预留
    workflowRunId?: string;                // 已知 n8n 关联锚点时可携带
    occurredAt?: string;
  }
): {
  terminal: OpcMissionTerminalEvent;       // 终态回调记录（权威仍在内核，本表只做回调记录）
  supervisorReported: boolean;             // 仅 failed 且分派处于 dispatched/retrying 时 true
  supervisorAction: "" | "retry_scheduled" | "escalated";
  dispatch: OpcSupervisorDispatchRecord | null;
  escalation: OpcSupervisorEscalationRecord | null;
}
```

行为规则：`failed` → 经**既有** `reportOpcSupervisorMissionFailure` 显式上报（重试额度/转人工决策完全归 Supervisor，未改其任何代码）；`timeout_unknown` → 仅记观测异常，不推断终态、不上报（29 号 §5.1 stale 规则）；`succeeded/cancelled` → 仅记录（Supervisor 无成功终态 API，分派 resolved 归人工处置链路，见 OQ-2）。分派已 escalated/reolved 时监控层状态闸不再上报，只记录终态。

统一视图与健康摘要接口：

```ts
getOpcMonitorRunViewByMissionId(monitor, supervisor, actor, missionId, missionStateReader?)   // 三键视图 A
getOpcMonitorRunViewByAgentTaskId(monitor, supervisor, actor, agentTaskId, missionStateReader?) // 三键视图 B（预留键）
getOpcMonitorRunViewByWorkflowRunId(monitor, supervisor, actor, workflowRunId, missionStateReader?) // 三键视图 C
getOpcMonitorHealthSummary(monitor, supervisor, actor)   // 失败率 / 转人工量 / 在途数（dispatches/missions/workflows/events 四块）
```

## 5. 验证结果

| 项 | 命令 | 结果 |
| --- | --- | --- |
| tsc 编译 | `npx tsc -p tsconfig.json --noEmit`（backend） | ✅ 通过（0 错误；未跑完整 build） |
| 测试文件类型检查 | `npx tsc --noEmit --strict --target ES2022 --module NodeNext --moduleResolution NodeNext --skipLibCheck --esModuleInterop src/opc/agent-monitor-test.ts` | ✅ 通过 |
| 新增测试 | `node scripts/run-with-env.mjs NODE_ENV=test npx tsx backend/src/opc/agent-monitor-test.ts` | ✅ 通过（24 组断言：审计接入/重放标注/镜像映射 waiting→running 与 unknown→stale/正常终态更新/n8n 互斥终态冲突冻结/冻结期抑制/对账 resolved 解冻与权限闸/n8n vs GoodJob 冲突保留双方原值/晚到一致事件不回滚/timeout_unknown 不推断/G-2 失败转人工闭环/G-2 成功仅记录/重复失败状态闸/cost.usage 引用位/三键视图/跨团队隔离/健康摘要/成本观测 ledger feed/MySQL 预留抛错/字段草案） |
| 既有测试回归 | `agent-supervisor-test` / `agent-model-governance-test`（run-with-env + tsx 单跑） | ✅ 全部通过（exit 0×2） |
| 索引一致性 | `node scripts/repo-index-cli.mjs check` | ✅ 结论"一致"（exit 0，HEAD `bd52200`，585 端点基线未漂移） |
| 铁律自查 | grep 本文件 setInterval/setTimeout/fetch | ✅ 0 命中（无轮询、无网络） |

## 6. 既有监控散落点清单与收编建议（只建议不实施，均未改动）

| 散落点 | 现状（02 号索引 + 本任务核查） | 收编建议（后续集成任务） |
| --- | --- | --- |
| 10 个内存轮询 Runner 自查 | AgentBackgroundRunner（AGENT_RUNNER_POLL_MS 1s）、ProspectWorkerService、ProspectScheduler、ProspectSuperSearchRunner、OutreachSequenceRunner、ProspectOutreachBatchRunner、ProspectOutreachPlanRunner、AgentTriggerRunner、InboundMailWatcher、mailCenterSync（02 §7.2） | **不新增同类**（Z2 封顶）；各 Runner 的关键状态变更（失败/超时/终态）由集成层以 E-1/E-2 形态显式推送 Monitor，Runner 本体不改 |
| 6 个 setInterval 级调度 | startReminderRuleScheduler、startResourceEventPruneScheduler、startAiEngineRecoveryScheduler、startOutreachLetterEnrichmentScheduler、startOutreachSummarySweeper、startDerivePipeline（02 §7.3） | 维持现状；其异常出口如需观测，走显式事件推送，不得反向要求 Monitor 轮询 |
| SSE 流 | `/api/prospect-runs/:id/events/stream`（prospecting.ts）、`/api/agent/plan/stream`、`/api/agent/runs/:id/events`（02 §5/§9） | 保留为前端实时通道；Monitor 统一视图/健康摘要接口挂载后作为聚合数据源，SSE 不直接当权威状态 |
| `agentModelMetrics` | agent-model-governance.ts:94（last24h 调用/成功率/预算/路由） | 保留既有入口；Monitor `getOpcMonitorCostObservation` 读同一 `agentUsageLedgerFeed` 数据源，口径以 32 号为准，不改 metrics 语义 |
| Supervisor 查询接口 | agent-supervisor.ts `listOpcSupervisorDispatches/AuditTrail/Escalations` | 保留；Monitor 统一视图只读引用 dispatch 记录，审计经 E-1 显式接入 |
| agent-jobs / BullMQ 队列状态 | agent-jobs.ts（queued/running/failed/dead_letter）+ 两组 BullMQ 队列 | 队列深度/死信监控本期不纳入（三套任务机制收敛 Q5 未裁定）；登记 open question OQ-5 |

## 7. Open Questions

1. **OQ-1 节点级镜像**：n8n 节点执行状态（权威归 n8n）本期不镜像；是否需要节点级观测（`N8nExecutionSnapshot.nodeSummary` 落镜像）待 T4 验证回调粒度后定。
2. **OQ-2 Supervisor 成功终态**：Supervisor 无"Mission succeeded → 分派 resolved"API（T14 交付范围），成功终态目前仅 Monitor 记录；是否由后续任务给 Supervisor 增加成功上报入口（或分派 resolved 语义收敛），待评审。
3. **OQ-3 G-2 内核挂点接线**：内核 `ai-agent.ts` 无终态钩子（T14 G-2 原始缺口），本任务交付接收端；内核侧 emit 点（`advanceAgentMission`/AgentBackgroundRunner 推进到终态处）接线属集成任务，涉及触碰内核文件需单独批准。
4. **OQ-4 镜像存储通道**：mirror/对账/事件/终态记录当前 memory store（重启即失）；`opc_n8n_observed_mirror` 等 4 表字段草案已登记，随 T17 统一评审建表。
5. **OQ-5 三套任务机制观测口径**：agent-jobs / BullMQ 队列状态是否纳入 Monitor 统一视图，随 24 号 Q5（任务机制收敛）一起裁定。
6. **OQ-6 健康摘要阈值与告警**：`getOpcMonitorHealthSummary` 目前纯统计无阈值/告警；告警通道（复用 notify.ts wecom？）与阈值配置属前端/运维任务。
7. **OQ-7 usage 旁路调用点**：32 号 §6.3 登记的约 10 处直调 `callAiModel` 旁路点未采集 usage，Monitor 成本观测口径暂以治理层（callGovernedAgentModel）为准，Cost Ledger（T16 完整实现）统一裁定是否纳入。

## 8. 更新记录

| 版本 | 日期 | 作者 | 变更 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-14 | T15 Monitor 执行 Agent | 初版：实现 `backend/src/opc/agent-monitor.ts` + 单元测试 + 本设计说明；事件驱动聚合（无轮询）、observed_* 镜像与冲突冻结对账、G-2 终态回调接收端、三键统一视图与健康摘要、成本观测只读引用；未建表、未挂路由、未动 server.ts / ai-agent.ts / 已交付 opc 文件，无 git 操作。 |

*本任务为只读新增两个源文件 + 一个文档；未修改任何既有文件。*
