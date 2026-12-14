/**
 * Agent Supervisor（金方砖 AI OPC · M-2 / T14）
 *
 * 依据：24 号边界决策记录 R5（批准项 A-6 附条件批准）+ §6.1 约束 1（Supervisor 边界铁律）
 * + 约束 2（状态权威来源表：Agent 任务状态 / Mission 状态 / Agent 执行结果权威归 GoodJob）
 * + 17 号架构映射报告 M-2、V0.5 §3.8、24 号 §7.1（T14，依赖 T10 Registry + T13 契约）。
 *
 * 范围（约束 1 铁律：只做 Agent 级任务分派）：
 * 1. Agent 选择：按任务需求从 T10 Registry 选择匹配岗位（能力匹配 + IAM 权限码求交）；
 * 2. 权限检查：派单前 IAM 权限闸门（复用 hasIamPermission，经 T10 resolve/plan 强制点）；
 * 3. 任务协调：Mission 创建/关联（复用 T10 planOpcAgentDispatch + 包装既有内核工厂）、状态协调；
 * 4. 失败恢复：首期有限重试 + 失败转人工（转人工队列/标记，escalationUserId 可空仅标记）；
 * 5. 审计关联：分派决策留痕（谁派给谁、为什么、依据什么能力）。
 *
 * 明确不做（约束 1 / R2 / Z1）：
 * - 不建通用流程画布、跨系统 DAG、独立跨系统流程状态机（跨系统编排唯一归 n8n）；
 * - 首期串行/有限并行（maxConcurrentMissions 熔断），不做大规模并发调度；
 * - 不新增轮询循环（重试为调用方显式触发 + 创建期有限内联退避，无 timer/setInterval）。
 *
 * 包装复用（R4 / A-5：不修改 ai-agent.ts 任何逻辑）：
 * - Mission 创建经注入式工厂 OpcSupervisorMissionFactory 完成；集成侧以
 *   `(actor, goal, context) => createAgentPlan(store, actor, goal, context)` 组装
 *   （同 agent-triggers.ts AgentTriggerMissionFactory 形态）；本文件不 import
 *   ai-agent.ts，运行时零依赖执行内核模块。
 * - 审批强制点（R6 / T13 §6）：requireApprovalForExternalWrite=true 的岗位派单时
 *   以 automationPolicy="approval" 进入内核既有审批通道，不新建第四条审批通道。
 *
 * 存储（硬约束）：
 * - 不创建任何数据库表（opc_* 待 T10/T14/T16 字段设计评审后另行创建，11 清单"不提前建表"）。
 * - CrmStore 式双实现模式：OpcSupervisorStore 自持接口，memory 实现先行；
 *   MySQL 实现仅预留接口层，全部方法抛 not-implemented。
 *
 * 禁止事项遵守情况：
 * - 不挂载路由（server.ts 未改动，挂载随后续集成统一进行并同步索引）；
 * - 不触碰 ai-agent.ts 执行内核；不新增轮询循环；不执行 SQL/DDL；不发起网络请求。
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hasIamPermission } from "../auth.js";
import { getAgentSkill } from "../agent-skills.js";
import {
  planOpcAgentDispatch,
  type OpcAgentDispatchPlan,
  type OpcAgentPositionRecord,
  type OpcAgentRegistryStore
} from "./agent-registry.js";
import type { SessionUser } from "../types.js";

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

/** 分派记录状态（Agent/Mission 级，权威归 GoodJob；见 24 号 §6.1 约束 2）。 */
export type OpcSupervisorDispatchStatus = "dispatched" | "retrying" | "escalated" | "resolved";

/** 转人工记录状态：open（待人工接管）→ resolved（人工已处置）。 */
export type OpcSupervisorEscalationStatus = "open" | "resolved";

/** 审计决策类型：分派/重试/转人工/各类拒绝，全部留痕。 */
export type OpcSupervisorAuditDecision =
  | "dispatched"
  | "mission_create_retry"
  | "retry_scheduled"
  | "retry_dispatched"
  | "retry_failed"
  | "escalated"
  | "escalation_resolved"
  | "rejected_permission"
  | "rejected_no_candidate"
  | "rejected_capability_mismatch"
  | "rejected_position_unavailable"
  | "rejected_capability_unresolvable"
  | "rejected_capacity";

/** 任务需求：要求候选岗位声明覆盖的引用维度 + 必须授予操作者的 IAM 权限码。 */
export interface OpcSupervisorTaskRequirement {
  skills: string[];
  knowledge: string[];
  tools: string[];
  models: string[];
  permissionCodes: string[];
}

/** 能力匹配依据（审计留痕：依据什么能力选中该岗位）。 */
export interface OpcSupervisorCapabilityBasis {
  /** 需求引用覆盖率（0-1；无需求时为 1） */
  score: number;
  /** 实际覆盖到的需求引用 */
  matchedRequirement: OpcSupervisorTaskRequirement;
  /** 参与比对的候选岗位数 */
  alternativesConsidered: number;
  /** 求交校验过的需求权限码 */
  permissionCodesChecked: string[];
}

/** 分派记录（taskKey 团队内幂等键；missionRunId 为内核 Mission id，权威归 GoodJob）。 */
export interface OpcSupervisorDispatchRecord {
  id: string;
  taskKey: string;
  teamId: string;
  requestedBy: string;
  positionId: string;
  positionCode: string;
  goal: string;
  missionRunId: string;
  /** 关联通道：agc_supervisor_<dispatchId>，随 Mission context 下发内核（对齐 T13 §4 关联 ID 精神） */
  conversationId: string;
  status: OpcSupervisorDispatchStatus;
  /** 已执行的 Mission 创建/重试次数 */
  attemptCount: number;
  maxAttempts: number;
  capabilityBasis: OpcSupervisorCapabilityBasis;
  createdAt: string;
  updatedAt: string;
}

/** 分派审计事件（R5：分派决策留痕）。 */
export interface OpcSupervisorAuditEvent {
  id: string;
  at: string;
  teamId: string;
  actorId: string;
  taskKey: string;
  dispatchId: string;
  positionId: string;
  decision: OpcSupervisorAuditDecision;
  reason: string;
  capabilityBasis: OpcSupervisorCapabilityBasis | null;
}

/** 转人工记录（R5：失败转人工队列/标记）。 */
export interface OpcSupervisorEscalationRecord {
  id: string;
  dispatchId: string;
  taskKey: string;
  teamId: string;
  positionId: string;
  missionRunId: string;
  /** 转人工目标用户（岗位 config.escalationUserId；为空表示仅入队标记、未指定处置人） */
  escalationUserId: string;
  reason: string;
  status: OpcSupervisorEscalationStatus;
  resolvedBy: string;
  resolvedAt: string;
  resolutionNote: string;
  createdAt: string;
  updatedAt: string;
}

/** Mission 创建工厂：集成侧以既有内核 createAgentPlan 组装（不修改 ai-agent.ts）。 */
export interface OpcSupervisorMissionFactoryContext {
  conversationId: string;
  automationPolicy: "notify" | "internal" | "approval";
}

export type OpcSupervisorMissionFactory = (
  actor: SessionUser,
  goal: string,
  context: OpcSupervisorMissionFactoryContext
) => Promise<{ id: string }>;

// ---------------------------------------------------------------------------
// 存储接口（CrmStore 式双实现；本模块自持接口，不改 store.ts 主接口）
// ---------------------------------------------------------------------------

export interface OpcSupervisorStore {
  mode: "memory" | "mysql";
  listDispatches(): OpcSupervisorDispatchRecord[];
  findDispatchById(id: string): OpcSupervisorDispatchRecord | undefined;
  findDispatchByTaskKey(teamId: string, taskKey: string): OpcSupervisorDispatchRecord | undefined;
  saveDispatch(record: OpcSupervisorDispatchRecord): void;
  listAuditEvents(): OpcSupervisorAuditEvent[];
  saveAuditEvent(event: OpcSupervisorAuditEvent): void;
  listEscalations(): OpcSupervisorEscalationRecord[];
  saveEscalation(record: OpcSupervisorEscalationRecord): void;
}

export function createMemoryOpcSupervisorStore(): OpcSupervisorStore {
  const dispatches: OpcSupervisorDispatchRecord[] = [];
  const auditEvents: OpcSupervisorAuditEvent[] = [];
  const escalations: OpcSupervisorEscalationRecord[] = [];
  return {
    mode: "memory",
    listDispatches() {
      return dispatches;
    },
    findDispatchById(id) {
      return dispatches.find((item) => item.id === id);
    },
    findDispatchByTaskKey(teamId, taskKey) {
      return dispatches.find((item) => item.teamId === teamId && item.taskKey === taskKey);
    },
    saveDispatch(record) {
      const index = dispatches.findIndex((item) => item.id === record.id);
      if (index >= 0) dispatches[index] = record;
      else dispatches.unshift(record);
    },
    listAuditEvents() {
      return auditEvents;
    },
    saveAuditEvent(event) {
      auditEvents.unshift(event);
    },
    listEscalations() {
      return escalations;
    },
    saveEscalation(record) {
      const index = escalations.findIndex((item) => item.id === record.id);
      if (index >= 0) escalations[index] = record;
      else escalations.unshift(record);
    }
  };
}

export const OPC_AGENT_SUPERVISOR_MYSQL_NOT_IMPLEMENTED =
  "opc Agent Supervisor MySQL 实现未启用：opc_* 表（opc_agent_dispatch / opc_agent_dispatch_audit /"
  + " opc_agent_escalation）待 T10/T14/T16 字段设计评审后另行创建（11 清单硬约束：不提前建表），"
  + "当前仅 memory 实现可用";

/** MySQL 接口层预留：接口已定型，实现留空（全部方法抛 not-implemented），不执行任何 DDL。 */
export function createMysqlOpcSupervisorStore(): OpcSupervisorStore {
  const notImplemented = () => {
    throw new Error(OPC_AGENT_SUPERVISOR_MYSQL_NOT_IMPLEMENTED);
  };
  return {
    mode: "mysql",
    listDispatches: notImplemented,
    findDispatchById: notImplemented,
    findDispatchByTaskKey: notImplemented,
    saveDispatch: notImplemented,
    listAuditEvents: notImplemented,
    saveAuditEvent: notImplemented,
    listEscalations: notImplemented,
    saveEscalation: notImplemented
  };
}

/** 存储解析：CRM_STORE=mysql 时返回 MySQL 接口层预留实现（使用时会抛出说明性错误）。 */
export function resolveOpcSupervisorStore(): OpcSupervisorStore {
  return process.env.CRM_STORE === "mysql"
    ? createMysqlOpcSupervisorStore()
    : createMemoryOpcSupervisorStore();
}

// ---------------------------------------------------------------------------
// 输入校验（zod，风格对齐 agent-registry.ts / agent-triggers.ts）
// ---------------------------------------------------------------------------

const requirementSchema = z.object({
  skills: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  knowledge: z.array(z.string().trim().min(1).max(160)).max(40).default([]),
  tools: z.array(z.string().trim().min(1).max(120)).max(40).default([]),
  models: z.array(z.string().trim().min(1).max(160)).max(40).default([]),
  permissionCodes: z.array(z.string().trim().min(3).max(120)).max(40).default([])
}).strict();

export const opcSupervisorDispatchInputSchema = z.object({
  /** 团队内幂等键：同键重复派单返回既有分派记录，不产生副作用 */
  taskKey: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:-]{2,79}$/u, "taskKey 仅允许字母/数字/点/中划线/下划线/冒号，3-80 位"),
  goal: z.string().trim().min(2).max(2000),
  requirement: requirementSchema.partial().optional(),
  preferredPositionId: z.string().trim().max(80).optional(),
  /** 首期有限重试上限（含首次创建；1-5，默认 2） */
  maxAttempts: z.coerce.number().int().min(1).max(5).default(2)
}).strict();

export type OpcSupervisorDispatchInput = z.infer<typeof opcSupervisorDispatchInputSchema>;

function emptyRequirement(): OpcSupervisorTaskRequirement {
  return { skills: [], knowledge: [], tools: [], models: [], permissionCodes: [] };
}

function uniqueList(values: string[]) {
  return [...new Set(values)];
}

function requirementFromRaw(raw: Partial<OpcSupervisorTaskRequirement> | undefined): OpcSupervisorTaskRequirement {
  if (!raw) return emptyRequirement();
  return {
    skills: uniqueList(raw.skills ?? []),
    knowledge: uniqueList(raw.knowledge ?? []),
    tools: uniqueList(raw.tools ?? []),
    models: uniqueList(raw.models ?? []),
    permissionCodes: uniqueList(raw.permissionCodes ?? [])
  };
}

// ---------------------------------------------------------------------------
// Agent 选择（约束 1 第 1 项：能力匹配 + 权限码求交）
// ---------------------------------------------------------------------------

export interface OpcSupervisorCandidateScore {
  position: OpcAgentPositionRecord;
  /** 需求引用覆盖率（0-1） */
  score: number;
  /** 岗位声明未覆盖的需求引用 */
  missingRequirement: OpcSupervisorTaskRequirement;
  /** 需求权限码中操作者未持有的部分（hasIamPermission 求交） */
  missingActorPermissionCodes: string[];
  /** 岗位声明技能中当前不可解析（agent-skills 不存在或未启用）的部分 */
  unresolvableSkillRefs: string[];
  valid: boolean;
  failureReasons: string[];
}

export type OpcSupervisorSelectionOutcome =
  | "matched"
  | "no_active_position"
  | "requirement_unmatched"
  | "actor_permission";

export interface OpcSupervisorSelectionResult {
  outcome: OpcSupervisorSelectionOutcome;
  best: OpcSupervisorCandidateScore | null;
  considered: OpcSupervisorCandidateScore[];
  reason: string;
}

/**
 * 从 T10 Registry 选择匹配岗位（纯只读，无副作用；选择≠派单）：
 * - 候选集：岗位 active + 团队可见（对齐 T10 canAccessOpcAgentPosition 语义）；
 * - 能力匹配：需求 skills/knowledge/tools/models/permissionCodes 逐维与岗位声明求差，
 *   声明技能引用可解析性经 getAgentSkill 复用校验（知识引用可解析性由派单闸门
 *   planOpcAgentDispatch → T10 resolve 全量校验，此处不重复实现）；
 * - 权限求交：需求权限码必须 ①已被岗位声明 ②已授予操作者（hasIamPermission，17号-A7）；
 * - 排序：覆盖率降序 → 编码升序（确定性）；preferredPositionId 指定时必须命中有效候选。
 */
export function selectOpcAgentCandidate(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  requirementRaw: OpcSupervisorTaskRequirement,
  preferredPositionId = ""
): OpcSupervisorSelectionResult {
  const requirement = requirementFromRaw(requirementRaw);
  const considered: OpcSupervisorCandidateScore[] = [];
  for (const position of registry.listOpcAgentPositions()) {
    if (position.status !== "active") continue;
    if (position.teamId !== actor.teamId && actor.role !== "super_admin") continue;
    const capabilities = position.capabilities;
    const declaredSkills = new Set(capabilities.skillRefs);
    const declaredKnowledge = new Set(capabilities.knowledgeRefs);
    const declaredTools = new Set(capabilities.toolRefs);
    const declaredModels = new Set(capabilities.modelRefs.map((item) => item.ref));
    const declaredPermissions = new Set(capabilities.permissionCodes);
    const missingRequirement = emptyRequirement();
    const matchedRequirement = emptyRequirement();
    const collect = (dimension: keyof OpcSupervisorTaskRequirement, declared: Set<string>) => {
      for (const ref of requirement[dimension]) {
        if (declared.has(ref)) matchedRequirement[dimension].push(ref);
        else missingRequirement[dimension].push(ref);
      }
    };
    collect("skills", declaredSkills);
    collect("knowledge", declaredKnowledge);
    collect("tools", declaredTools);
    collect("models", declaredModels);
    collect("permissionCodes", declaredPermissions);
    const missingActorPermissionCodes = requirement.permissionCodes
      .filter((code) => !hasIamPermission(actor, code));
    const unresolvableSkillRefs = uniqueList([
      ...capabilities.skillRefs,
      ...requirement.skills
    ]).filter((ref) => {
      const skill = getAgentSkill(ref);
      return !skill || skill.status !== "active";
    });
    const totalRequired = requirement.skills.length + requirement.knowledge.length
      + requirement.tools.length + requirement.models.length + requirement.permissionCodes.length;
    const totalMatched = matchedRequirement.skills.length + matchedRequirement.knowledge.length
      + matchedRequirement.tools.length + matchedRequirement.models.length
      + matchedRequirement.permissionCodes.length;
    const score = totalRequired === 0 ? 1 : totalMatched / totalRequired;
    const failureReasons: string[] = [];
    const missingSummary = (dimension: keyof OpcSupervisorTaskRequirement) =>
      missingRequirement[dimension].length ? ` ${dimension}[${missingRequirement[dimension].join("、")}]` : "";
    const missingText = missingSummary("skills") + missingSummary("knowledge")
      + missingSummary("tools") + missingSummary("models") + missingSummary("permissionCodes");
    if (missingText) failureReasons.push(`岗位能力声明未覆盖需求引用：${missingText.trim()}`);
    if (unresolvableSkillRefs.length) {
      failureReasons.push(`岗位技能引用不可解析：${unresolvableSkillRefs.join("、")}`);
    }
    if (missingActorPermissionCodes.length) {
      failureReasons.push(`操作者缺少所需 IAM 权限码：${missingActorPermissionCodes.join("、")}`);
    }
    considered.push({
      position,
      score,
      missingRequirement,
      missingActorPermissionCodes,
      unresolvableSkillRefs,
      valid: failureReasons.length === 0,
      failureReasons
    });
  }
  if (!considered.length) {
    return {
      outcome: "no_active_position",
      best: null,
      considered,
      reason: "当前团队无可派单的在岗 Agent 岗位（无 active 岗位或无团队可见岗位）"
    };
  }
  const valid = considered
    .filter((item) => item.valid)
    .sort((left, right) =>
      right.score - left.score || left.position.code.localeCompare(right.position.code));
  if (preferredPositionId) {
    const preferred = valid.find((item) => item.position.id === preferredPositionId);
    if (!preferred) {
      const preferredConsidered = considered.find((item) => item.position.id === preferredPositionId);
      return {
        outcome: "requirement_unmatched",
        best: null,
        considered,
        reason: preferredConsidered
          ? `指定岗位 ${preferredConsidered.position.code} 不满足任务需求：${preferredConsidered.failureReasons.join("；")}`
          : `指定岗位 ${preferredPositionId} 不在有效候选中（不在岗/无权/不满足需求）`
      };
    }
    return { outcome: "matched", best: preferred, considered, reason: `按指定岗位派单：${preferred.position.code}` };
  }
  if (!valid.length) {
    // 分类：若存在能力声明完全覆盖需求、仅操作者权限不足的候选 → 权限缺口；
    // 否则归为能力需求无岗位覆盖。
    const capabilityMatchedButActorMissing = considered.some((item) =>
      item.missingRequirement.skills.length === 0
      && item.missingRequirement.knowledge.length === 0
      && item.missingRequirement.tools.length === 0
      && item.missingRequirement.models.length === 0
      && item.missingRequirement.permissionCodes.length === 0
      && item.unresolvableSkillRefs.length === 0
      && item.missingActorPermissionCodes.length > 0);
    const detail = considered
      .map((item) => `${item.position.code}：${item.failureReasons.join("；")}`)
      .join(" | ");
    return {
      outcome: capabilityMatchedButActorMissing ? "actor_permission" : "requirement_unmatched",
      best: null,
      considered,
      reason: capabilityMatchedButActorMissing
        ? `无满足需求权限的在岗 Agent（操作者权限不足）：${detail}`
        : `无满足能力需求的在岗 Agent：${detail}`
    };
  }
  const best = valid[0]!;
  return {
    outcome: "matched",
    best,
    considered,
    reason: `按能力覆盖率 ${Math.round(best.score * 100)}% 选中岗位 ${best.position.code}`
      + (valid.length > 1 ? `（候选 ${considered.length} 个，有效 ${valid.length} 个）` : "")
  };
}

// ---------------------------------------------------------------------------
// 审计留痕（约束 1 第 5 项）
// ---------------------------------------------------------------------------

function recordAuditEvent(
  supervisor: OpcSupervisorStore,
  input: {
    teamId: string;
    actorId: string;
    taskKey: string;
    dispatchId: string;
    positionId: string;
    decision: OpcSupervisorAuditDecision;
    reason: string;
    capabilityBasis: OpcSupervisorCapabilityBasis | null;
  }
) {
  supervisor.saveAuditEvent({
    id: `opca_${randomUUID()}`,
    at: new Date().toISOString(),
    ...input
  });
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// 权限闸门错误分类（复用 T10 planOpcAgentDispatch → resolveOpcAgentPositionCapabilities 的强制点）
// ---------------------------------------------------------------------------

function classifyDispatchGateError(error: unknown): OpcSupervisorAuditDecision {
  const message = error instanceof Error ? error.message : String(error);
  if (/agent\.use/.test(message)) return "rejected_permission";
  if (/缺少岗位所需 IAM 权限码/.test(message)) return "rejected_permission";
  if (/不在岗/.test(message)) return "rejected_position_unavailable";
  if (/不存在或无权访问/.test(message)) return "rejected_no_candidate";
  return "rejected_capability_unresolvable";
}

// ---------------------------------------------------------------------------
// 转人工（约束 1 第 4 项：失败转人工队列/标记）
// ---------------------------------------------------------------------------

function escalateDispatchInternal(
  supervisor: OpcSupervisorStore,
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  dispatch: OpcSupervisorDispatchRecord,
  reason: string
): OpcSupervisorEscalationRecord {
  const position = registry.findOpcAgentPositionById(dispatch.positionId);
  const now = new Date().toISOString();
  dispatch.status = "escalated";
  dispatch.updatedAt = now;
  supervisor.saveDispatch(dispatch);
  const escalation: OpcSupervisorEscalationRecord = {
    id: `opcs_${randomUUID()}`,
    dispatchId: dispatch.id,
    taskKey: dispatch.taskKey,
    teamId: dispatch.teamId,
    positionId: dispatch.positionId,
    missionRunId: dispatch.missionRunId,
    escalationUserId: position?.config.escalationUserId ?? "",
    reason,
    status: "open",
    resolvedBy: "",
    resolvedAt: "",
    resolutionNote: "",
    createdAt: now,
    updatedAt: now
  };
  supervisor.saveEscalation(escalation);
  recordAuditEvent(supervisor, {
    teamId: dispatch.teamId,
    actorId: actor.id,
    taskKey: dispatch.taskKey,
    dispatchId: dispatch.id,
    positionId: dispatch.positionId,
    decision: "escalated",
    reason: escalation.escalationUserId
      ? `${reason}；已转人工（处置人 ${escalation.escalationUserId}）`
      : `${reason}；岗位未配置 escalationUserId，仅入队标记（待管理员处置）`,
    capabilityBasis: dispatch.capabilityBasis
  });
  return escalation;
}

/** 手动转人工（管理员/派单人显式触发；失败自动转人工的内部路径同此实现）。 */
export function escalateOpcSupervisorDispatch(
  supervisor: OpcSupervisorStore,
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  dispatchId: string,
  reason: string
) {
  const dispatch = supervisor.findDispatchById(dispatchId);
  if (!dispatch || dispatch.teamId !== actor.teamId) throw new Error("分派记录不存在或无权访问");
  if (actor.id !== dispatch.requestedBy && !hasIamPermission(actor, "agent.manage")) {
    throw new Error("仅派单人或具备 agent.manage 权限者可转人工");
  }
  if (dispatch.status === "resolved") throw new Error("分派已处置完成，无需转人工");
  const openExisting = supervisor.listEscalations()
    .find((item) => item.dispatchId === dispatch.id && item.status === "open");
  if (openExisting) throw new Error("该分派已存在未处置的转人工记录");
  return escalateDispatchInternal(supervisor, registry, actor, dispatch, reason.trim() || "人工主动转派");
}

/** 人工处置完成：转人工记录 resolved，分派记录 resolved（终态）。 */
export function resolveOpcSupervisorEscalation(
  supervisor: OpcSupervisorStore,
  actor: SessionUser,
  escalationId: string,
  note = ""
) {
  const escalation = supervisor.listEscalations().find((item) => item.id === escalationId);
  if (!escalation || escalation.teamId !== actor.teamId) throw new Error("转人工记录不存在或无权访问");
  if (escalation.status !== "open") throw new Error("转人工记录已处置，不能重复处置");
  if (actor.id !== escalation.escalationUserId && !hasIamPermission(actor, "agent.manage")) {
    throw new Error("仅指定处置人或具备 agent.manage 权限者可处置转人工记录");
  }
  const now = new Date().toISOString();
  escalation.status = "resolved";
  escalation.resolvedBy = actor.id;
  escalation.resolvedAt = now;
  escalation.resolutionNote = note.trim().slice(0, 500);
  escalation.updatedAt = now;
  supervisor.saveEscalation(escalation);
  const dispatch = supervisor.findDispatchById(escalation.dispatchId);
  if (dispatch) {
    dispatch.status = "resolved";
    dispatch.updatedAt = now;
    supervisor.saveDispatch(dispatch);
  }
  recordAuditEvent(supervisor, {
    teamId: escalation.teamId,
    actorId: actor.id,
    taskKey: escalation.taskKey,
    dispatchId: escalation.dispatchId,
    positionId: escalation.positionId,
    decision: "escalation_resolved",
    reason: `转人工已处置：${escalation.resolutionNote || "（无处置说明）"}`,
    capabilityBasis: null
  });
  return escalation;
}

// ---------------------------------------------------------------------------
// 派单主流程（约束 1 第 1-3 项：选择 → 权限闸门 → Mission 创建/关联）
// ---------------------------------------------------------------------------

/**
 * 派单流程（顺序即强制顺序，任一步失败即终止并留痕）：
 * ① 输入校验 → ② taskKey 幂等判重 → ③ agent.use 闸门 → ④ Agent 选择（能力+权限求交）
 * → ⑤ T10 派单计划（能力全量可解析性 + 岗位声明权限码授予校验，planOpcAgentDispatch）
 * → ⑥ 并发熔断（maxConcurrentMissions，首期串行/有限并行）→ ⑦ Mission 创建（注入工厂，
 * 有限内联重试）→ ⑧ 审计留痕。Mission 执行本身由既有内核与 AgentBackgroundRunner 承担，
 * 本模块不新增轮询。
 */
export async function dispatchOpcAgentTask(
  supervisor: OpcSupervisorStore,
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  rawInput: unknown,
  createMission: OpcSupervisorMissionFactory
): Promise<{ dispatch: OpcSupervisorDispatchRecord; duplicate: boolean }> {
  const input = opcSupervisorDispatchInputSchema.parse(rawInput);
  const requirement = requirementFromRaw(input.requirement);
  const existing = supervisor.findDispatchByTaskKey(actor.teamId, input.taskKey);
  if (existing) return { dispatch: existing, duplicate: true };
  if (!hasIamPermission(actor, "agent.use")) {
    recordAuditEvent(supervisor, {
      teamId: actor.teamId,
      actorId: actor.id,
      taskKey: input.taskKey,
      dispatchId: "",
      positionId: "",
      decision: "rejected_permission",
      reason: "操作者缺少 agent.use 权限，禁止派单（17号-A7 IAM 复用）",
      capabilityBasis: null
    });
    throw new Error("需要 agent.use 权限才能派发 Agent 任务");
  }
  // ④ Agent 选择
  const selection = selectOpcAgentCandidate(registry, actor, requirement, input.preferredPositionId || "");
  if (selection.outcome !== "matched" || !selection.best) {
    const decision: OpcSupervisorAuditDecision = selection.outcome === "actor_permission"
      ? "rejected_permission"
      : selection.outcome === "no_active_position"
        ? "rejected_no_candidate"
        : "rejected_capability_mismatch";
    recordAuditEvent(supervisor, {
      teamId: actor.teamId,
      actorId: actor.id,
      taskKey: input.taskKey,
      dispatchId: "",
      positionId: input.preferredPositionId || "",
      decision,
      reason: selection.reason,
      capabilityBasis: null
    });
    throw new Error(`Agent 选择失败：${selection.reason}`);
  }
  const best = selection.best;
  const capabilityBasis: OpcSupervisorCapabilityBasis = {
    score: best.score,
    matchedRequirement: requirementFromRaw({
      skills: requirement.skills.filter((ref) => !best.missingRequirement.skills.includes(ref)),
      knowledge: requirement.knowledge.filter((ref) => !best.missingRequirement.knowledge.includes(ref)),
      tools: requirement.tools.filter((ref) => !best.missingRequirement.tools.includes(ref)),
      models: requirement.models.filter((ref) => !best.missingRequirement.models.includes(ref)),
      permissionCodes: requirement.permissionCodes.filter((ref) => !best.missingRequirement.permissionCodes.includes(ref))
    }),
    alternativesConsidered: selection.considered.length,
    permissionCodesChecked: uniqueList(requirement.permissionCodes)
  };
  // ⑤ T10 派单计划（权限闸门 + 能力可解析性强校验复用点）
  let plan: OpcAgentDispatchPlan;
  try {
    plan = planOpcAgentDispatch(registry, actor, best.position.id, { goal: input.goal });
  } catch (error) {
    const decision = classifyDispatchGateError(error);
    recordAuditEvent(supervisor, {
      teamId: actor.teamId,
      actorId: actor.id,
      taskKey: input.taskKey,
      dispatchId: "",
      positionId: best.position.id,
      decision,
      reason: `派单闸门拒绝：${error instanceof Error ? error.message : String(error)}`,
      capabilityBasis
    });
    throw error;
  }
  // ⑥ 并发熔断（首期串行/有限并行；dispatched/retrying 计为占用）
  const activeForPosition = supervisor.listDispatches()
    .filter((item) => item.positionId === plan.positionId && ["dispatched", "retrying"].includes(item.status))
    .length;
  if (activeForPosition >= plan.maxConcurrentMissions) {
    recordAuditEvent(supervisor, {
      teamId: actor.teamId,
      actorId: actor.id,
      taskKey: input.taskKey,
      dispatchId: "",
      positionId: plan.positionId,
      decision: "rejected_capacity",
      reason: `岗位 ${plan.code} 并发 Mission 已达上限（${activeForPosition}/${plan.maxConcurrentMissions}），首期不超派`,
      capabilityBasis
    });
    throw new Error(`岗位 ${plan.code} 并发 Mission 已达上限（${plan.maxConcurrentMissions}），请稍后重试`);
  }
  // ⑦ Mission 创建（包装内核；有限内联重试，无轮询循环）
  const now = new Date().toISOString();
  const dispatchId = `opcd_${randomUUID()}`;
  const dispatch: OpcSupervisorDispatchRecord = {
    id: dispatchId,
    taskKey: input.taskKey,
    teamId: actor.teamId,
    requestedBy: actor.id,
    positionId: plan.positionId,
    positionCode: plan.code,
    goal: plan.goal,
    missionRunId: "",
    conversationId: `agc_supervisor_${dispatchId}`,
    status: "retrying",
    attemptCount: 0,
    maxAttempts: input.maxAttempts,
    capabilityBasis,
    createdAt: now,
    updatedAt: now
  };
  supervisor.saveDispatch(dispatch);
  // 审批强制点（R6/T13 §6）：复用内核既有审批通道（automationPolicy），不新建审批机制
  const automationPolicy: OpcSupervisorMissionFactoryContext["automationPolicy"] =
    plan.requiresApprovalForExternalWrite ? "approval" : "internal";
  let lastError: unknown = new Error("Mission 创建未执行");
  for (let attempt = 1; attempt <= dispatch.maxAttempts; attempt += 1) {
    try {
      const mission = await createMission(actor, plan.goal, {
        conversationId: dispatch.conversationId,
        automationPolicy
      });
      dispatch.missionRunId = mission.id;
      dispatch.status = "dispatched";
      dispatch.attemptCount = attempt;
      dispatch.updatedAt = new Date().toISOString();
      supervisor.saveDispatch(dispatch);
      recordAuditEvent(supervisor, {
        teamId: dispatch.teamId,
        actorId: actor.id,
        taskKey: dispatch.taskKey,
        dispatchId: dispatch.id,
        positionId: dispatch.positionId,
        decision: "dispatched",
        reason: `${selection.reason}；依据能力=${JSON.stringify(capabilityBasis.matchedRequirement)}；`
          + `Mission=${dispatch.missionRunId}（attempt ${attempt}/${dispatch.maxAttempts}）；`
          + `automationPolicy=${automationPolicy}`,
        capabilityBasis
      });
      return { dispatch, duplicate: false };
    } catch (error) {
      lastError = error;
      dispatch.attemptCount = attempt;
      dispatch.updatedAt = new Date().toISOString();
      supervisor.saveDispatch(dispatch);
      recordAuditEvent(supervisor, {
        teamId: dispatch.teamId,
        actorId: actor.id,
        taskKey: dispatch.taskKey,
        dispatchId: dispatch.id,
        positionId: dispatch.positionId,
        decision: "mission_create_retry",
        reason: `Mission 创建失败（attempt ${attempt}/${dispatch.maxAttempts}）：`
          + `${error instanceof Error ? error.message : String(error)}`,
        capabilityBasis
      });
      if (attempt < dispatch.maxAttempts) await delay(50 * attempt);
    }
  }
  // ⑧ 重试耗尽 → 失败转人工（队列/标记）
  const escalation = escalateDispatchInternal(
    supervisor,
    registry,
    actor,
    dispatch,
    `Mission 创建重试耗尽（${dispatch.maxAttempts} 次）：${lastError instanceof Error ? lastError.message : String(lastError)}`
  );
  throw new Error(`Mission 创建失败已转人工（escalation=${escalation.id}）：${lastError instanceof Error ? lastError.message : String(lastError)}`);
}

// ---------------------------------------------------------------------------
// 失败恢复（约束 1 第 4 项：首期有限重试）
// ---------------------------------------------------------------------------

/**
 * Mission 执行失败上报（由集成层/Monitor 在内核 Mission 失败时显式调用；本模块不探测）：
 * - 仍有重试额度 → 置 retrying，等待调用方执行 retryOpcSupervisorDispatch；
 * - 重试额度耗尽 → 自动转人工（队列/标记）。
 */
export function reportOpcSupervisorMissionFailure(
  supervisor: OpcSupervisorStore,
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  dispatchId: string,
  reason: string
): { action: "retry_scheduled" | "escalated"; dispatch: OpcSupervisorDispatchRecord; escalation?: OpcSupervisorEscalationRecord } {
  const dispatch = supervisor.findDispatchById(dispatchId);
  if (!dispatch || dispatch.teamId !== actor.teamId) throw new Error("分派记录不存在或无权访问");
  if (actor.id !== dispatch.requestedBy && !hasIamPermission(actor, "agent.manage")) {
    throw new Error("仅派单人或具备 agent.manage 权限者可上报失败");
  }
  if (!["dispatched", "retrying"].includes(dispatch.status)) {
    throw new Error(`分派当前状态 ${dispatch.status} 不接受失败上报`);
  }
  if (dispatch.attemptCount < dispatch.maxAttempts) {
    dispatch.status = "retrying";
    dispatch.updatedAt = new Date().toISOString();
    supervisor.saveDispatch(dispatch);
    recordAuditEvent(supervisor, {
      teamId: dispatch.teamId,
      actorId: actor.id,
      taskKey: dispatch.taskKey,
      dispatchId: dispatch.id,
      positionId: dispatch.positionId,
      decision: "retry_scheduled",
      reason: `Mission 执行失败，进入有限重试（attempt ${dispatch.attemptCount}/${dispatch.maxAttempts}）：${reason}`,
      capabilityBasis: dispatch.capabilityBasis
    });
    return { action: "retry_scheduled", dispatch };
  }
  const escalation = escalateDispatchInternal(supervisor, registry, actor, dispatch, `Mission 执行失败且重试额度耗尽：${reason}`);
  return { action: "escalated", dispatch, escalation };
}

/**
 * 执行有限重试（显式触发，非轮询）：重新包装内核创建新 Mission 并更新 missionRunId；
 * 重试创建再失败且额度耗尽 → 自动转人工。
 */
export async function retryOpcSupervisorDispatch(
  supervisor: OpcSupervisorStore,
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  dispatchId: string,
  createMission: OpcSupervisorMissionFactory
): Promise<{ action: "re_dispatched" | "retry_failed" | "escalated"; dispatch: OpcSupervisorDispatchRecord; escalation?: OpcSupervisorEscalationRecord }> {
  const dispatch = supervisor.findDispatchById(dispatchId);
  if (!dispatch || dispatch.teamId !== actor.teamId) throw new Error("分派记录不存在或无权访问");
  if (actor.id !== dispatch.requestedBy && !hasIamPermission(actor, "agent.manage")) {
    throw new Error("仅派单人或具备 agent.manage 权限者可重试分派");
  }
  if (!["dispatched", "retrying"].includes(dispatch.status)) {
    throw new Error(`分派当前状态 ${dispatch.status} 不能重试`);
  }
  if (dispatch.attemptCount >= dispatch.maxAttempts) {
    const escalation = escalateDispatchInternal(supervisor, registry, actor, dispatch, "重试额度耗尽，自动转人工");
    return { action: "escalated", dispatch, escalation };
  }
  dispatch.attemptCount += 1;
  dispatch.updatedAt = new Date().toISOString();
  supervisor.saveDispatch(dispatch);
  try {
    const mission = await createMission(actor, dispatch.goal, {
      conversationId: dispatch.conversationId,
      automationPolicy: "internal"
    });
    dispatch.missionRunId = mission.id;
    dispatch.status = "dispatched";
    dispatch.updatedAt = new Date().toISOString();
    supervisor.saveDispatch(dispatch);
    recordAuditEvent(supervisor, {
      teamId: dispatch.teamId,
      actorId: actor.id,
      taskKey: dispatch.taskKey,
      dispatchId: dispatch.id,
      positionId: dispatch.positionId,
      decision: "retry_dispatched",
      reason: `有限重试成功（attempt ${dispatch.attemptCount}/${dispatch.maxAttempts}）；新 Mission=${mission.id}`,
      capabilityBasis: dispatch.capabilityBasis
    });
    return { action: "re_dispatched", dispatch };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    recordAuditEvent(supervisor, {
      teamId: dispatch.teamId,
      actorId: actor.id,
      taskKey: dispatch.taskKey,
      dispatchId: dispatch.id,
      positionId: dispatch.positionId,
      decision: "retry_failed",
      reason: `重试创建失败（attempt ${dispatch.attemptCount}/${dispatch.maxAttempts}）：${message}`,
      capabilityBasis: dispatch.capabilityBasis
    });
    if (dispatch.attemptCount >= dispatch.maxAttempts) {
      const escalation = escalateDispatchInternal(supervisor, registry, actor, dispatch, `重试创建失败且额度耗尽：${message}`);
      return { action: "escalated", dispatch, escalation };
    }
    dispatch.status = "retrying";
    dispatch.updatedAt = new Date().toISOString();
    supervisor.saveDispatch(dispatch);
    return { action: "retry_failed", dispatch };
  }
}

// ---------------------------------------------------------------------------
// 查询接口（T15 Monitor 预留：统一观测层消费，本模块不主动推送）
// ---------------------------------------------------------------------------

export function listOpcSupervisorDispatches(supervisor: OpcSupervisorStore, actor: SessionUser) {
  return supervisor.listDispatches()
    .filter((item) => item.teamId === actor.teamId || actor.role === "super_admin")
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function listOpcSupervisorAuditTrail(
  supervisor: OpcSupervisorStore,
  actor: SessionUser,
  taskKey = ""
) {
  return supervisor.listAuditEvents()
    .filter((item) => item.teamId === actor.teamId || actor.role === "super_admin")
    .filter((item) => !taskKey || item.taskKey === taskKey)
    .sort((left, right) => right.at.localeCompare(left.at));
}

export function listOpcSupervisorEscalations(supervisor: OpcSupervisorStore, actor: SessionUser) {
  return supervisor.listEscalations()
    .filter((item) => item.teamId === actor.teamId || actor.role === "super_admin")
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

// ---------------------------------------------------------------------------
// MySQL 表字段设计草案（仅供评审；不执行任何 SQL/DDL，不创建表）
// ---------------------------------------------------------------------------

export const OPC_AGENT_SUPERVISOR_MYSQL_FIELD_DESIGN_DRAFT = {
  tables: [
    {
      table: "opc_agent_dispatch",
      purpose: "Agent 级分派记录（一行一次分派；Mission 状态权威仍归内核 agent_runs，本表只做分派协调态）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键，opcd_ 前缀" },
        { name: "task_key", type: "VARCHAR(96)", notes: "团队内幂等键，UNIQUE(team_id, task_key)" },
        { name: "team_id", type: "VARCHAR(64)" },
        { name: "requested_by", type: "VARCHAR(64)", notes: "派单人 user id" },
        { name: "position_id", type: "VARCHAR(64)", notes: "FK → opc_agent_registry.id（T10）" },
        { name: "position_code", type: "VARCHAR(64)" },
        { name: "goal", type: "TEXT" },
        { name: "mission_run_id", type: "VARCHAR(64)", notes: "内核 Mission id（agr_），权威归 GoodJob 内核" },
        { name: "conversation_id", type: "VARCHAR(96)", notes: "agc_supervisor_<id> 关联通道（T13 §4 关联 ID 对接点）" },
        { name: "status", type: "VARCHAR(16)", notes: "dispatched/retrying/escalated/resolved" },
        { name: "attempt_count", type: "INT" },
        { name: "max_attempts", type: "INT" },
        { name: "capability_basis_json", type: "JSON", notes: "能力匹配依据（审计）" },
        { name: "created_at", type: "DATETIME(3)" },
        { name: "updated_at", type: "DATETIME(3)" }
      ]
    },
    {
      table: "opc_agent_dispatch_audit",
      purpose: "分派决策审计事件（谁派给谁、为什么、依据什么能力）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键，opca_ 前缀" },
        { name: "at", type: "DATETIME(3)" },
        { name: "team_id", type: "VARCHAR(64)", notes: "索引" },
        { name: "actor_id", type: "VARCHAR(64)" },
        { name: "task_key", type: "VARCHAR(96)", notes: "索引" },
        { name: "dispatch_id", type: "VARCHAR(64)", notes: "索引" },
        { name: "position_id", type: "VARCHAR(64)" },
        { name: "decision", type: "VARCHAR(40)", notes: "dispatched/retry_*/escalated/rejected_*" },
        { name: "reason", type: "TEXT" },
        { name: "capability_basis_json", type: "JSON", notes: "可空" }
      ]
    },
    {
      table: "opc_agent_escalation",
      purpose: "失败转人工队列/标记（R5）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键，opcs_ 前缀" },
        { name: "dispatch_id", type: "VARCHAR(64)", notes: "FK → opc_agent_dispatch.id，索引" },
        { name: "task_key", type: "VARCHAR(96)" },
        { name: "team_id", type: "VARCHAR(64)", notes: "索引" },
        { name: "position_id", type: "VARCHAR(64)" },
        { name: "mission_run_id", type: "VARCHAR(64)" },
        { name: "escalation_user_id", type: "VARCHAR(64)", notes: "可空：空表示仅标记未指定处置人" },
        { name: "reason", type: "TEXT" },
        { name: "status", type: "VARCHAR(16)", notes: "open/resolved" },
        { name: "resolved_by", type: "VARCHAR(64)" },
        { name: "resolved_at", type: "DATETIME(3)" },
        { name: "resolution_note", type: "VARCHAR(500)" },
        { name: "created_at", type: "DATETIME(3)" },
        { name: "updated_at", type: "DATETIME(3)" }
      ]
    }
  ],
  note: "仅设计草案，不执行；opc_* 表建表须待 T10/T14/T16 字段设计评审通过后统一进行（24 号 §7 A-14 语义补充）。"
} as const;
