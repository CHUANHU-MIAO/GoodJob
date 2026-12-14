import assert from "node:assert/strict";
import {
  OPC_AGENT_SUPERVISOR_MYSQL_FIELD_DESIGN_DRAFT,
  createMemoryOpcSupervisorStore,
  createMysqlOpcSupervisorStore,
  dispatchOpcAgentTask,
  escalateOpcSupervisorDispatch,
  listOpcSupervisorAuditTrail,
  listOpcSupervisorDispatches,
  listOpcSupervisorEscalations,
  reportOpcSupervisorMissionFailure,
  resolveOpcSupervisorEscalation,
  resolveOpcSupervisorStore,
  retryOpcSupervisorDispatch,
  selectOpcAgentCandidate,
  type OpcSupervisorMissionFactory
} from "./agent-supervisor.js";
import {
  createMemoryOpcAgentRegistryStore,
  createOpcAgentPosition,
  setOpcAgentPositionStatus
} from "./agent-registry.js";
import { systemAgentKnowledge } from "../agent-knowledge.js";
import { getAgentSkill } from "../agent-skills.js";
import type { SessionUser } from "../types.js";

function actorFixture(id: string, permissions: Record<string, string[]>, role = "sales"): SessionUser {
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    role,
    iamPermissions: permissions,
    teamId: "team-supervisor-test",
    avatar: "",
    authVersion: 1
  } as unknown as SessionUser;
}

const manager = actorFixture("manager-1", { "agent.manage": ["tenant"], "agent.use": ["self"], "lead.read": ["self"], "lead.assign": ["org_subtree"] });
const operator = actorFixture("operator-1", { "agent.use": ["self"], "lead.read": ["self"] });
const nobody = actorFixture("nobody-1", {});

const systemKnowledgeId = systemAgentKnowledge().documents[0]?.id || "";
assert.ok(systemKnowledgeId, "系统知识目录至少应有一个文档");
const activeSkillId = getAgentSkill("system-overview")?.id || "";
assert.equal(activeSkillId, "system-overview");

// 岗位登记（T10 复用）：inquiry-handler（串行）+ lead-mover（需要 lead.assign）
const registry = createMemoryOpcAgentRegistryStore();
const inquiry = await createOpcAgentPosition(registry, manager, {
  code: "inquiry-handler",
  name: "询盘处理 Agent",
  capabilities: {
    modelRefs: [{ ref: "AGENT_MODEL_ROUTE_PLANNING", purpose: "planning" }],
    toolRefs: ["api.read"],
    skillRefs: ["system-overview"],
    knowledgeRefs: [systemKnowledgeId],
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
const leadMover = await createOpcAgentPosition(registry, manager, {
  code: "lead-mover",
  name: "线索分派 Agent",
  capabilities: { skillRefs: ["system-overview"], permissionCodes: ["lead.assign", "agent.use"] }
});
await setOpcAgentPositionStatus(registry, manager, inquiry.id, "active");
await setOpcAgentPositionStatus(registry, manager, leadMover.id, "active");

// 内核包装工厂（测试替身：记录调用，可按调用次序失败）
function kernelFactory(options: { failFirst?: number; idPrefix?: string } = {}) {
  const calls: Array<{ actorId: string; goal: string; context: { conversationId: string; automationPolicy: string } }> = [];
  let callCount = 0;
  const factory: OpcSupervisorMissionFactory = async (actor, goal, context) => {
    callCount += 1;
    calls.push({ actorId: actor.id, goal, context });
    if (options.failFirst && callCount <= options.failFirst) {
      throw new Error(`内核 Mission 创建失败（第 ${callCount} 次）`);
    }
    return { id: `${options.idPrefix || "agr"}_${callCount}` };
  };
  return { factory, calls, count: () => callCount };
}

const supervisor = createMemoryOpcSupervisorStore();
assert.equal(supervisor.mode, "memory");

// 1. Agent 选择：能力匹配 + 权限求交（纯选择，不派单）
const selection = await selectOpcAgentCandidate(registry, operator, {
  skills: ["system-overview"], tools: ["api.read"], knowledge: [], models: [], permissionCodes: ["lead.read"]
});
assert.equal(selection.outcome, "matched");
assert.equal(selection.best?.position.code, "inquiry-handler");
assert.equal(selection.best?.score, 1);
assert.equal(selection.best?.missingActorPermissionCodes.length, 0);

// 2. Agent 选择：能力不匹配（需求 tools 无岗位声明覆盖）
const mismatch = await selectOpcAgentCandidate(registry, operator, {
  skills: [], knowledge: [], tools: ["api.write"], models: [], permissionCodes: []
});
assert.equal(mismatch.outcome, "requirement_unmatched");
assert.equal(mismatch.best, null);
assert.match(mismatch.reason, /api\.write/);

// 3. Agent 选择：权限码求交失败（lead.assign 已声明但操作者未持有）
const permissionGap = await selectOpcAgentCandidate(registry, operator, {
  skills: [], knowledge: [], tools: [], models: [], permissionCodes: ["lead.assign"]
});
assert.equal(permissionGap.outcome, "actor_permission");
assert.match(permissionGap.reason, /lead\.assign/);

// 4. 派单：无 agent.use 权限 → 拒绝并留痕
await assert.rejects(
  () => dispatchOpcAgentTask(supervisor, registry, nobody, { taskKey: "task-deny-1", goal: "处理询盘" }, kernelFactory().factory),
  /agent\.use/
);
assert.equal((await listOpcSupervisorAuditTrail(supervisor, nobody, "task-deny-1"))[0]?.decision, "rejected_permission");

// 5. 派单主流程：选择 → 权限闸门 → Mission 创建 → 审计
const kernelA = kernelFactory();
const dispatched = await dispatchOpcAgentTask(supervisor, registry, operator, {
  taskKey: "task-inquiry-001",
  goal: "处理德国买家询盘，抽取需求清单",
  requirement: { skills: ["system-overview"], tools: ["api.read"], permissionCodes: ["lead.read"] }
}, kernelA.factory);
assert.equal(dispatched.duplicate, false);
assert.equal(dispatched.dispatch.positionCode, "inquiry-handler");
assert.equal(dispatched.dispatch.status, "dispatched");
assert.equal(dispatched.dispatch.attemptCount, 1);
assert.match(dispatched.dispatch.missionRunId, /^agr_1$/);
assert.match(dispatched.dispatch.conversationId, /^agc_supervisor_opcd_/);
// 包装内核：工厂收到 goalTemplate 组装后的目标串 + 审批强制点 automationPolicy="approval"
assert.match(kernelA.calls[0]?.goal || "", /^按询盘处理规范执行：/);
assert.equal(kernelA.calls[0]?.context.automationPolicy, "approval");
assert.equal(kernelA.calls[0]?.context.conversationId, dispatched.dispatch.conversationId);
// 审计留痕：谁派给谁、为什么、依据什么能力
const auditDispatched = (await listOpcSupervisorAuditTrail(supervisor, operator, "task-inquiry-001"))
  .find((item) => item.decision === "dispatched");
assert.ok(auditDispatched);
assert.equal(auditDispatched.actorId, "operator-1");
assert.equal(auditDispatched.positionId, inquiry.id);
assert.match(auditDispatched.reason, /inquiry-handler/);
assert.equal(auditDispatched.capabilityBasis?.score, 1);
assert.deepEqual(auditDispatched.capabilityBasis?.matchedRequirement.permissionCodes, ["lead.read"]);
assert.equal(auditDispatched.capabilityBasis?.alternativesConsidered, 2);

// 6. 幂等：同 taskKey 重复派单 → 返回既有记录，无新副作用
const duplicate = await dispatchOpcAgentTask(supervisor, registry, operator, {
  taskKey: "task-inquiry-001",
  goal: "处理德国买家询盘，抽取需求清单"
}, kernelA.factory);
assert.equal(duplicate.duplicate, true);
assert.equal(duplicate.dispatch.id, dispatched.dispatch.id);
assert.equal(kernelA.count(), 1);

// 7. 并发熔断：maxConcurrentMissions=1，首个分派占用中 → 再派同岗位拒绝
const kernelB = kernelFactory();
await assert.rejects(
  () => dispatchOpcAgentTask(supervisor, registry, operator, {
    taskKey: "task-inquiry-002",
    goal: "处理另一条询盘",
    requirement: { skills: ["system-overview"], tools: ["api.read"] }
  }, kernelB.factory),
  /并发 Mission 已达上限/
);
assert.equal((await listOpcSupervisorAuditTrail(supervisor, operator, "task-inquiry-002"))[0]?.decision, "rejected_capacity");
assert.equal(kernelB.count(), 0);

// 8. 创建期有限重试：首次创建失败、第二次成功 → dispatched（attempt 2/2）
const kernelC = kernelFactory({ failFirst: 1, idPrefix: "agr_retry" });
const retried = await dispatchOpcAgentTask(supervisor, registry, manager, {
  taskKey: "task-lead-move-001",
  goal: "将超期线索分派给跟进人",
  requirement: { skills: ["system-overview"], permissionCodes: ["lead.assign"] },
  maxAttempts: 3
}, kernelC.factory);
assert.equal(retried.dispatch.positionCode, "lead-mover");
assert.equal(retried.dispatch.status, "dispatched");
assert.equal(retried.dispatch.attemptCount, 2);
assert.equal(kernelC.count(), 2);
const retryAudit = (await listOpcSupervisorAuditTrail(supervisor, manager, "task-lead-move-001"))
  .filter((item) => item.decision === "mission_create_retry");
assert.equal(retryAudit.length, 1);

// 9. 创建重试耗尽 → 失败转人工（队列/标记）
const supervisorB = createMemoryOpcSupervisorStore();
const kernelD = kernelFactory({ failFirst: 99 });
await assert.rejects(
  () => dispatchOpcAgentTask(supervisorB, registry, operator, {
    taskKey: "task-exhaust-001",
    goal: "处理询盘（必失败）",
    requirement: { skills: ["system-overview"], tools: ["api.read"] },
    maxAttempts: 2
  }, kernelD.factory),
  /已转人工/
);
assert.equal(kernelD.count(), 2);
const exhaustedDispatch = await supervisorB.findDispatchByTaskKey(operator.teamId, "task-exhaust-001");
assert.equal(exhaustedDispatch?.status, "escalated");
assert.equal(exhaustedDispatch?.attemptCount, 2);
const escalation = (await listOpcSupervisorEscalations(supervisorB, operator))[0];
assert.equal(escalation?.status, "open");
assert.equal(escalation?.escalationUserId, "human-1");
assert.match(escalation?.reason || "", /重试耗尽/);

// 10. 执行失败恢复：失败上报 → retrying → 显式重试成功 → dispatched
const supervisorC = createMemoryOpcSupervisorStore();
const kernelE = kernelFactory();
const runDispatch = await dispatchOpcAgentTask(supervisorC, registry, operator, {
  taskKey: "task-run-001",
  goal: "处理询盘并生成跟进待办",
  requirement: { skills: ["system-overview"], tools: ["api.read"] }
}, kernelE.factory);
const reported = await reportOpcSupervisorMissionFailure(
  supervisorC, registry, operator, runDispatch.dispatch.id, "内核 Mission 步骤执行失败：模型超时"
);
assert.equal(reported.action, "retry_scheduled");
assert.equal(reported.dispatch.status, "retrying");
const kernelF = kernelFactory({ idPrefix: "agr_retry2" });
const retryAgain = await retryOpcSupervisorDispatch(supervisorC, registry, operator, runDispatch.dispatch.id, kernelF.factory);
assert.equal(retryAgain.action, "re_dispatched");
assert.equal(retryAgain.dispatch.status, "dispatched");
assert.equal(retryAgain.dispatch.attemptCount, 2);
assert.match(retryAgain.dispatch.missionRunId, /^agr_retry2_1$/);
const reDispatchAudit = (await listOpcSupervisorAuditTrail(supervisorC, operator, "task-run-001"))
  .find((item) => item.decision === "retry_dispatched");
assert.match(reDispatchAudit?.reason || "", /新 Mission=/);

// 11. 执行失败恢复：重试额度耗尽 → 自动转人工 → 人工处置 resolved
const kernelG = kernelFactory({ failFirst: 99 });
const failed = await retryOpcSupervisorDispatch(supervisorC, registry, operator, runDispatch.dispatch.id, kernelG.factory);
assert.equal(failed.action, "escalated");
assert.equal(failed.dispatch.status, "escalated");
assert.equal(failed.escalation?.escalationUserId, "human-1");
const resolved = await resolveOpcSupervisorEscalation(supervisorC, manager, failed.escalation!.id, "已人工跟进询盘并回复客户");
assert.equal(resolved.status, "resolved");
assert.equal(resolved.resolvedBy, "manager-1");
assert.equal((await supervisorC.findDispatchById(runDispatch.dispatch.id))?.status, "resolved");
assert.equal(
  (await listOpcSupervisorAuditTrail(supervisorC, operator, "task-run-001")).find((item) => item.decision === "escalation_resolved")?.decision,
  "escalation_resolved"
);

// 12. 手动转人工 + 权限闸（非派单人且无 agent.manage 不可操作）
const supervisorD = createMemoryOpcSupervisorStore();
const kernelH = kernelFactory();
const manualDispatch = await dispatchOpcAgentTask(supervisorD, registry, manager, {
  taskKey: "task-manual-001",
  goal: "将超期线索分派给跟进人",
  requirement: { skills: ["system-overview"], permissionCodes: ["lead.assign"] }
}, kernelH.factory);
await assert.rejects(
  async () => escalateOpcSupervisorDispatch(supervisorD, registry, operator, manualDispatch.dispatch.id, "越权转人工"),
  /仅派单人或具备 agent\.manage/
);
const manualEscalation = await escalateOpcSupervisorDispatch(supervisorD, registry, manager, manualDispatch.dispatch.id, "人工判断需换岗位");
assert.equal(manualEscalation.status, "open");
assert.equal((await supervisorD.findDispatchById(manualDispatch.dispatch.id))?.status, "escalated");
await assert.rejects(
  async () => resolveOpcSupervisorEscalation(supervisorD, operator, manualEscalation.id),
  /仅指定处置人/
);
await resolveOpcSupervisorEscalation(supervisorD, manager, manualEscalation.id, "已改派");
assert.equal((await supervisorD.findDispatchById(manualDispatch.dispatch.id))?.status, "resolved");

// 13. 失败上报权限/状态闸
await assert.rejects(
  async () => reportOpcSupervisorMissionFailure(supervisorD, registry, operator, "not-exist", "x"),
  /不存在或无权访问/
);
await assert.rejects(
  async () => reportOpcSupervisorMissionFailure(supervisorD, registry, manager, manualDispatch.dispatch.id, "已终态不可上报"),
  /不接受失败上报/
);

// 14. 指定岗位不满足需求 → 拒绝并留痕
await assert.rejects(
  () => dispatchOpcAgentTask(supervisorD, registry, operator, {
    taskKey: "task-pref-001",
    goal: "处理询盘",
    requirement: { skills: ["system-overview"], permissionCodes: ["lead.assign"] },
    preferredPositionId: inquiry.id
  }, kernelFactory().factory),
  /inquiry-handler 不满足任务需求/
);
assert.equal(
  (await listOpcSupervisorAuditTrail(supervisorD, operator, "task-pref-001"))[0]?.decision,
  "rejected_capability_mismatch"
);

// 15. MySQL 实现（36 号已建表）：接口异步可用（假连接池只记录 SQL、返回空结果集）+ 解析器行为
const executedSql: string[] = [];
const fakePool = {
  query: async (sql: string) => {
    executedSql.push(sql.replace(/\s+/g, " ").trim());
    return [[], []];
  }
} as unknown as import("mysql2/promise").Pool;
const mysqlSupervisor = createMysqlOpcSupervisorStore(fakePool);
assert.equal(mysqlSupervisor.mode, "mysql");
assert.deepEqual(await mysqlSupervisor.listDispatches(), []);
assert.equal(await mysqlSupervisor.findDispatchById("x"), undefined);
assert.equal(await mysqlSupervisor.findDispatchByTaskKey("t", "k"), undefined);
await mysqlSupervisor.saveDispatch({} as never);
await mysqlSupervisor.saveAuditEvent({} as never);
await mysqlSupervisor.saveEscalation({} as never);
assert.ok(executedSql.some((sql) => sql.includes("opc_agent_dispatch")));
assert.ok(executedSql.some((sql) => sql.includes("opc_agent_dispatch_audit")));
assert.ok(executedSql.some((sql) => sql.includes("opc_agent_escalation")));
// 存储解析：未启用 CRM_STORE=mysql 时返回 memory（mysql 模式需显式传池，见 createMysqlOpcSupervisorStore）
assert.equal(resolveOpcSupervisorStore().mode, "memory");

// 16. 表字段设计草案（36 号已按草案建表，本常量保留作字段设计留痕）
assert.equal(OPC_AGENT_SUPERVISOR_MYSQL_FIELD_DESIGN_DRAFT.tables.length, 3);
assert.equal(OPC_AGENT_SUPERVISOR_MYSQL_FIELD_DESIGN_DRAFT.tables[0]?.table, "opc_agent_dispatch");
assert.equal(OPC_AGENT_SUPERVISOR_MYSQL_FIELD_DESIGN_DRAFT.tables[1]?.table, "opc_agent_dispatch_audit");
assert.equal(OPC_AGENT_SUPERVISOR_MYSQL_FIELD_DESIGN_DRAFT.tables[2]?.table, "opc_agent_escalation");

console.log(JSON.stringify({
  ok: true,
  dispatches: (await listOpcSupervisorDispatches(supervisor, operator)).map((item) => ({
    taskKey: item.taskKey, positionCode: item.positionCode, status: item.status, attemptCount: item.attemptCount
  })),
  auditEvents: (await listOpcSupervisorAuditTrail(supervisor, operator)).length,
  escalationsResolved: (await listOpcSupervisorEscalations(supervisorC, operator)).filter((item) => item.status === "resolved").length,
  mysqlImplemented: true,
  fieldDesignDraftTables: OPC_AGENT_SUPERVISOR_MYSQL_FIELD_DESIGN_DRAFT.tables.map((table) => table.table)
}, null, 2));
