import assert from "node:assert/strict";
import {
  OPC_AGENT_MONITOR_MYSQL_FIELD_DESIGN_DRAFT,
  applyOpcMonitorN8nObservation,
  createMemoryOpcMonitorStore,
  createMysqlOpcMonitorStore,
  getOpcMonitorCostObservation,
  getOpcMonitorHealthSummary,
  getOpcMonitorRunViewByAgentTaskId,
  getOpcMonitorRunViewByMissionId,
  getOpcMonitorRunViewByWorkflowRunId,
  ingestOpcMonitorSupervisorAuditEvent,
  recordOpcMonitorN8nCostUsage,
  receiveOpcMonitorMissionTerminal,
  resolveOpcMonitorReconciliation
} from "./agent-monitor.js";
import {
  createMemoryOpcAgentRegistryStore,
  createOpcAgentPosition,
  setOpcAgentPositionStatus
} from "./agent-registry.js";
import {
  createMemoryOpcSupervisorStore,
  dispatchOpcAgentTask,
  listOpcSupervisorAuditTrail,
  type OpcSupervisorMissionFactory
} from "./agent-supervisor.js";
import { systemAgentKnowledge } from "../agent-knowledge.js";
import { memoryStore, type CrmStore } from "../store.js";
import type { SessionUser } from "../types.js";

function actorFixture(id: string, permissions: Record<string, string[]>, role = "sales"): SessionUser {
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    role,
    iamPermissions: permissions,
    teamId: "team-monitor-test",
    avatar: "",
    authVersion: 1
  } as unknown as SessionUser;
}

const manager = actorFixture("manager-1", { "agent.manage": ["tenant"], "agent.use": ["self"], "lead.read": ["self"] });
const operator = actorFixture("operator-1", { "agent.use": ["self"], "lead.read": ["self"] });
const outsider = actorFixture("outsider-1", { "agent.manage": ["tenant"] });
outsider.teamId = "team-other";

const registry = createMemoryOpcAgentRegistryStore();
const inquiry = await createOpcAgentPosition(registry, manager, {
  code: "inquiry-handler",
  name: "询盘处理 Agent",
  capabilities: {
    modelRefs: [{ ref: "AGENT_MODEL_ROUTE_PLANNING", purpose: "planning" }],
    toolRefs: ["api.read"],
    skillRefs: ["system-overview"],
    knowledgeRefs: [systemAgentKnowledge().documents[0]?.id || ""],
    permissionCodes: ["lead.read", "agent.use"]
  },
  config: {
    goalTemplate: "按询盘处理规范执行：",
    maxConcurrentMissions: 1,
    requireApprovalForExternalWrite: true,
    escalationUserId: "human-1",
    notes: "首期串行"
  }
});
await setOpcAgentPositionStatus(registry, manager, inquiry.id, "active");

function kernelFactory(options: { failAll?: boolean; idPrefix?: string } = {}) {
  let callCount = 0;
  const factory: OpcSupervisorMissionFactory = async () => {
    callCount += 1;
    if (options.failAll) throw new Error(`内核 Mission 创建失败（第 ${callCount} 次）`);
    return { id: `${options.idPrefix || "agr"}_${callCount}` };
  };
  return factory;
}

const monitor = createMemoryOpcMonitorStore();
// 直接复用 Supervisor 已交付 memory store（只读复用，不改其代码）
const supervisorStoreInstance = createMemoryOpcSupervisorStore();

// 1. Supervisor 派单（maxAttempts=1：终态失败一次即转人工，便于观测 G-2 闭环）
const dispatched = await dispatchOpcAgentTask(supervisorStoreInstance, registry, operator, {
  taskKey: "monitor-flow-1",
  goal: "处理询盘并回写线索",
  maxAttempts: 1
}, kernelFactory({ idPrefix: "agr_ok" }));
assert.equal(dispatched.dispatch.status, "dispatched");

// 2. Supervisor 审计事件接入（事件驱动：显式推送，非轮询 supervisor store）
const auditTrail = await listOpcSupervisorAuditTrail(supervisorStoreInstance, operator);
assert.ok(auditTrail.length >= 1);
const firstAudit = auditTrail[0]!;
const ingested = await ingestOpcMonitorSupervisorAuditEvent(monitor, firstAudit);
assert.equal(ingested.kind, "supervisor_audit");
assert.equal(ingested.replayed, false);
// 同 eventId 重放 → 只标注 replayed，不追加第二条
const replay = await ingestOpcMonitorSupervisorAuditEvent(monitor, firstAudit);
assert.equal(replay.id, ingested.id);
assert.equal(replay.replayed, true);
assert.equal((await monitor.listEvents()).filter((item) => item.kind === "supervisor_audit").length, 1);

// 3. n8n 观测镜像：waiting→running 映射、unknown→stale、延迟回填 executionId/关联键
const first = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0001",
  observedN8nStatus: "waiting",
  eventType: "execution.started",
  missionId: dispatched.dispatch.missionRunId,
  agentTaskId: "task-reserved-1"
});
assert.equal(first.mirror.observedN8nStatus, "running");
assert.equal(first.mirror.missionId, dispatched.dispatch.missionRunId);
assert.equal(first.mirror.agentTaskId, "task-reserved-1");
assert.equal(first.conflict, null);
const withExecution = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0001",
  n8nExecutionId: "exec-777",
  workflowCode: "lead-enrich",
  observedN8nStatus: "running"
});
assert.equal(withExecution.mirror.n8nExecutionId, "exec-777");
assert.equal(withExecution.mirror.workflowCode, "lead-enrich");
const staleProbe = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0002",
  observedN8nStatus: "unknown"
});
assert.equal(staleProbe.mirror.observedN8nStatus, "stale");
assert.equal(staleProbe.conflict, null);

// 4. n8n 正常终态 → 镜像更新，无冲突（GoodJob 侧尚未终态）
const n8nSucceeded = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0001",
  observedN8nStatus: "succeeded",
  eventType: "execution.succeeded"
});
assert.equal(n8nSucceeded.conflict, null);
assert.equal(n8nSucceeded.mirror.observedN8nStatus, "succeeded");
assert.equal(n8nSucceeded.mirror.frozen, false);

// 5. 冲突 A：同一 workflowRunId 收到互斥终态（succeeded 后又 failed）→ 冻结 + 对账
const conflictA = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0001",
  observedN8nStatus: "failed",
  eventType: "execution.failed"
});
assert.ok(conflictA.conflict);
assert.equal(conflictA.conflict.kind, "n8n_vs_n8n_terminal");
assert.equal(conflictA.conflict.n8nObservedValue, "failed");
assert.equal(conflictA.mirror.frozen, true);
assert.equal(conflictA.mirror.observedN8nStatus, "succeeded", "冻结期间镜像原值保留，不得 last-writer-wins");
// 冻结期间后续观测只入事件日志
const suppressed = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0001",
  observedN8nStatus: "running",
  eventType: "node.result"
});
assert.equal(suppressed.frozenSuppressed, true);
assert.equal(suppressed.mirror.observedN8nStatus, "succeeded");
assert.equal(suppressed.mirror.lastEventType, "node.result", "冻结期间事件摘要仍记录，镜像状态字段不更新");

// 6. 对账裁决：无 agent.manage 拒绝；有权限 resolved 后解冻
await assert.rejects(async () => resolveOpcMonitorReconciliation(monitor, operator, conflictA.conflict!.id, "x"), /agent\.manage/u);
await assert.rejects(async () => resolveOpcMonitorReconciliation(monitor, outsider, conflictA.conflict!.id, "x"), /无权访问/u);
const resolved = await resolveOpcMonitorReconciliation(monitor, manager, conflictA.conflict!.id, "人工对账：以 n8n failed 为准重新触发");
assert.equal(resolved.resolution, "resolved");
const afterResolve = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0001",
  observedN8nStatus: "failed"
});
// 解冻后再次观测 failed：镜像已处终态 succeeded，互斥终态再次触发冲突冻结（规则一致，不 last-writer-wins）
assert.ok(afterResolve.conflict);
assert.equal(afterResolve.conflict.kind, "n8n_vs_n8n_terminal");
assert.equal(afterResolve.mirror.observedN8nStatus, "succeeded");
assert.equal(afterResolve.mirror.frozen, true);
// 镜像已再次冻结：后续观测（含 canceled）只入事件日志，状态字段不更新
const another = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0001",
  observedN8nStatus: "canceled",
  eventType: "execution.canceled"
});
assert.equal(another.frozenSuppressed, true);
assert.equal(another.conflict, null);
assert.equal(another.mirror.observedN8nStatus, "succeeded");

// 7. 冲突 B：n8n 终态 vs GoodJob Mission 终态矛盾（GoodJob=succeeded，n8n=failed）
const goodJobSucceeded = await receiveOpcMonitorMissionTerminal(monitor, supervisorStoreInstance, registry, operator, {
  missionRunId: "agr_ok_1",
  outcome: "succeeded",
  reason: "内核 Mission 完成",
  source: "kernel_hook",
  workflowRunId: "wfr_monitor_9001"
});
assert.equal(goodJobSucceeded.supervisorReported, false, "成功终态不上报 Supervisor（其无成功终态 API）");
assert.equal(goodJobSucceeded.terminal.supervisorAction, "");
const conflictB = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_9001",
  observedN8nStatus: "failed",
  missionId: "agr_ok_1"
});
assert.ok(conflictB.conflict);
assert.equal(conflictB.conflict.kind, "n8n_vs_goodjob_terminal");
assert.equal(conflictB.conflict.n8nObservedValue, "failed");
assert.equal(conflictB.conflict.goodJobObservedValue, "succeeded", "双方原始值均保留");

// 8. 晚到一致事件：GoodJob 侧已有终态，n8n 同语义终态到达 → 只追加日志，镜像照常更新不回滚 GoodJob
const goodJobSucceeded2 = await receiveOpcMonitorMissionTerminal(monitor, supervisorStoreInstance, registry, operator, {
  missionRunId: "agr_ok_2",
  outcome: "succeeded",
  reason: "内核 Mission 完成（晚到场景 GoodJob 侧）",
  source: "kernel_hook",
  workflowRunId: "wfr_monitor_9002"
});
assert.equal(goodJobSucceeded2.supervisorReported, false);
const lateConsistent = await applyOpcMonitorN8nObservation(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_9002",
  observedN8nStatus: "succeeded",
  missionId: "agr_ok_2"
});
assert.equal(lateConsistent.conflict, null);
assert.equal(lateConsistent.mirror.observedN8nStatus, "succeeded");

// 9. timeout_unknown：仅记观测异常，不推断终态、不上报
const timeoutProbe = await receiveOpcMonitorMissionTerminal(monitor, supervisorStoreInstance, registry, operator, {
  missionRunId: dispatched.dispatch.missionRunId,
  outcome: "timeout_unknown",
  reason: "回调缺失超时探测（29 号 §5.1 stale）",
  source: "manual"
});
assert.equal(timeoutProbe.supervisorReported, false);
assert.equal(timeoutProbe.terminal.outcome, "timeout_unknown");

// 10. G-2 失败终态闭环：failed → 上报 Supervisor（maxAttempts=1 → 直接转人工）
const missionIdForFailure = dispatched.dispatch.missionRunId;
const failureReport = await receiveOpcMonitorMissionTerminal(monitor, supervisorStoreInstance, registry, operator, {
  missionRunId: missionIdForFailure,
  outcome: "failed",
  reason: "Mission 执行失败（G-2 回调接收端测试）",
  source: "kernel_hook",
  workflowRunId: "wfr_monitor_0003"
});
assert.equal(failureReport.supervisorReported, true);
assert.equal(failureReport.supervisorAction, "escalated");
assert.ok(failureReport.escalation);
assert.equal(failureReport.dispatch?.status, "escalated");
assert.equal(failureReport.terminal.supervisorDispatchId, dispatched.dispatch.id);
assert.equal(failureReport.terminal.supervisorEscalationId, failureReport.escalation!.id);
// 已 escalated 的分派再报失败 → 监控层状态闸：不再上报 Supervisor（其状态闸不触达），只记录终态
const repeatFailure = await receiveOpcMonitorMissionTerminal(monitor, supervisorStoreInstance, registry, operator, {
  missionRunId: missionIdForFailure,
  outcome: "failed",
  reason: "重复失败上报",
  source: "kernel_hook"
});
assert.equal(repeatFailure.supervisorReported, false);
assert.equal(repeatFailure.dispatch?.status, "escalated");

// 11. n8n cost.usage 登记（只登记引用位，不换算；金额归 Cost Ledger）
const costEntry = await recordOpcMonitorN8nCostUsage(monitor, {
  teamId: "team-monitor-test",
  workflowRunId: "wfr_monitor_0001",
  provider: "anthropic",
  model: "claude-test",
  promptTokens: 11,
  completionTokens: 7,
  totalTokens: 18,
  usageSource: "provider",
  estimatedCostUsd: 0.0001
});
assert.ok(costEntry.event.id);
assert.equal(costEntry.mirror.costUsageRef, costEntry.event.id);

// 12. 三键统一视图
const viewByRun = await getOpcMonitorRunViewByWorkflowRunId(monitor, supervisorStoreInstance, operator, "wfr_monitor_0001");
assert.equal(viewByRun.n8n.mirror?.workflowRunId, "wfr_monitor_0001");
assert.equal(viewByRun.goodJob.dispatch, null, "该 workflowRunId 未关联 Supervisor 分派");
assert.ok(viewByRun.n8n.reconciliation.length >= 1, "对账条目随视图返回");
assert.equal(viewByRun.correlation.linked, false);
const viewByMission = await getOpcMonitorRunViewByMissionId(monitor, supervisorStoreInstance, operator, missionIdForFailure, () => ({ status: "failed", updatedAt: new Date().toISOString() }));
assert.equal(viewByMission.goodJob.dispatch?.id, dispatched.dispatch.id);
assert.equal(viewByMission.goodJob.missionState?.status, "failed", "内核 Mission 权威状态经注入读取器只读透传");
assert.ok(viewByMission.goodJob.terminalEvents.length >= 1);
// 同一 missionId 关联多个 workflowRunId 时按最新镜像返回（wfr_monitor_9001 为冲突 B 镜像）
assert.equal(viewByMission.n8n.mirror?.workflowRunId, "wfr_monitor_9001");
assert.equal(viewByMission.correlation.linked, true);
const viewByTask = await getOpcMonitorRunViewByAgentTaskId(monitor, supervisorStoreInstance, operator, "task-reserved-1");
assert.equal(viewByTask.n8n.mirror?.workflowRunId, "wfr_monitor_0001");
// 跨团队隔离
const outsiderView = await getOpcMonitorRunViewByWorkflowRunId(monitor, supervisorStoreInstance, outsider, "wfr_monitor_0001");
assert.equal(outsiderView.n8n.mirror, null);

// 13. 健康摘要（失败率 / 转人工量 / 在途数）
const health = await getOpcMonitorHealthSummary(monitor, supervisorStoreInstance, operator);
assert.equal(health.dispatches.total, 1);
assert.equal(health.dispatches.inFlight, 0);
assert.equal(health.dispatches.escalated, 1);
assert.equal(health.dispatches.openEscalations, 1);
assert.equal(health.dispatches.escalationRatePercent, 100);
assert.equal(health.missions.terminalReported >= 3, true);
assert.equal(health.missions.succeeded >= 2, true);
assert.equal(health.missions.failed, 2, "step10 失败 + 重复失败上报各记录一次终态");
assert.equal(health.missions.timeoutUnknown, 1);
assert.equal(health.missions.failureRatePercent, 50);
assert.equal(health.workflows.links >= 4, true);
assert.equal(health.workflows.pendingReconciliation, 2, "解冻后互斥终态再冲突 + 冲突 B，均未裁决");
assert.ok(health.events.total >= 8);

// 14. 成本观测：只读引用 agentUsageLedgerFeed（32 号接口位），GoodJob 侧 usage 聚合
const isolatedStore = Object.fromEntries(Object.entries(memoryStore).map(([key, value]) => [
  key,
  Array.isArray(value) ? structuredClone(value) : value
])) as unknown as CrmStore;
isolatedStore.agentModelCalls = [
  { id: "agmc_1", runId: "agr_ok_1", ownerId: operator.id, teamId: operator.teamId, purpose: "planning", configId: "cfg", provider: "custom", model: "m1", routeIndex: 0, success: true, inputTokens: 100, outputTokens: 50, totalTokens: 150, usageSource: "provider", agentId: "", missionId: "", estimatedCostUsd: 0.01, latencyMs: 10, error: "", createdAt: new Date().toISOString() },
  { id: "agmc_2", runId: "agr_ok_1", ownerId: operator.id, teamId: operator.teamId, purpose: "evaluation", configId: "cfg", provider: "custom", model: "m1", routeIndex: 1, success: false, inputTokens: 20, outputTokens: 0, totalTokens: 20, usageSource: "estimated", agentId: "", missionId: "", estimatedCostUsd: 0, latencyMs: 5, error: "boom", createdAt: new Date().toISOString() }
];
const costObservation = getOpcMonitorCostObservation(isolatedStore, operator, { runId: "agr_ok_1" });
assert.equal(costObservation.totals.rows, 2);
assert.equal(costObservation.totals.providerRows, 1);
assert.equal(costObservation.totals.failureRows, 1);
assert.equal(costObservation.totals.totalTokens, 170);
assert.equal(costObservation.totals.byRunId.length, 1);
assert.equal(costObservation.totals.byRunId[0]?.runId, "agr_ok_1");

// 15. MySQL 实现（36 号已建表）：接口异步可用（假连接池只记录 SQL、返回空结果集）+ 字段草案留痕
const executedMonitorSql: string[] = [];
const fakeMonitorPool = {
  query: async (sql: string) => {
    executedMonitorSql.push(sql.replace(/\s+/g, " ").trim());
    return [[], []];
  }
} as unknown as import("mysql2/promise").Pool;
const mysqlStore = createMysqlOpcMonitorStore(fakeMonitorPool);
assert.equal(mysqlStore.mode, "mysql");
assert.deepEqual(await mysqlStore.listMirrors(), []);
assert.equal(await mysqlStore.findMirrorByWorkflowRunId("x"), undefined);
assert.deepEqual(await mysqlStore.listEvents(), []);
assert.deepEqual(await mysqlStore.listTerminalEvents(), []);
assert.deepEqual(await mysqlStore.listReconciliationEntries(), []);
await mysqlStore.saveEvent({} as never);
await mysqlStore.saveTerminalEvent({} as never);
await mysqlStore.saveMirror({} as never);
await mysqlStore.saveReconciliationEntry({} as never);
assert.ok(executedMonitorSql.some((sql) => sql.includes("opc_n8n_observed_mirror")));
assert.ok(executedMonitorSql.some((sql) => sql.includes("opc_monitor_reconciliation")));
assert.ok(executedMonitorSql.some((sql) => sql.includes("opc_monitor_event_log")));
assert.ok(executedMonitorSql.some((sql) => sql.includes("opc_mission_terminal_event")));
assert.ok(OPC_AGENT_MONITOR_MYSQL_FIELD_DESIGN_DRAFT.tables.some((item) => item.table === "opc_n8n_observed_mirror"));
assert.ok(OPC_AGENT_MONITOR_MYSQL_FIELD_DESIGN_DRAFT.tables.some((item) => item.table === "opc_monitor_reconciliation"));
assert.ok(OPC_AGENT_MONITOR_MYSQL_FIELD_DESIGN_DRAFT.tables.some((item) => item.table === "opc_monitor_event_log"));
assert.ok(OPC_AGENT_MONITOR_MYSQL_FIELD_DESIGN_DRAFT.tables.some((item) => item.table === "opc_mission_terminal_event"));

console.log(JSON.stringify({
  ok: true,
  supervisorAuditIngest: true,
  eventReplayMarking: true,
  mirrorWaitingMapping: true,
  mirrorStaleMapping: true,
  mirrorTerminalUpdate: true,
  conflictN8nVsN8nFrozen: true,
  frozenSuppression: true,
  reconciliationResolveUnfreeze: true,
  conflictN8nVsGoodJobFrozen: true,
  lateConsistentEventNoRollback: true,
  timeoutUnknownNoTerminalInference: true,
  g2FailureToSupervisorEscalation: true,
  g2SuccessRecordOnly: true,
  g2FailureStatusGate: true,
  n8nCostUsageRef: true,
  runViewByWorkflowRunId: true,
  runViewByMissionId: true,
  runViewByAgentTaskId: true,
  teamIsolation: true,
  healthSummary: true,
  costObservationLedgerFeed: true,
  mysqlImplemented: true,
  fieldDesignDraft: true
}, null, 2));
