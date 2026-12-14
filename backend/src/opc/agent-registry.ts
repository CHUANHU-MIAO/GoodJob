/**
 * Agent Registry（金方砖 AI OPC · M-1 / T10）
 *
 * 依据：24 号边界决策记录 R3（A-4 批准：Agent 岗位与能力注册归 GoodJob 自建）、
 * 17 号架构映射报告 M-1、V0.5 §3.8/§7、24 号 §7.1（T10 先行）。
 *
 * 范围（R3 / 约束 1 边界）：
 * - 注册的是「Agent 岗位」抽象：岗位定义、能力声明（模型/工具/技能/知识引用 + IAM 权限码）、
 *   状态、配置版本。不是运行时实例管理（Mission 派单与状态协调归 Supervisor T14）。
 * - 复用既有设施，不重复建设：
 *   - 能力检索：agent-skills.ts（listAgentSkills/getAgentSkill，17号-A4）
 *   - 知识检索：agent-knowledge.ts（listAgentKnowledgeDocuments，17号-A4）
 *   - 权限校验：auth.ts（hasIamPermission）+ iam/iam-foundation.ts（IAM_PERMISSION_CATALOG，17号-A7）
 *
 * 存储（硬约束）：
 * - 不创建任何数据库表（opc_* 表待 T10/T14/T16 字段设计评审后另行创建，11 清单"不提前建表"）。
 * - 采用 CrmStore 式双实现模式：本文件内定义 OpcAgentRegistryStore 接口，memory 实现（内嵌数组）
 *   先行；MySQL 实现仅预留接口层，全部方法抛 not-implemented。
 *   不改动 store.ts / mysql-store.ts 的 CrmStore 主接口（15,666 行单文件，评审前不动）。
 *
 * 禁止事项遵守情况：
 * - 不挂载路由（server.ts 未改动，挂载随 Supervisor T14 集成统一进行）；
 * - 不触碰 ai-agent.ts 执行内核（仅 type-only 引用 AgentActor 形状的 SessionUser）；
 * - 不新增轮询循环（本模块纯同步 CRUD + 解析，无 timer）。
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hasIamPermission } from "../auth.js";
import { getAgentSkill, listAgentSkills, type AgentSkill } from "../agent-skills.js";
import { listAgentKnowledgeDocuments } from "../agent-knowledge.js";
import { IAM_PERMISSION_CATALOG } from "../iam/iam-foundation.js";
import type { AgentKnowledgeDocument } from "../types.js";
import type { CrmStore } from "../store.js";
import type { SessionUser } from "../types.js";

/** 岗位状态：draft（草稿）→ active（在岗）⇄ paused（停岗）；archived（归档，终态）。 */
export type OpcAgentPositionStatus = "draft" | "active" | "paused" | "archived";

/** 模型引用用途：planning（计划）/ execution（执行）/ evaluation（评估）。 */
export type OpcAgentModelPurpose = "planning" | "execution" | "evaluation";

/** 可用模型引用（声明式 ref，指向 ai-engine-settings / AGENT_MODEL_ROUTE_* 路由名或模型配置标识）。 */
export interface OpcAgentModelRef {
  ref: string;
  purpose: OpcAgentModelPurpose;
}

/** 岗位能力声明：模型、工具、技能（agent-skills）、知识（agent-knowledge）、IAM 权限码。 */
export interface OpcAgentPositionCapabilities {
  modelRefs: OpcAgentModelRef[];
  toolRefs: string[];
  skillRefs: string[];
  knowledgeRefs: string[];
  permissionCodes: string[];
}

/** 岗位运行配置（版本化对象）。 */
export interface OpcAgentPositionConfig {
  goalTemplate: string;
  maxConcurrentMissions: number;
  requireApprovalForExternalWrite: boolean;
  escalationUserId: string;
  notes: string;
}

/** 配置版本：不可变快照；同一岗位同一时刻至多一个 current。 */
export interface OpcAgentPositionConfigVersion {
  positionId: string;
  version: number;
  revision: string;
  capabilities: OpcAgentPositionCapabilities;
  config: OpcAgentPositionConfig;
  status: "current" | "retired";
  publishedBy: string;
  publishedAt: string;
}

/** Agent 岗位登记记录（capabilities/config 为当前版本快照，历史见 config versions）。 */
export interface OpcAgentPositionRecord {
  id: string;
  code: string;
  name: string;
  description: string;
  teamId: string;
  ownerId: string;
  status: OpcAgentPositionStatus;
  currentVersion: number;
  capabilities: OpcAgentPositionCapabilities;
  config: OpcAgentPositionConfig;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// 存储接口（CrmStore 式双实现；本模块自持接口，不改 store.ts 主接口）
// ---------------------------------------------------------------------------

export interface OpcAgentRegistryStore {
  mode: "memory" | "mysql";
  listOpcAgentPositions(): OpcAgentPositionRecord[];
  findOpcAgentPositionById(id: string): OpcAgentPositionRecord | undefined;
  findOpcAgentPositionByCode(code: string, teamId: string): OpcAgentPositionRecord | undefined;
  saveOpcAgentPosition(record: OpcAgentPositionRecord): void;
  listOpcAgentPositionConfigVersions(positionId: string): OpcAgentPositionConfigVersion[];
  saveOpcAgentPositionConfigVersion(version: OpcAgentPositionConfigVersion): void;
  /**
   * 内存实现内嵌知识文档集合，用于复用 agent-knowledge 的检索/可见性逻辑
   * （listAgentKnowledgeDocuments 需要 CrmStore 形状，内存实现提供该集合即可；
   * MySQL 实现接入后由调用方传入真实 CrmStore，见 buildKnowledgeStoreAdapter）。
   */
  knowledgeDocuments: AgentKnowledgeDocument[];
}

export function createMemoryOpcAgentRegistryStore(): OpcAgentRegistryStore {
  const positions: OpcAgentPositionRecord[] = [];
  const configVersions: OpcAgentPositionConfigVersion[] = [];
  const knowledgeDocuments: AgentKnowledgeDocument[] = [];
  return {
    mode: "memory",
    listOpcAgentPositions() {
      return positions;
    },
    findOpcAgentPositionById(id) {
      return positions.find((item) => item.id === id);
    },
    findOpcAgentPositionByCode(code, teamId) {
      return positions.find((item) => item.code === code && item.teamId === teamId);
    },
    saveOpcAgentPosition(record) {
      const index = positions.findIndex((item) => item.id === record.id);
      if (index >= 0) positions[index] = record;
      else positions.unshift(record);
    },
    listOpcAgentPositionConfigVersions(positionId) {
      return configVersions.filter((item) => item.positionId === positionId)
        .sort((left, right) => right.version - left.version);
    },
    saveOpcAgentPositionConfigVersion(version) {
      const index = configVersions.findIndex(
        (item) => item.positionId === version.positionId && item.version === version.version
      );
      if (index >= 0) configVersions[index] = version;
      else configVersions.unshift(version);
    },
    knowledgeDocuments
  };
}

export const OPC_AGENT_REGISTRY_MYSQL_NOT_IMPLEMENTED =
  "opc Agent Registry MySQL 实现未启用：opc_* 表（opc_agent_registry / opc_agent_config_version）"
  + "待 T10/T14/T16 字段设计评审后另行创建（11 清单硬约束：不提前建表），当前仅 memory 实现可用";

/** MySQL 接口层预留：接口已定型，实现留空（全部方法抛 not-implemented），不执行任何 DDL。 */
export function createMysqlOpcAgentRegistryStore(): OpcAgentRegistryStore {
  const notImplemented = () => {
    throw new Error(OPC_AGENT_REGISTRY_MYSQL_NOT_IMPLEMENTED);
  };
  return {
    mode: "mysql",
    listOpcAgentPositions: notImplemented,
    findOpcAgentPositionById: notImplemented,
    findOpcAgentPositionByCode: notImplemented,
    saveOpcAgentPosition: notImplemented,
    listOpcAgentPositionConfigVersions: notImplemented,
    saveOpcAgentPositionConfigVersion: notImplemented,
    knowledgeDocuments: []
  };
}

/** 存储解析：CRM_STORE=mysql 时返回 MySQL 接口层预留实现（使用时会抛出说明性错误）。 */
export function resolveOpcAgentRegistryStore(): OpcAgentRegistryStore {
  return process.env.CRM_STORE === "mysql"
    ? createMysqlOpcAgentRegistryStore()
    : createMemoryOpcAgentRegistryStore();
}

/**
 * CrmStore 形状适配：listAgentKnowledgeDocuments 只读取 store.agentKnowledgeDocuments
 * （distillationDocuments 恒空、不再读 store 其他字段），内存实现直接适配复用其
 * 可见性/排序/过滤逻辑，避免复制代码；MySQL 接入后传入真实 CrmStore 即可。
 */
function buildKnowledgeStoreAdapter(registry: OpcAgentRegistryStore): CrmStore {
  return { agentKnowledgeDocuments: registry.knowledgeDocuments } as unknown as CrmStore;
}

// ---------------------------------------------------------------------------
// 输入校验（zod，风格对齐 agent-skills.ts / agent-triggers.ts）
// ---------------------------------------------------------------------------

const modelRefSchema = z.object({
  ref: z.string().trim().min(2).max(160),
  purpose: z.enum(["planning", "execution", "evaluation"]).default("execution")
}).strict();

const capabilitiesSchema = z.object({
  modelRefs: z.array(modelRefSchema).max(20).default([]),
  toolRefs: z.array(z.string().trim().min(2).max(120)).max(100).default([]),
  skillRefs: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
  knowledgeRefs: z.array(z.string().trim().min(2).max(160)).max(40).default([]),
  permissionCodes: z.array(z.string().trim().min(3).max(120)).max(40).default([])
}).strict();

const positionConfigSchema = z.object({
  goalTemplate: z.string().trim().max(2000).default(""),
  maxConcurrentMissions: z.coerce.number().int().min(1).max(10).default(1),
  requireApprovalForExternalWrite: z.boolean().default(true),
  escalationUserId: z.string().trim().max(80).default(""),
  notes: z.string().trim().max(1000).default("")
}).strict();

export const opcAgentPositionInputSchema = z.object({
  code: z.string().regex(/^[a-z0-9][a-z0-9_-]{1,63}$/u, "岗位编码仅允许小写字母/数字/中划线/下划线"),
  name: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).default(""),
  // 注意：嵌套对象用 partial，避免外层 parse 时把未提供的数组字段填充为默认空值
  capabilities: capabilitiesSchema.partial().optional(),
  config: positionConfigSchema.partial().optional()
}).strict();

export type OpcAgentPositionInput = z.infer<typeof opcAgentPositionInputSchema>;

// ---------------------------------------------------------------------------
// 复用点校验（17号-A4 skills/knowledge、17号-A7 IAM）
// ---------------------------------------------------------------------------

const IAM_PERMISSION_CODE_SET = new Set(IAM_PERMISSION_CATALOG.map((item) => item.code));

/** IAM 复用点 1：岗位声明的权限码必须存在于 IAM 权限目录（iam-foundation.ts IAM_PERMISSION_CATALOG）。 */
export function validateOpcCapabilityPermissionCodes(codes: string[]) {
  const unknown = [...new Set(codes)].filter((code) => !IAM_PERMISSION_CODE_SET.has(code));
  if (unknown.length) {
    throw new Error(`岗位能力声明包含未知 IAM 权限码：${unknown.join("、")}（须登记于 IAM_PERMISSION_CATALOG）`);
  }
}

/** skills 复用点：岗位声明的 skillRefs 必须能在 agent-skills 目录中解析到（默认要求 active）。 */
export function validateOpcCapabilitySkillRefs(skillRefs: string[], options: { allowInactive?: boolean } = {}) {
  const unknown = [...new Set(skillRefs)].filter((ref) => {
    const skill = getAgentSkill(ref);
    return !skill || (!options.allowInactive && skill.status !== "active");
  });
  if (unknown.length) {
    throw new Error(`岗位能力声明包含不可用技能引用：${unknown.join("、")}（agent-skills 中不存在或未启用）`);
  }
}

/** 知识复用点：岗位声明的 knowledgeRefs 必须解析为系统知识（agent-knowledge 目录）或已发布托管知识文档。 */
export function validateOpcCapabilityKnowledgeRefs(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  knowledgeRefs: string[]
) {
  if (!knowledgeRefs.length) return;
  const documents = listAgentKnowledgeDocuments(buildKnowledgeStoreAdapter(registry), actor, {
    status: "published"
  });
  const known = new Set<string>();
  for (const document of documents) {
    known.add(document.id);
    known.add(document.module);
  }
  const unknown = [...new Set(knowledgeRefs)].filter((ref) => !known.has(ref));
  if (unknown.length) {
    throw new Error(`岗位能力声明包含不可解析知识引用：${unknown.join("、")}（须为系统知识 id/module 或已发布知识文档）`);
  }
}

function canManageOpcAgentRegistry(actor: SessionUser) {
  return hasIamPermission(actor, "agent.manage");
}

function canUseOpcAgentRegistry(actor: SessionUser) {
  return hasIamPermission(actor, "agent.use");
}

function canAccessOpcAgentPosition(record: OpcAgentPositionRecord, actor: SessionUser) {
  return record.teamId === actor.teamId || actor.role === "super_admin";
}

function assertManage(actor: SessionUser) {
  if (!canManageOpcAgentRegistry(actor)) throw new Error("需要 agent.manage 权限才能管理 Agent 岗位登记");
}

function parseCapabilities(raw: unknown) {
  return capabilitiesSchema.parse(raw ?? {});
}

function parsePositionConfig(raw: unknown) {
  return positionConfigSchema.parse(raw ?? {});
}

function publishConfigVersion(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  position: OpcAgentPositionRecord,
  capabilities: OpcAgentPositionCapabilities,
  config: OpcAgentPositionConfig
) {
  const now = new Date().toISOString();
  const version = position.currentVersion + 1;
  for (const existing of registry.listOpcAgentPositionConfigVersions(position.id)) {
    if (existing.status === "current") {
      registry.saveOpcAgentPositionConfigVersion({ ...existing, status: "retired" });
    }
  }
  const record: OpcAgentPositionConfigVersion = {
    positionId: position.id,
    version,
    revision: `${position.code}@${version}`,
    capabilities,
    config,
    status: "current",
    publishedBy: actor.id,
    publishedAt: now
  };
  registry.saveOpcAgentPositionConfigVersion(record);
  position.currentVersion = version;
  position.capabilities = capabilities;
  position.config = config;
  position.updatedAt = now;
  return record;
}

// ---------------------------------------------------------------------------
// 服务 API：登记 / 岗位 / 能力 / 状态 / 配置版本
// ---------------------------------------------------------------------------

export function createOpcAgentPosition(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  rawInput: unknown
) {
  assertManage(actor);
  const input = opcAgentPositionInputSchema.parse(rawInput);
  const capabilities = parseCapabilities(input.capabilities);
  const config = parsePositionConfig(input.config);
  validateOpcCapabilityPermissionCodes(capabilities.permissionCodes);
  validateOpcCapabilitySkillRefs(capabilities.skillRefs);
  validateOpcCapabilityKnowledgeRefs(registry, actor, capabilities.knowledgeRefs);
  if (registry.findOpcAgentPositionByCode(input.code, actor.teamId)) {
    throw new Error(`岗位编码 ${input.code} 在当前团队已存在`);
  }
  const now = new Date().toISOString();
  const position: OpcAgentPositionRecord = {
    id: `opcap_${randomUUID()}`,
    code: input.code,
    name: input.name,
    description: input.description,
    teamId: actor.teamId,
    ownerId: actor.id,
    status: "draft",
    currentVersion: 0,
    capabilities,
    config,
    createdAt: now,
    updatedAt: now
  };
  registry.saveOpcAgentPosition(position);
  publishConfigVersion(registry, actor, position, capabilities, config);
  registry.saveOpcAgentPosition(position);
  return position;
}

export function listOpcAgentPositions(registry: OpcAgentRegistryStore, actor: SessionUser) {
  if (!canUseOpcAgentRegistry(actor) && !canManageOpcAgentRegistry(actor)) {
    throw new Error("需要 agent.use 或 agent.manage 权限才能查看 Agent 岗位登记");
  }
  return registry.listOpcAgentPositions()
    .filter((item) => canAccessOpcAgentPosition(item, actor))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export function getOpcAgentPosition(registry: OpcAgentRegistryStore, actor: SessionUser, id: string) {
  if (!canUseOpcAgentRegistry(actor) && !canManageOpcAgentRegistry(actor)) {
    throw new Error("需要 agent.use 或 agent.manage 权限才能查看 Agent 岗位登记");
  }
  const position = registry.findOpcAgentPositionById(id);
  if (!position || !canAccessOpcAgentPosition(position, actor)) {
    throw new Error("Agent 岗位不存在或无权访问");
  }
  return position;
}

/** 更新能力声明与配置：整体发布新配置版本（旧版本标记 retired），不改状态。 */
export function updateOpcAgentPosition(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string,
  rawInput: unknown
) {
  assertManage(actor);
  const position = getOpcAgentPosition(registry, actor, id);
  if (position.status === "archived") throw new Error("岗位已归档，不能更新");
  const input = opcAgentPositionInputSchema.partial().strict().parse(rawInput);
  const capabilities = parseCapabilities({
    ...position.capabilities,
    ...(input.capabilities ? capabilitiesSchema.partial().parse(input.capabilities) : {})
  });
  const config = parsePositionConfig({
    ...position.config,
    ...(input.config ? positionConfigSchema.partial().parse(input.config) : {})
  });
  validateOpcCapabilityPermissionCodes(capabilities.permissionCodes);
  validateOpcCapabilitySkillRefs(capabilities.skillRefs);
  validateOpcCapabilityKnowledgeRefs(registry, actor, capabilities.knowledgeRefs);
  if (input.name !== undefined) position.name = input.name;
  if (input.description !== undefined) position.description = input.description;
  publishConfigVersion(registry, actor, position, capabilities, config);
  registry.saveOpcAgentPosition(position);
  return position;
}

/** 状态机：draft → active ⇄ paused；active/paused → archived（终态，不可复活）。 */
export function setOpcAgentPositionStatus(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string,
  status: OpcAgentPositionStatus
) {
  assertManage(actor);
  const position = getOpcAgentPosition(registry, actor, id);
  if (position.status === "archived") throw new Error("岗位已归档（终态），不能变更状态");
  if (status === "archived" && position.status === "draft") {
    throw new Error("草稿岗位请直接删除记录，不走归档状态");
  }
  if (status === "active") {
    // 激活前强制重新校验能力引用仍然可解析（技能可能已下架、知识可能已撤回发布）
    validateOpcCapabilitySkillRefs(position.capabilities.skillRefs);
    validateOpcCapabilityKnowledgeRefs(registry, actor, position.capabilities.knowledgeRefs);
    validateOpcCapabilityPermissionCodes(position.capabilities.permissionCodes);
  }
  position.status = status;
  position.updatedAt = new Date().toISOString();
  registry.saveOpcAgentPosition(position);
  return position;
}

/** 删除登记记录（仅草稿可删；active/paused 须先归档，保留历史配置版本供审计）。 */
export function deleteOpcAgentPosition(registry: OpcAgentRegistryStore, actor: SessionUser, id: string) {
  assertManage(actor);
  const position = getOpcAgentPosition(registry, actor, id);
  if (position.status !== "draft") throw new Error("仅草稿岗位可删除；在岗/停岗岗位请先归档");
  const positions = registry.listOpcAgentPositions();
  const index = positions.findIndex((item) => item.id === id);
  if (index >= 0) positions.splice(index, 1);
  return position;
}

export function listOpcAgentPositionConfigVersions(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string
) {
  getOpcAgentPosition(registry, actor, id);
  return registry.listOpcAgentPositionConfigVersions(id);
}

// ---------------------------------------------------------------------------
// 能力解析（Supervisor T14 / Monitor T15 接口预留）
// ---------------------------------------------------------------------------

export interface OpcAgentPositionCapabilityEnvelope {
  position: OpcAgentPositionRecord;
  skills: AgentSkill[];
  knowledge: AgentKnowledgeDocument[];
  modelRefs: OpcAgentModelRef[];
  toolRefs: string[];
  /** 与操作者 IAM 权限求交后的有效权限码（Agent 只能使用当前用户权限，契约同 agent-knowledge）。 */
  permissionCodes: string[];
  missingPermissionCodes: string[];
  config: OpcAgentPositionConfig;
}

/**
 * 解析岗位的有效能力包（供 Supervisor T14 派单前调用）：
 * - 岗位必须处于 active；
 * - 操作者必须具备 agent.use；
 * - 岗位声明的每个 IAM 权限码必须已授予操作者（17号-A7 复用：hasIamPermission），
 *   缺失时抛错并列出缺失码（权限审批不得被绕过）；
 * - skillRefs 解析为 agent-skills 实体（active），knowledgeRefs 解析为
 *   已发布知识文档（系统 + 托管，17号-A4 复用）。
 */
export function resolveOpcAgentPositionCapabilities(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string
): OpcAgentPositionCapabilityEnvelope {
  const position = getOpcAgentPosition(registry, actor, id);
  if (!canUseOpcAgentRegistry(actor)) throw new Error("需要 agent.use 权限才能派发 Agent 岗位任务");
  if (position.status !== "active") throw new Error(`岗位 ${position.code} 当前状态为 ${position.status}，不在岗`);
  const missingPermissionCodes = [...new Set(position.capabilities.permissionCodes)]
    .filter((code) => !hasIamPermission(actor, code));
  if (missingPermissionCodes.length) {
    throw new Error(`操作者缺少岗位所需 IAM 权限码：${missingPermissionCodes.join("、")}`);
  }
  const skillRefs = new Set(position.capabilities.skillRefs);
  const skills = listAgentSkills().filter((skill) => skillRefs.has(skill.id));
  const knowledgeRefs = new Set(position.capabilities.knowledgeRefs);
  const knowledge = listAgentKnowledgeDocuments(buildKnowledgeStoreAdapter(registry), actor, {
    status: "published"
  }).filter((document) => knowledgeRefs.has(document.id) || knowledgeRefs.has(document.module));
  return {
    position,
    skills,
    knowledge,
    modelRefs: position.capabilities.modelRefs,
    toolRefs: position.capabilities.toolRefs,
    permissionCodes: [...new Set(position.capabilities.permissionCodes)],
    missingPermissionCodes,
    config: position.config
  };
}

export interface OpcAgentDispatchRequest {
  goal: string;
  context?: Record<string, unknown>;
}

export interface OpcAgentDispatchPlan {
  positionId: string;
  code: string;
  name: string;
  currentVersion: number;
  goal: string;
  capabilities: OpcAgentPositionCapabilityEnvelope;
  requiresApprovalForExternalWrite: boolean;
  maxConcurrentMissions: number;
  escalationUserId: string;
}

/**
 * Supervisor T14 派单计划接口预留：仅生成派单计划（能力包 + 目标串 + 审批/熔断参数），
 * 不创建 Mission、不触发执行——执行编排由 Supervisor（T14）包装既有内核（17号-A3）完成。
 */
export function planOpcAgentDispatch(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string,
  request: OpcAgentDispatchRequest
): OpcAgentDispatchPlan {
  const capabilities = resolveOpcAgentPositionCapabilities(registry, actor, id);
  const goal = capabilities.config.goalTemplate
    ? `${capabilities.config.goalTemplate}\n${request.goal}`.trim()
    : request.goal.trim();
  return {
    positionId: capabilities.position.id,
    code: capabilities.position.code,
    name: capabilities.position.name,
    currentVersion: capabilities.position.currentVersion,
    goal,
    capabilities,
    requiresApprovalForExternalWrite: capabilities.config.requireApprovalForExternalWrite,
    maxConcurrentMissions: capabilities.config.maxConcurrentMissions,
    escalationUserId: capabilities.config.escalationUserId
  };
}

// ---------------------------------------------------------------------------
// MySQL 表字段设计草案（仅供评审；不执行任何 SQL/DDL，不创建表）
// ---------------------------------------------------------------------------

export const OPC_AGENT_REGISTRY_MYSQL_FIELD_DESIGN_DRAFT = {
  tables: [
    {
      table: "opc_agent_registry",
      purpose: "Agent 岗位登记主表（一行一个岗位，能力/配置快照随当前版本冗余）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键，opcap_ 前缀" },
        { name: "code", type: "VARCHAR(64)", notes: "岗位编码，UNIQUE(code, team_id)" },
        { name: "name", type: "VARCHAR(120)", notes: "岗位名称" },
        { name: "description", type: "VARCHAR(500)", notes: "岗位描述" },
        { name: "team_id", type: "VARCHAR(64)", notes: "归属团队（对齐既有 tenants/users 体系）" },
        { name: "owner_id", type: "VARCHAR(64)", notes: "创建人 user id" },
        { name: "status", type: "VARCHAR(16)", notes: "draft/active/paused/archived" },
        { name: "current_version", type: "INT", notes: "当前配置版本号" },
        { name: "capabilities_json", type: "JSON", notes: "当前能力声明快照（model/tool/skill/knowledge refs + permissionCodes）" },
        { name: "config_json", type: "JSON", notes: "当前运行配置快照" },
        { name: "created_at", type: "DATETIME(3)" },
        { name: "updated_at", type: "DATETIME(3)" }
      ]
    },
    {
      table: "opc_agent_config_version",
      purpose: "岗位配置版本表（不可变快照，审计用）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键" },
        { name: "position_id", type: "VARCHAR(64)", notes: "FK → opc_agent_registry.id" },
        { name: "version", type: "INT", notes: "UNIQUE(position_id, version)" },
        { name: "revision", type: "VARCHAR(96)", notes: "<code>@<version>" },
        { name: "capabilities_json", type: "JSON" },
        { name: "config_json", type: "JSON" },
        { name: "status", type: "VARCHAR(16)", notes: "current/retired" },
        { name: "published_by", type: "VARCHAR(64)" },
        { name: "published_at", type: "DATETIME(3)" }
      ]
    }
  ],
  note: "仅设计草案，不执行；opc_* 表建表须待 T10/T14/T16 字段设计评审通过后统一进行（24 号 §7 A-14 语义补充）。"
} as const;
