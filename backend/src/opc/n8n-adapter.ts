/**
 * T13 · n8n 集成适配层运行时实现（M-5，2026-12-14）
 *
 * 依据：24 号边界决策记录（已冻结）R1/R2/R6/R7、§6.1 约束 2/3/4；
 * 29 号接口设计（接口先行稿）；37 号 T4 连通性验证记录（部署与 API 形态实测）。
 *
 * 范围（本文件）：
 * - 回调侧处理管线：raw body → ①签名校验 → ②schema 校验 → ③幂等判重 → ④关联解析
 *   → ⑤风险分级 → ⑥处理（仅观测镜像）或 503（outbound.request 过渡期）。
 * - 关联存储：opc_n8n_engine_link / opc_n8n_observed_mirror / opc_monitor_reconciliation
 *   / opc_monitor_event_log（36 号已建表），memory + MySQL 双实现。
 *
 * 硬约束遵守：
 * - 状态权威：只写 observed_* 镜像字段，绝不触碰 Mission/Step 权威状态（24 号 §6.1 约束 2）。
 * - 权限：回调是引擎身份（经签名确立），不是用户身份；不携带也不接受任何用户凭据；
 *   信封中的 approval/confirmed 类字段一律忽略（29 号 §6 防伪造）。
 * - 对外发送唯一出口：三入口治理（31 号）完成并开启前，outbound.request 一律 503
 *   N8N_OUTBOUND_NOT_AVAILABLE（24 号 §6.1 约束 4）。
 * - 仅自有代码：不引用任何 n8n 源码/构建产物（16 号场景 6）。
 * - 不触碰 ai-agent.ts 执行内核；不新增轮询循环；本文件不 import server-core.ts。
 *
 * 已知局限（记入 38 号）：nonce 重放缓存与 memory store 为进程内实现，
 * 多实例部署需共享存储；MySQL 模式下 nonce 缓存仍为进程内（单实例 Node 服务可用）。
 */
import { createHash, createHmac, randomUUID } from "node:crypto";
import { z } from "zod";
import { verifyHmacWebhookSignature } from "../integrations/integration-webhook.js";
import type {
  N8nAdapterErrorCode,
  N8nCallbackEventType,
  N8nCallbackOutcome,
  N8nCallbackRiskAssessment,
  N8nEngineLinkRecord,
  N8nExecutionStatus,
  N8nLinkDispatchStatus
} from "./n8n-adapter-types.js";

// ---------------------------------------------------------------------------
// §1 配置（29 号 §1.1；T4 实测：n8n 与 GoodJob 同机，127.0.0.1:5678）
// ---------------------------------------------------------------------------

export interface N8nAdapterConfig {
  /** 总开关：默认关闭（对齐 outbound-mail-gateway 默认旁路模式） */
  enabled: boolean;
  baseUrl: string;
  apiKey: string;
  /** 回调签名主密钥（≥32 字符，独立于 INTEGRATION_CREDENTIAL_KEY） */
  signingMasterKey: string;
  deploymentId: string;
  toleranceSeconds: number;
  triggerTimeoutMs: number;
  queryTimeoutMs: number;
}

export const N8N_ADAPTER_ENV = {
  enabled: "N8N_ADAPTER_ENABLED",
  baseUrl: "N8N_BASE_URL",
  apiKey: "N8N_API_KEY",
  signingKey: "N8N_CALLBACK_SIGNING_KEY",
  deploymentId: "N8N_DEPLOYMENT_ID"
} as const;

export function readN8nAdapterConfig(env: NodeJS.ProcessEnv = process.env): N8nAdapterConfig {
  const number = (value: string | undefined, fallback: number) => {
    const parsed = Number(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
  };
  return {
    enabled: env[N8N_ADAPTER_ENV.enabled] === "true",
    baseUrl: String(env[N8N_ADAPTER_ENV.baseUrl] || "").trim().replace(/\/+$/u, ""),
    apiKey: String(env[N8N_ADAPTER_ENV.apiKey] || "").trim(),
    signingMasterKey: String(env[N8N_ADAPTER_ENV.signingKey] || "").trim(),
    deploymentId: String(env[N8N_ADAPTER_ENV.deploymentId] || "default").trim() || "default",
    toleranceSeconds: number(env.N8N_CALLBACK_TOLERANCE_SECONDS, 300),
    triggerTimeoutMs: number(env.N8N_TRIGGER_TIMEOUT_MS, 30_000),
    queryTimeoutMs: number(env.N8N_QUERY_TIMEOUT_MS, 10_000)
  };
}

/** 配置是否具备回调处理条件（缺签名密钥时回调一律 401，不降级放行） */
export function isCallbackConfigured(config: N8nAdapterConfig): boolean {
  return config.signingMasterKey.length >= 32;
}

// ---------------------------------------------------------------------------
// §3 签名校验（29 号 §3：与 integration-webhook.ts 同构，复用其校验实现）
// ---------------------------------------------------------------------------

/**
 * 密钥派生：HMAC-SHA256(master, "goodjob-n8n-callback-v1\n<deploymentId>")。
 * 与 integration-credential-vault 的 keyFromMaster + 上下文绑定思路同源。
 */
export function deriveN8nCallbackSecret(masterKey: string, deploymentId: string): string {
  if (masterKey.trim().length < 32) {
    throw Object.assign(new Error("n8n 回调签名主密钥无效"), {
      code: "N8N_CALLBACK_NOT_CONFIGURED",
      status: 503
    });
  }
  return createHmac("sha256", masterKey)
    .update(`goodjob-n8n-callback-v1\n${deploymentId}`)
    .digest("base64url");
}

const sha256Hex = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");

/** nonce 重放守卫（29 号 §3.2；进程内实现，TTL ≥ 2×容差窗口） */
export interface NonceReplayGuard {
  /** 返回 true 表示首次出现并已登记；false 表示重放 */
  checkAndRemember(nonce: string, nowMs: number): boolean;
  size(): number;
}

export function createMemoryNonceReplayGuard(options: { ttlMs?: number; maxEntries?: number } = {}): NonceReplayGuard {
  const ttlMs = options.ttlMs ?? 10 * 60 * 1000;
  const maxEntries = options.maxEntries ?? 10_000;
  const seen = new Map<string, number>();
  return {
    checkAndRemember(nonce, nowMs) {
      for (const [key, expiresAt] of seen) {
        if (expiresAt <= nowMs) seen.delete(key);
      }
      if (seen.has(nonce)) return false;
      if (seen.size >= maxEntries) {
        const oldest = seen.keys().next();
        if (!oldest.done) seen.delete(oldest.value);
      }
      seen.set(nonce, nowMs + ttlMs);
      return true;
    },
    size: () => seen.size
  };
}

// ---------------------------------------------------------------------------
// §2.2 回调信封 schema（29 号 §2.2 草案收敛；未知字段 strip，不 strict）
// ---------------------------------------------------------------------------

export const N8N_CALLBACK_EVENT_TYPES: N8nCallbackEventType[] = [
  "execution.started",
  "execution.succeeded",
  "execution.failed",
  "execution.canceled",
  "execution.crashed",
  "node.result",
  "cost.usage",
  "outbound.request"
];

export const n8nCallbackEnvelopeSchema = z.object({
  schemaVersion: z.literal("v1"),
  eventId: z.string().trim().min(8).max(160),
  workflowRunId: z.string().trim().min(4).max(130),
  n8nExecutionId: z.string().trim().min(1).max(130).optional(),
  workflowCode: z.string().trim().max(160).default(""),
  eventType: z.enum([
    "execution.started",
    "execution.succeeded",
    "execution.failed",
    "execution.canceled",
    "execution.crashed",
    "node.result",
    "cost.usage",
    "outbound.request"
  ]),
  occurredAt: z.string().trim().min(10).max(40),
  attempt: z.number().int().min(1).max(50).default(1),
  payload: z.record(z.unknown()).default({}),
  costUsage: z.record(z.unknown()).optional()
});

export type N8nCallbackEnvelopeInput = z.input<typeof n8nCallbackEnvelopeSchema>;
export type N8nCallbackEnvelopeParsed = z.output<typeof n8nCallbackEnvelopeSchema>;

/** 信封中任何"自带审批通过"语义的字段名（29 号 §6：一律忽略，仅审计对照） */
const APPROVAL_CLAIM_KEYS = ["approval", "approved", "confirmed", "approvalPassed", "confirmedBy", "skipApproval"];

export function hasEnvelopeApprovalClaim(raw: unknown): boolean {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return false;
  const record = raw as Record<string, unknown>;
  if (APPROVAL_CLAIM_KEYS.some((key) => key in record)) return true;
  const payload = record.payload;
  if (payload && typeof payload === "object" && !Array.isArray(payload)) {
    return APPROVAL_CLAIM_KEYS.some((key) => key in (payload as Record<string, unknown>));
  }
  return false;
}

// ---------------------------------------------------------------------------
// §6 风险分级（29 号 §6 草案；最终分级表待 T14 Supervisor 收敛）
// ---------------------------------------------------------------------------

export function assessCallbackRisk(eventType: N8nCallbackEventType, approvalClaimIgnored: boolean): N8nCallbackRiskAssessment {
  const highRisk = eventType === "outbound.request";
  return {
    tier: highRisk ? "high_risk" : "low_risk",
    // 过渡期：outbound.request 不进审批挂点，直接 503（三入口治理未完成，29 号 §7）
    approvalHook: null,
    envelopeApprovalClaimIgnored: approvalClaimIgnored
  };
}

// ---------------------------------------------------------------------------
// §5.1 状态映射（n8n 权威 → GoodJob 观测镜像；禁止改写 Mission 状态）
// ---------------------------------------------------------------------------

export type N8nObservedHint = "notify" | "result_ready" | "failure_notice" | "canceled_notice" | "stale_detected" | null;

export interface ObservedStatusMapping {
  observedN8nStatus: N8nExecutionStatus | null;
  hint: N8nObservedHint;
  terminal: boolean;
}

const TERMINAL_STATUSES: N8nExecutionStatus[] = ["succeeded", "failed", "canceled", "crashed"];

export function isTerminalObservedStatus(status: N8nExecutionStatus | "stale" | null | undefined): boolean {
  return Boolean(status && TERMINAL_STATUSES.includes(status as N8nExecutionStatus));
}

export function mapEventToObservedStatus(eventType: N8nCallbackEventType): ObservedStatusMapping {
  switch (eventType) {
    case "execution.started":
      return { observedN8nStatus: "running", hint: "notify", terminal: false };
    case "execution.succeeded":
      return { observedN8nStatus: "succeeded", hint: "result_ready", terminal: true };
    case "execution.failed":
    case "execution.crashed":
      return { observedN8nStatus: "failed", hint: "failure_notice", terminal: true };
    case "execution.canceled":
      return { observedN8nStatus: "canceled", hint: "canceled_notice", terminal: true };
    case "node.result":
      return { observedN8nStatus: null, hint: "result_ready", terminal: false };
    case "cost.usage":
      return { observedN8nStatus: null, hint: null, terminal: false };
    case "outbound.request":
      return { observedN8nStatus: null, hint: null, terminal: false };
    default:
      return { observedN8nStatus: null, hint: null, terminal: false };
  }
}

/** n8n 公开 API execution status → 本层 N8nExecutionStatus（T4 实测 success/error 形态） */
export function mapN8nApiExecutionStatus(raw: unknown): N8nExecutionStatus {
  const value = String(raw || "").trim().toLowerCase();
  switch (value) {
    case "new":
      return "new";
    case "running":
      return "running";
    case "waiting":
      return "waiting";
    case "success":
    case "succeeded":
      return "succeeded";
    case "error":
    case "failed":
      return "failed";
    case "canceled":
    case "cancelled":
      return "canceled";
    case "crashed":
      return "crashed";
    default:
      return "unknown";
  }
}

// ---------------------------------------------------------------------------
// §4 关联存储（36 号已建表；本层自持接口，不改 store.ts / mysql-store.ts 主接口）
// ---------------------------------------------------------------------------

export interface N8nLinkRow extends N8nEngineLinkRecord {
  teamId: string;
  /** 表列名为 mission_run_id；类型层沿用 missionId 语义 */
  missionRunId: string | null;
  /** 观测镜像冻结标记（冲突时冻结，29 号 §5.2 规则 2） */
  mirrorFrozen: boolean;
  mirrorFrozenReason: string;
}

export interface N8nLinkCreateInput {
  teamId: string;
  workflowRunId: string;
  n8nWorkflowId?: string;
  workflowCode: string;
  missionRunId?: string | null;
  agentTaskId?: string | null;
  triggerActorId: string;
  dispatchStatus: N8nLinkDispatchStatus;
}

export interface N8nReconciliationInput {
  teamId: string;
  workflowRunId: string;
  missionRunId?: string | null;
  kind: string;
  n8nObservedValue: string;
  goodjobObservedValue: string;
  detectedAt: string;
  note?: string;
}

export interface N8nEventLogInput {
  teamId: string;
  kind: string;
  /** 幂等键（sha256(workflowRunId|eventId)），表列 UNIQUE */
  idempotencyKey: string;
  replayed: boolean;
  workflowRunId: string;
  missionRunId?: string | null;
  agentTaskId?: string | null;
  refId?: string;
  summary?: string;
  at: string;
}

export interface N8nLinkStore {
  mode: "memory" | "mysql";
  createLink(input: N8nLinkCreateInput): Promise<N8nLinkRow>;
  findByWorkflowRunId(workflowRunId: string): Promise<N8nLinkRow | null>;
  findByExecutionId(n8nExecutionId: string): Promise<N8nLinkRow | null>;
  listByMission(teamId: string, missionRunId: string): Promise<N8nLinkRow[]>;
  listByAgentTask(teamId: string, agentTaskId: string): Promise<N8nLinkRow[]>;
  /** 写入观测镜像与 link 摘要；mirrorFrozen=true 时拒绝覆盖镜像状态 */
  applyObservation(patch: {
    workflowRunId: string;
    n8nExecutionId?: string | null;
    observedN8nStatus?: N8nExecutionStatus | null;
    observedAt: string;
    lastEventType: N8nCallbackEventType;
    lastEventAt: string;
    dispatchStatus?: N8nLinkDispatchStatus;
    costUsageRef?: string | null;
  }): Promise<void>;
  freezeMirror(workflowRunId: string, reason: string): Promise<void>;
  appendReconciliation(input: N8nReconciliationInput): Promise<void>;
  /** 幂等登记：返回 false 表示该幂等键已存在（重放） */
  registerEvent(input: N8nEventLogInput): Promise<boolean>;
  hasEvent(idempotencyKey: string): Promise<boolean>;
  /** 处理失败时撤销幂等占位，允许 n8n 重试重新投递 */
  unregisterEvent(idempotencyKey: string): Promise<void>;
}

const isoNow = () => new Date().toISOString();

export function createMemoryN8nLinkStore(): N8nLinkStore {
  const links = new Map<string, N8nLinkRow>();
  const events = new Map<string, N8nEventLogInput>();
  const reconciliations: N8nReconciliationInput[] = [];

  const clone = (row: N8nLinkRow): N8nLinkRow => ({ ...row });

  return {
    mode: "memory",
    async createLink(input) {
      if (links.has(input.workflowRunId)) {
        throw Object.assign(new Error("workflowRunId 已登记"), { code: "N8N_IDEMPOTENCY_CONFLICT" });
      }
      const now = isoNow();
      const row: N8nLinkRow = {
        id: randomUUID(),
        teamId: input.teamId,
        workflowRunId: input.workflowRunId,
        n8nExecutionId: null,
        n8nWorkflowId: input.n8nWorkflowId ?? "",
        workflowCode: input.workflowCode,
        missionRunId: input.missionRunId ?? null,
        missionId: input.missionRunId ?? null,
        agentTaskId: input.agentTaskId ?? null,
        triggerActorId: input.triggerActorId,
        observedN8nStatus: null,
        observedAt: null,
        lastEventType: null,
        lastEventAt: null,
        dispatchStatus: input.dispatchStatus,
        costUsageRef: null,
        mirrorFrozen: false,
        mirrorFrozenReason: "",
        createdAt: now,
        updatedAt: now
      };
      links.set(input.workflowRunId, row);
      return clone(row);
    },
    async findByWorkflowRunId(workflowRunId) {
      const row = links.get(workflowRunId);
      return row ? clone(row) : null;
    },
    async findByExecutionId(n8nExecutionId) {
      for (const row of links.values()) {
        if (row.n8nExecutionId && row.n8nExecutionId === n8nExecutionId) return clone(row);
      }
      return null;
    },
    async listByMission(teamId, missionRunId) {
      return [...links.values()].filter((row) => row.teamId === teamId && row.missionRunId === missionRunId).map(clone);
    },
    async listByAgentTask(teamId, agentTaskId) {
      return [...links.values()].filter((row) => row.teamId === teamId && row.agentTaskId === agentTaskId).map(clone);
    },
    async applyObservation(patch) {
      const row = links.get(patch.workflowRunId);
      if (!row) return;
      if (patch.n8nExecutionId !== undefined) row.n8nExecutionId = patch.n8nExecutionId;
      if (!row.mirrorFrozen && patch.observedN8nStatus !== undefined) {
        row.observedN8nStatus = patch.observedN8nStatus;
        row.observedAt = patch.observedAt;
      }
      row.lastEventType = patch.lastEventType;
      row.lastEventAt = patch.lastEventAt;
      if (patch.dispatchStatus) row.dispatchStatus = patch.dispatchStatus;
      if (patch.costUsageRef !== undefined) row.costUsageRef = patch.costUsageRef;
      row.updatedAt = isoNow();
    },
    async freezeMirror(workflowRunId, reason) {
      const row = links.get(workflowRunId);
      if (!row) return;
      row.mirrorFrozen = true;
      row.mirrorFrozenReason = reason.slice(0, 300);
      row.updatedAt = isoNow();
    },
    async appendReconciliation(input) {
      reconciliations.push({ ...input });
    },
    async registerEvent(input) {
      if (events.has(input.idempotencyKey)) return false;
      events.set(input.idempotencyKey, { ...input });
      return true;
    },
    async hasEvent(idempotencyKey) {
      return events.has(idempotencyKey);
    },
    async unregisterEvent(idempotencyKey) {
      events.delete(idempotencyKey);
    }
  };
}

/** 回调幂等键：sha256(workflowRunId|eventId)，定长 64，适配 event_id VARCHAR(160) 唯一列 */
export function buildCallbackIdempotencyKey(workflowRunId: string, eventId: string): string {
  return sha256Hex(`${workflowRunId}|${eventId}`);
}

// ---------------------------------------------------------------------------
// MySQL 实现（36 号已建表；不改 mysql-store.ts 主接口，独立小连接池）
// ---------------------------------------------------------------------------

interface EngineLinkDbRow {
  id: string;
  team_id: string;
  workflow_run_id: string;
  n8n_execution_id: string | null;
  n8n_workflow_id: string;
  workflow_code: string;
  mission_run_id: string | null;
  agent_task_id: string | null;
  trigger_actor_id: string;
  observed_n8n_status: string | null;
  observed_at: Date | string | null;
  last_event_type: string | null;
  last_event_at: Date | string | null;
  dispatch_status: string | null;
  cost_usage_ref: string | null;
  created_at: Date | string;
  updated_at: Date | string;
  mirror_frozen?: number | boolean | null;
  mirror_frozen_reason?: string | null;
}

const toIso = (value: Date | string | null | undefined): string | null => {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(String(value).replace(" ", "T") + (String(value).includes("Z") ? "" : "Z"));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
};

const toDate = (iso: string): Date => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? new Date() : date;
};

function mapDbRow(row: EngineLinkDbRow): N8nLinkRow {
  return {
    id: row.id,
    teamId: row.team_id,
    workflowRunId: row.workflow_run_id,
    n8nExecutionId: row.n8n_execution_id ?? null,
    n8nWorkflowId: row.n8n_workflow_id ?? "",
    workflowCode: row.workflow_code ?? "",
    missionRunId: row.mission_run_id ?? null,
    missionId: row.mission_run_id ?? null,
    agentTaskId: row.agent_task_id ?? null,
    triggerActorId: row.trigger_actor_id ?? "",
    observedN8nStatus: (row.observed_n8n_status as N8nExecutionStatus | null) ?? null,
    observedAt: toIso(row.observed_at),
    lastEventType: (row.last_event_type as N8nCallbackEventType | null) || null,
    lastEventAt: toIso(row.last_event_at),
    dispatchStatus: (row.dispatch_status as N8nLinkDispatchStatus) || "registered",
    costUsageRef: row.cost_usage_ref ?? null,
    mirrorFrozen: Boolean(row.mirror_frozen),
    mirrorFrozenReason: row.mirror_frozen_reason ?? "",
    createdAt: toIso(row.created_at) ?? isoNow(),
    updatedAt: toIso(row.updated_at) ?? isoNow()
  };
}

const LINK_SELECT = `SELECT l.id, l.team_id, l.workflow_run_id, l.n8n_execution_id, l.n8n_workflow_id,
  l.workflow_code, l.mission_run_id, l.agent_task_id, l.trigger_actor_id, l.observed_n8n_status,
  l.observed_at, l.last_event_type, l.last_event_at, l.dispatch_status, l.cost_usage_ref,
  l.created_at, l.updated_at, m.frozen AS mirror_frozen, m.frozen_reason AS mirror_frozen_reason
  FROM opc_n8n_engine_link l
  LEFT JOIN opc_n8n_observed_mirror m ON m.workflow_run_id = l.workflow_run_id`;

export async function createMysqlN8nLinkStore(pool: import("mysql2/promise").Pool): Promise<N8nLinkStore> {
  const findOne = async (where: string, params: unknown[]): Promise<N8nLinkRow | null> => {
    const [rows] = await pool.query(`${LINK_SELECT} WHERE ${where} LIMIT 1`, params);
    const list = rows as EngineLinkDbRow[];
    return list.length ? mapDbRow(list[0]) : null;
  };

  return {
    mode: "mysql",
    async createLink(input) {
      const id = randomUUID();
      const now = new Date();
      await pool.query(
        `INSERT INTO opc_n8n_engine_link
          (id, team_id, workflow_run_id, n8n_workflow_id, workflow_code, mission_run_id, agent_task_id,
           trigger_actor_id, dispatch_status, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          input.teamId,
          input.workflowRunId,
          input.n8nWorkflowId ?? "",
          input.workflowCode,
          input.missionRunId ?? null,
          input.agentTaskId ?? null,
          input.triggerActorId,
          input.dispatchStatus,
          now,
          now
        ]
      );
      await pool.query(
        `INSERT INTO opc_n8n_observed_mirror
          (id, team_id, workflow_run_id, n8n_workflow_id, workflow_code, mission_run_id, agent_task_id,
           created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE updated_at = VALUES(updated_at)`,
        [
          randomUUID(),
          input.teamId,
          input.workflowRunId,
          input.n8nWorkflowId ?? "",
          input.workflowCode,
          input.missionRunId ?? null,
          input.agentTaskId ?? null,
          now,
          now
        ]
      );
      const created = await findOne("l.workflow_run_id = ?", [input.workflowRunId]);
      if (!created) throw new Error("关联记录创建后读取失败");
      return created;
    },
    findByWorkflowRunId: (workflowRunId) => findOne("l.workflow_run_id = ?", [workflowRunId]),
    findByExecutionId: (n8nExecutionId) => findOne("l.n8n_execution_id = ?", [n8nExecutionId]),
    async listByMission(teamId, missionRunId) {
      const [rows] = await pool.query(`${LINK_SELECT} WHERE l.team_id = ? AND l.mission_run_id = ?`, [teamId, missionRunId]);
      return (rows as EngineLinkDbRow[]).map(mapDbRow);
    },
    async listByAgentTask(teamId, agentTaskId) {
      const [rows] = await pool.query(`${LINK_SELECT} WHERE l.team_id = ? AND l.agent_task_id = ?`, [teamId, agentTaskId]);
      return (rows as EngineLinkDbRow[]).map(mapDbRow);
    },
    async applyObservation(patch) {
      const observedAt = toDate(patch.observedAt);
      const lastEventAt = toDate(patch.lastEventAt);
      const sets: string[] = ["last_event_type = ?", "last_event_at = ?", "updated_at = ?"];
      const params: unknown[] = [patch.lastEventType, lastEventAt, new Date()];
      if (patch.n8nExecutionId !== undefined) {
        sets.push("n8n_execution_id = ?");
        params.push(patch.n8nExecutionId);
      }
      if (patch.dispatchStatus) {
        sets.push("dispatch_status = ?");
        params.push(patch.dispatchStatus);
      }
      if (patch.costUsageRef !== undefined) {
        sets.push("cost_usage_ref = ?");
        params.push(patch.costUsageRef);
      }
      params.push(patch.workflowRunId);
      await pool.query(`UPDATE opc_n8n_engine_link SET ${sets.join(", ")} WHERE workflow_run_id = ?`, params);

      // 镜像：frozen=1 时不覆盖观测状态（29 号 §5.2 规则 2）
      const mirrorSets: string[] = ["last_event_type = ?", "last_event_at = ?", "updated_at = ?"];
      const mirrorParams: unknown[] = [patch.lastEventType, lastEventAt, new Date()];
      if (patch.n8nExecutionId !== undefined) {
        mirrorSets.push("n8n_execution_id = ?");
        mirrorParams.push(patch.n8nExecutionId);
      }
      if (patch.costUsageRef !== undefined) {
        mirrorSets.push("cost_usage_ref = ?");
        mirrorParams.push(patch.costUsageRef);
      }
      if (patch.observedN8nStatus !== undefined) {
        mirrorSets.push("observed_n8n_status = IF(frozen = 1, observed_n8n_status, ?)");
        mirrorParams.push(patch.observedN8nStatus);
        mirrorSets.push("observed_at = IF(frozen = 1, observed_at, ?)");
        mirrorParams.push(observedAt);
      }
      mirrorParams.push(patch.workflowRunId);
      await pool.query(`UPDATE opc_n8n_observed_mirror SET ${mirrorSets.join(", ")} WHERE workflow_run_id = ?`, mirrorParams);

      // link 表的观测镜像列与 mirror 保持一致（冻结时同样不覆盖）
      if (patch.observedN8nStatus !== undefined) {
        await pool.query(
          `UPDATE opc_n8n_engine_link l
             JOIN opc_n8n_observed_mirror m ON m.workflow_run_id = l.workflow_run_id
           SET l.observed_n8n_status = m.observed_n8n_status, l.observed_at = m.observed_at
           WHERE l.workflow_run_id = ?`,
          [patch.workflowRunId]
        );
      }
    },
    async freezeMirror(workflowRunId, reason) {
      await pool.query(
        `UPDATE opc_n8n_observed_mirror SET frozen = 1, frozen_reason = ?, updated_at = ? WHERE workflow_run_id = ?`,
        [reason.slice(0, 300), new Date(), workflowRunId]
      );
    },
    async appendReconciliation(input) {
      await pool.query(
        `INSERT INTO opc_monitor_reconciliation
          (id, team_id, workflow_run_id, mission_run_id, kind, n8n_observed_value,
           goodjob_observed_value, detected_at, resolution, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_reconciliation', ?)`,
        [
          randomUUID(),
          input.teamId,
          input.workflowRunId,
          input.missionRunId ?? "",
          input.kind.slice(0, 40),
          input.n8nObservedValue.slice(0, 40),
          input.goodjobObservedValue.slice(0, 40),
          toDate(input.detectedAt),
          (input.note ?? "").slice(0, 500)
        ]
      );
    },
    async registerEvent(input) {
      const [result] = await pool.query(
        `INSERT IGNORE INTO opc_monitor_event_log
          (id, at, team_id, kind, event_id, replayed, workflow_run_id, mission_run_id,
           agent_task_id, ref_id, summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          randomUUID(),
          toDate(input.at),
          input.teamId,
          input.kind.slice(0, 24),
          input.idempotencyKey,
          input.replayed ? 1 : 0,
          input.workflowRunId,
          input.missionRunId ?? "",
          input.agentTaskId ?? "",
          (input.refId ?? "").slice(0, 64),
          (input.summary ?? "").slice(0, 600)
        ]
      );
      return Number((result as { affectedRows?: number }).affectedRows ?? 0) > 0;
    },
    async hasEvent(idempotencyKey) {
      const [rows] = await pool.query(`SELECT 1 AS ok FROM opc_monitor_event_log WHERE event_id = ? LIMIT 1`, [idempotencyKey]);
      return (rows as unknown[]).length > 0;
    },
    async unregisterEvent(idempotencyKey) {
      await pool.query(`DELETE FROM opc_monitor_event_log WHERE event_id = ? AND kind = 'n8n_callback'`, [idempotencyKey]);
    }
  };
}

/** 存储解析：CRM_STORE=mysql 时用独立小连接池（UTC 会话，避免与已知时区错位） */
export async function resolveN8nLinkStore(env: NodeJS.ProcessEnv = process.env): Promise<N8nLinkStore> {
  if (env.CRM_STORE !== "mysql") return createMemoryN8nLinkStore();
  const databaseUrl = String(env.DATABASE_URL || "").trim();
  if (!databaseUrl) return createMemoryN8nLinkStore();
  const mysql = (await import("mysql2/promise")).default;
  const pool = mysql.createPool({ uri: databaseUrl, connectionLimit: 2, timezone: "Z" });
  pool.on("connection", (connection) => {
    void connection.query("SET time_zone = '+00:00'");
  });
  return createMysqlN8nLinkStore(pool);
}

// ---------------------------------------------------------------------------
// §2/§6 回调处理管线（顺序即强制顺序，前一步失败即终止）
// ---------------------------------------------------------------------------

export interface N8nCallbackAuditEvent {
  at: string;
  httpStatus: number;
  outcome: "accepted" | "replayed" | "unauthorized" | "invalid" | "orphan" | "unavailable" | "conflict_frozen" | "error";
  workflowRunId?: string;
  eventId?: string;
  eventType?: string;
  teamId?: string;
  sourceIp?: string;
  nonce?: string;
  payloadHashHex?: string;
  reason?: string;
}

export interface N8nCallbackDeps {
  config: N8nAdapterConfig;
  store: N8nLinkStore;
  nonceGuard: NonceReplayGuard;
  now?: () => number;
  audit?: (event: N8nCallbackAuditEvent) => void;
}

export interface N8nCallbackRequest {
  rawBody: Buffer;
  signatureHeader: string;
  nonce: string;
  sourceIp?: string;
}

const unauthorizedOutcome = (): N8nCallbackOutcome => ({ status: 401, errorCode: "N8N_AUTH_ERROR" });

export async function processN8nCallback(request: N8nCallbackRequest, deps: N8nCallbackDeps): Promise<N8nCallbackOutcome> {
  const now = deps.now?.() ?? Date.now();
  const at = new Date(now).toISOString();
  const emit = (event: Omit<N8nCallbackAuditEvent, "at">) => deps.audit?.({ at, ...event });

  // ⓪ 配置闸门：未配置签名密钥时不可用（503 便于运维排障，且不处理 body）
  if (!isCallbackConfigured(deps.config)) {
    emit({ httpStatus: 503, outcome: "unavailable", reason: "signing_key_not_configured", sourceIp: request.sourceIp });
    return { status: 503, errorCode: "N8N_UNKNOWN" };
  }

  // ① 签名校验（失败一律 401，不区分原因，不解析 body，无业务副作用）
  let payloadHashHex = "";
  try {
    const secret = deriveN8nCallbackSecret(deps.config.signingMasterKey, deps.config.deploymentId);
    const verified = verifyHmacWebhookSignature({
      rawBody: request.rawBody,
      signatureHeader: request.signatureHeader,
      nonce: request.nonce,
      secret,
      nowMs: now,
      toleranceSeconds: deps.config.toleranceSeconds
    });
    payloadHashHex = verified.payloadHash;
  } catch (error) {
    emit({
      httpStatus: 401,
      outcome: "unauthorized",
      reason: error instanceof Error ? error.message : "signature_invalid",
      sourceIp: request.sourceIp,
      nonce: request.nonce
    });
    return unauthorizedOutcome();
  }

  // ①-b nonce 重放（验签通过后才查，避免被伪造请求污染缓存）
  if (!deps.nonceGuard.checkAndRemember(request.nonce, now)) {
    emit({ httpStatus: 401, outcome: "unauthorized", reason: "nonce_replay", sourceIp: request.sourceIp, nonce: request.nonce });
    return unauthorizedOutcome();
  }

  // ② schema 校验
  let rawParsed: unknown;
  try {
    rawParsed = JSON.parse(request.rawBody.toString("utf8"));
  } catch {
    emit({ httpStatus: 422, outcome: "invalid", reason: "json_parse_failed", payloadHashHex, sourceIp: request.sourceIp });
    return { status: 422, errorCode: "N8N_VALIDATION_ERROR" };
  }
  const parsed = n8nCallbackEnvelopeSchema.safeParse(rawParsed);
  if (!parsed.success) {
    emit({ httpStatus: 422, outcome: "invalid", reason: "schema_invalid", payloadHashHex, sourceIp: request.sourceIp });
    return { status: 422, errorCode: "N8N_VALIDATION_ERROR" };
  }
  const envelope = parsed.data;
  const approvalClaimIgnored = hasEnvelopeApprovalClaim(rawParsed);

  // ③ 幂等判重（先于关联解析，29 号 §2 管线顺序）
  const idempotencyKey = buildCallbackIdempotencyKey(envelope.workflowRunId, envelope.eventId);
  if (await deps.store.hasEvent(idempotencyKey)) {
    emit({
      httpStatus: 200,
      outcome: "replayed",
      workflowRunId: envelope.workflowRunId,
      eventId: envelope.eventId,
      eventType: envelope.eventType,
      payloadHashHex
    });
    return { status: 200, replayed: true };
  }

  // ④ 关联解析（孤儿回调 410，不自动建关联）
  const link = await deps.store.findByWorkflowRunId(envelope.workflowRunId);
  if (!link) {
    emit({
      httpStatus: 410,
      outcome: "orphan",
      workflowRunId: envelope.workflowRunId,
      eventId: envelope.eventId,
      eventType: envelope.eventType,
      payloadHashHex,
      reason: "workflow_run_id_not_registered"
    });
    return { status: 410, errorCode: "N8N_NOT_FOUND" };
  }

  // ⑤ 风险分级
  const risk = assessCallbackRisk(envelope.eventType, approvalClaimIgnored);

  // ⑥-b 过渡期：outbound.request 一律 503（24 号 §6.1 约束 4；不登记幂等，允许 n8n 重试）
  if (risk.tier === "high_risk") {
    emit({
      httpStatus: 503,
      outcome: "unavailable",
      teamId: link.teamId,
      workflowRunId: envelope.workflowRunId,
      eventId: envelope.eventId,
      eventType: envelope.eventType,
      payloadHashHex,
      reason: "outbound_gateway_not_available"
    });
    return { status: 503, errorCode: "N8N_OUTBOUND_NOT_AVAILABLE" };
  }

  // 幂等占位（原子）；竞争失败按重放处理
  const registered = await deps.store.registerEvent({
    teamId: link.teamId,
    kind: "n8n_callback",
    idempotencyKey,
    replayed: false,
    workflowRunId: envelope.workflowRunId,
    missionRunId: link.missionRunId,
    agentTaskId: link.agentTaskId,
    refId: envelope.n8nExecutionId ?? "",
    summary: `${envelope.eventType} attempt=${envelope.attempt} eventId=${envelope.eventId}`.slice(0, 600),
    at
  });
  if (!registered) {
    emit({ httpStatus: 200, outcome: "replayed", teamId: link.teamId, workflowRunId: envelope.workflowRunId, eventId: envelope.eventId });
    return { status: 200, replayed: true };
  }

  try {
    // ⑦ 冲突检测（29 号 §5.2 规则 2：语义矛盾时冻结镜像，保留双方原始值）
    const mapping = mapEventToObservedStatus(envelope.eventType);
    const executionIdMismatch = Boolean(
      envelope.n8nExecutionId && link.n8nExecutionId && envelope.n8nExecutionId !== link.n8nExecutionId
    );
    const terminalConflict = Boolean(
      mapping.terminal &&
        isTerminalObservedStatus(link.observedN8nStatus) &&
        link.observedN8nStatus !== mapping.observedN8nStatus
    );

    if (executionIdMismatch || terminalConflict) {
      const reason = executionIdMismatch
        ? `execution_id_mismatch: existing=${link.n8nExecutionId} incoming=${envelope.n8nExecutionId}`
        : `terminal_status_conflict: existing=${link.observedN8nStatus} incoming=${mapping.observedN8nStatus}`;
      await deps.store.freezeMirror(envelope.workflowRunId, reason);
      await deps.store.appendReconciliation({
        teamId: link.teamId,
        workflowRunId: envelope.workflowRunId,
        missionRunId: link.missionRunId,
        kind: executionIdMismatch ? "execution_id_mismatch" : "terminal_status_conflict",
        n8nObservedValue: executionIdMismatch ? envelope.n8nExecutionId ?? "" : mapping.observedN8nStatus ?? "",
        goodjobObservedValue: executionIdMismatch ? link.n8nExecutionId ?? "" : link.observedN8nStatus ?? "",
        detectedAt: at,
        note: reason
      });
      await deps.store.applyObservation({
        workflowRunId: envelope.workflowRunId,
        observedAt: at,
        lastEventType: envelope.eventType,
        lastEventAt: envelope.occurredAt
      });
      emit({
        httpStatus: 200,
        outcome: "conflict_frozen",
        teamId: link.teamId,
        workflowRunId: envelope.workflowRunId,
        eventId: envelope.eventId,
        eventType: envelope.eventType,
        payloadHashHex,
        reason
      });
      return { status: 200, replayed: false };
    }

    // ⑧ 只写观测镜像与 link 摘要；绝不改写 Mission/Step 权威状态
    const dispatchStatus: N8nLinkDispatchStatus | undefined = mapping.terminal
      ? "terminal"
      : envelope.n8nExecutionId
        ? "dispatched"
        : undefined;
    await deps.store.applyObservation({
      workflowRunId: envelope.workflowRunId,
      n8nExecutionId: envelope.n8nExecutionId ?? undefined,
      observedN8nStatus: mapping.observedN8nStatus ?? undefined,
      observedAt: at,
      lastEventType: envelope.eventType,
      lastEventAt: envelope.occurredAt,
      dispatchStatus
    });

    emit({
      httpStatus: 200,
      outcome: "accepted",
      teamId: link.teamId,
      workflowRunId: envelope.workflowRunId,
      eventId: envelope.eventId,
      eventType: envelope.eventType,
      payloadHashHex
    });
    return { status: 200, replayed: false };
  } catch (error) {
    // 处理失败：撤销幂等占位，允许 n8n 重试重新投递
    await deps.store.unregisterEvent(idempotencyKey).catch(() => undefined);
    emit({
      httpStatus: 503,
      outcome: "error",
      teamId: link.teamId,
      workflowRunId: envelope.workflowRunId,
      eventId: envelope.eventId,
      eventType: envelope.eventType,
      reason: error instanceof Error ? error.message : "processing_failed"
    });
    return { status: 503, errorCode: "N8N_UNKNOWN" };
  }
}

/** 供调用方/Supervisor 感知的镜像事件（仅提示，非状态写入） */
export interface N8nObservedNotice {
  workflowRunId: string;
  missionRunId: string | null;
  agentTaskId: string | null;
  eventType: N8nCallbackEventType;
  observedN8nStatus: N8nExecutionStatus | null;
  hint: N8nObservedHint;
  occurredAt: string;
}

export function buildObservedNotice(envelope: N8nCallbackEnvelopeParsed, link: N8nLinkRow): N8nObservedNotice {
  const mapping = mapEventToObservedStatus(envelope.eventType);
  return {
    workflowRunId: envelope.workflowRunId,
    missionRunId: link.missionRunId,
    agentTaskId: link.agentTaskId,
    eventType: envelope.eventType,
    observedN8nStatus: mapping.observedN8nStatus,
    hint: mapping.hint,
    occurredAt: envelope.occurredAt
  };
}

