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

/**
 * 存储接口（CrmStore 式双实现；本模块自持接口，不改 store.ts 主接口）。
 *
 * 异步化（2026-12-14，39 号）：MySQL 实现必须异步，故全部方法返回 Promise；
 * memory 实现以 async 包装保持同一形状，调用方一律 await。
 */
export interface OpcAgentRegistryStore {
  mode: "memory" | "mysql";
  listOpcAgentPositions(): Promise<OpcAgentPositionRecord[]>;
  findOpcAgentPositionById(id: string): Promise<OpcAgentPositionRecord | undefined>;
  findOpcAgentPositionByCode(code: string, teamId: string): Promise<OpcAgentPositionRecord | undefined>;
  saveOpcAgentPosition(record: OpcAgentPositionRecord): Promise<void>;
  /** 物理删除（仅草稿岗位，由 deleteOpcAgentPosition 在状态校验后调用）。 */
  deleteOpcAgentPosition(id: string): Promise<void>;
  listOpcAgentPositionConfigVersions(positionId: string): Promise<OpcAgentPositionConfigVersion[]>;
  saveOpcAgentPositionConfigVersion(version: OpcAgentPositionConfigVersion): Promise<void>;
  /**
   * 内存实现内嵌知识文档集合，用于复用 agent-knowledge 的检索/可见性逻辑
   * （listAgentKnowledgeDocuments 需要 CrmStore 形状，内存实现提供该集合即可；
   * MySQL 实现由调用方传入真实 CrmStore，见 buildKnowledgeStoreAdapter）。
   */
  knowledgeDocuments: AgentKnowledgeDocument[];
  /** MySQL 实现下由调用方注入的真实 CrmStore（用于知识检索复用）；memory 实现为 undefined。 */
  crmStore?: CrmStore;
}

export function createMemoryOpcAgentRegistryStore(): OpcAgentRegistryStore {
  const positions: OpcAgentPositionRecord[] = [];
  const configVersions: OpcAgentPositionConfigVersion[] = [];
  const knowledgeDocuments: AgentKnowledgeDocument[] = [];
  return {
    mode: "memory",
    async listOpcAgentPositions() {
      return [...positions];
    },
    async findOpcAgentPositionById(id) {
      return positions.find((item) => item.id === id);
    },
    async findOpcAgentPositionByCode(code, teamId) {
      return positions.find((item) => item.code === code && item.teamId === teamId);
    },
    async saveOpcAgentPosition(record) {
      const index = positions.findIndex((item) => item.id === record.id);
      if (index >= 0) positions[index] = record;
      else positions.unshift(record);
    },
    async deleteOpcAgentPosition(id) {
      const index = positions.findIndex((item) => item.id === id);
      if (index >= 0) positions.splice(index, 1);
    },
    async listOpcAgentPositionConfigVersions(positionId) {
      return configVersions.filter((item) => item.positionId === positionId)
        .sort((left, right) => right.version - left.version);
    },
    async saveOpcAgentPositionConfigVersion(version) {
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
  "opc Agent Registry MySQL 实现需要 mysql2 连接池（createMysqlOpcAgentRegistryStore(pool, crmStore)）";

/** JSON 列读写辅助：mysql2 可能返回已解析对象或字符串，统一归一。 */
function parseJsonColumn<T>(raw: unknown, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === "string") {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

/**
 * DATETIME(3) → ISO 字符串。与 n8n-adapter.ts 的 toIso 同构：
 * 连接池以 UTC 会话写入（SET time_zone='+00:00'），读回按 UTC 解释，避免已知时区错位。
 */
function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  const text = String(value);
  const date = new Date(text.includes("T") || text.includes("Z") ? text : `${text.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/** ISO 字符串 → Date（写入 DATETIME(3)，由 UTC 会话落库）。 */
function toMysqlDate(iso: string): Date {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

const EMPTY_CAPABILITIES: OpcAgentPositionCapabilities = {
  modelRefs: [], toolRefs: [], skillRefs: [], knowledgeRefs: [], permissionCodes: []
};

const EMPTY_CONFIG: OpcAgentPositionConfig = {
  goalTemplate: "",
  maxConcurrentMissions: 1,
  requireApprovalForExternalWrite: true,
  escalationUserId: "",
  notes: ""
};

type MysqlRow = Record<string, unknown>;

function mapPositionRow(row: MysqlRow): OpcAgentPositionRecord {
  return {
    id: String(row.id),
    code: String(row.code),
    name: String(row.name),
    description: String(row.description ?? ""),
    teamId: String(row.team_id),
    ownerId: String(row.owner_id),
    status: String(row.status) as OpcAgentPositionStatus,
    currentVersion: Number(row.current_version ?? 0),
    capabilities: parseJsonColumn<OpcAgentPositionCapabilities>(row.capabilities_json, EMPTY_CAPABILITIES),
    config: parseJsonColumn<OpcAgentPositionConfig>(row.config_json, EMPTY_CONFIG),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapConfigVersionRow(row: MysqlRow): OpcAgentPositionConfigVersion {
  return {
    positionId: String(row.position_id),
    version: Number(row.version),
    revision: String(row.revision),
    capabilities: parseJsonColumn<OpcAgentPositionCapabilities>(row.capabilities_json, EMPTY_CAPABILITIES),
    config: parseJsonColumn<OpcAgentPositionConfig>(row.config_json, EMPTY_CONFIG),
    status: String(row.status) as "current" | "retired",
    publishedBy: String(row.published_by),
    publishedAt: toIso(row.published_at)
  };
}

/**
 * MySQL 实现（36 号已建 opc_agent_registry / opc_agent_config_version 表）。
 * 使用调用方传入的连接池，不自建连接、不执行 DDL。
 */
export function createMysqlOpcAgentRegistryStore(
  pool: import("mysql2/promise").Pool,
  crmStore?: CrmStore
): OpcAgentRegistryStore {
  return {
    mode: "mysql",
    async listOpcAgentPositions() {
      const [rows] = await pool.query("SELECT * FROM opc_agent_registry ORDER BY updated_at DESC");
      return (rows as MysqlRow[]).map(mapPositionRow);
    },
    async findOpcAgentPositionById(id) {
      const [rows] = await pool.query("SELECT * FROM opc_agent_registry WHERE id = ? LIMIT 1", [id]);
      const row = (rows as MysqlRow[])[0];
      return row ? mapPositionRow(row) : undefined;
    },
    async findOpcAgentPositionByCode(code, teamId) {
      const [rows] = await pool.query(
        "SELECT * FROM opc_agent_registry WHERE code = ? AND team_id = ? LIMIT 1",
        [code, teamId]
      );
      const row = (rows as MysqlRow[])[0];
      return row ? mapPositionRow(row) : undefined;
    },
    async saveOpcAgentPosition(record) {
      await pool.query(
        `INSERT INTO opc_agent_registry
          (id, code, name, description, team_id, owner_id, status, current_version, capabilities_json, config_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          name = VALUES(name), description = VALUES(description), status = VALUES(status),
          current_version = VALUES(current_version), capabilities_json = VALUES(capabilities_json),
          config_json = VALUES(config_json), updated_at = VALUES(updated_at)`,
        [
          record.id, record.code, record.name, record.description, record.teamId, record.ownerId,
          record.status, record.currentVersion, JSON.stringify(record.capabilities), JSON.stringify(record.config),
          toMysqlDate(record.createdAt), toMysqlDate(record.updatedAt)
        ]
      );
    },
    async deleteOpcAgentPosition(id) {
      await pool.query("DELETE FROM opc_agent_registry WHERE id = ?", [id]);
    },
    async listOpcAgentPositionConfigVersions(positionId) {
      const [rows] = await pool.query(
        "SELECT * FROM opc_agent_config_version WHERE position_id = ? ORDER BY version DESC",
        [positionId]
      );
      return (rows as MysqlRow[]).map(mapConfigVersionRow);
    },
    async saveOpcAgentPositionConfigVersion(version) {
      await pool.query(
        `INSERT INTO opc_agent_config_version
          (id, position_id, version, revision, capabilities_json, config_json, status, published_by, published_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          status = VALUES(status), capabilities_json = VALUES(capabilities_json),
          config_json = VALUES(config_json), published_by = VALUES(published_by),
          published_at = VALUES(published_at)`,
        [
          `${version.positionId}@${version.version}`, version.positionId, version.version, version.revision,
          JSON.stringify(version.capabilities), JSON.stringify(version.config), version.status,
          version.publishedBy, toMysqlDate(version.publishedAt)
        ]
      );
    },
    knowledgeDocuments: [],
    crmStore
  };
}

/** 存储解析：CRM_STORE=mysql 时需调用方显式传入连接池（见 createMysqlOpcAgentRegistryStore）。 */
export function resolveOpcAgentRegistryStore(): OpcAgentRegistryStore {
  if (process.env.CRM_STORE === "mysql") {
    throw new Error(OPC_AGENT_REGISTRY_MYSQL_NOT_IMPLEMENTED);
  }
  return createMemoryOpcAgentRegistryStore();
}

/**
 * CrmStore 形状适配：listAgentKnowledgeDocuments 只读取 store.agentKnowledgeDocuments
 * （distillationDocuments 恒空、不再读 store 其他字段），内存实现直接适配复用其
 * 可见性/排序/过滤逻辑，避免复制代码；MySQL 实现优先使用调用方注入的真实 CrmStore。
 */
function buildKnowledgeStoreAdapter(registry: OpcAgentRegistryStore): CrmStore {
  if (registry.crmStore) return registry.crmStore;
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

async function publishConfigVersion(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  position: OpcAgentPositionRecord,
  capabilities: OpcAgentPositionCapabilities,
  config: OpcAgentPositionConfig
) {
  const now = new Date().toISOString();
  const version = position.currentVersion + 1;
  for (const existing of await registry.listOpcAgentPositionConfigVersions(position.id)) {
    if (existing.status === "current") {
      await registry.saveOpcAgentPositionConfigVersion({ ...existing, status: "retired" });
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
  await registry.saveOpcAgentPositionConfigVersion(record);
  position.currentVersion = version;
  position.capabilities = capabilities;
  position.config = config;
  position.updatedAt = now;
  return record;
}

// ---------------------------------------------------------------------------
// 服务 API：登记 / 岗位 / 能力 / 状态 / 配置版本
// ---------------------------------------------------------------------------

export async function createOpcAgentPosition(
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
  if (await registry.findOpcAgentPositionByCode(input.code, actor.teamId)) {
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
  await registry.saveOpcAgentPosition(position);
  await publishConfigVersion(registry, actor, position, capabilities, config);
  await registry.saveOpcAgentPosition(position);
  return position;
}

export async function listOpcAgentPositions(registry: OpcAgentRegistryStore, actor: SessionUser) {
  if (!canUseOpcAgentRegistry(actor) && !canManageOpcAgentRegistry(actor)) {
    throw new Error("需要 agent.use 或 agent.manage 权限才能查看 Agent 岗位登记");
  }
  const positions = await registry.listOpcAgentPositions();
  return positions
    .filter((item) => canAccessOpcAgentPosition(item, actor))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
}

export async function getOpcAgentPosition(registry: OpcAgentRegistryStore, actor: SessionUser, id: string) {
  if (!canUseOpcAgentRegistry(actor) && !canManageOpcAgentRegistry(actor)) {
    throw new Error("需要 agent.use 或 agent.manage 权限才能查看 Agent 岗位登记");
  }
  const position = await registry.findOpcAgentPositionById(id);
  if (!position || !canAccessOpcAgentPosition(position, actor)) {
    throw new Error("Agent 岗位不存在或无权访问");
  }
  return position;
}

/** 更新能力声明与配置：整体发布新配置版本（旧版本标记 retired），不改状态。 */
export async function updateOpcAgentPosition(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string,
  rawInput: unknown
) {
  assertManage(actor);
  const position = await getOpcAgentPosition(registry, actor, id);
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
  await publishConfigVersion(registry, actor, position, capabilities, config);
  await registry.saveOpcAgentPosition(position);
  return position;
}

/** 状态机：draft → active ⇄ paused；active/paused → archived（终态，不可复活）。 */
export async function setOpcAgentPositionStatus(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string,
  status: OpcAgentPositionStatus
) {
  assertManage(actor);
  const position = await getOpcAgentPosition(registry, actor, id);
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
  await registry.saveOpcAgentPosition(position);
  return position;
}

/**
 * 删除登记记录（仅草稿可删；active/paused 须先归档，保留历史配置版本供审计）。
 * 经 store.deleteOpcAgentPosition 物理删除（memory 与 MySQL 行为一致）；
 * 配置版本行保留（与删除前 memory 行为一致，供审计追溯）。
 */
export async function deleteOpcAgentPosition(registry: OpcAgentRegistryStore, actor: SessionUser, id: string) {
  assertManage(actor);
  const position = await getOpcAgentPosition(registry, actor, id);
  if (position.status !== "draft") throw new Error("仅草稿岗位可删除；在岗/停岗岗位请先归档");
  await registry.deleteOpcAgentPosition(id);
  return position;
}

export async function listOpcAgentPositionConfigVersions(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string
) {
  await getOpcAgentPosition(registry, actor, id);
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
export async function resolveOpcAgentPositionCapabilities(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string
): Promise<OpcAgentPositionCapabilityEnvelope> {
  const position = await getOpcAgentPosition(registry, actor, id);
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
export async function planOpcAgentDispatch(
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  id: string,
  request: OpcAgentDispatchRequest
): Promise<OpcAgentDispatchPlan> {
  const capabilities = await resolveOpcAgentPositionCapabilities(registry, actor, id);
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
