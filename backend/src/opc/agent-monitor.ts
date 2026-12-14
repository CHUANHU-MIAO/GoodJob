/**
 * Agent Monitor（金方砖 AI OPC · M-3 / T15 统一观测层）
 *
 * 依据：24 号边界决策记录 R7/R8（批准项 A-8/A-9 附条件批准）+ §6.1 约束 2（状态权威
 * 来源表：n8n 工作流实例/节点状态权威归 n8n，Agent 任务/Mission 状态/执行结果权威归
 * GoodJob，任何一侧不得覆盖另一侧原始状态）+ §7.1 T15 行铁律（统一观察两侧运行状态，
 * 不新增独立轮询机制——不新增第 13 套轮询循环）+ 29 号 T13 关联 ID/状态权威落地规则
 * （observed_* 镜像字段约定、冲突冻结交对账规则）+ 30 号 T14 G-2 缺口（内核无 Mission
 * 终态回调，本模块实现回调接收端）+ 32 号 T16 usage 采集落点（agentUsageLedgerFeed）。
 *
 * 范围（本模块只做四件事）：
 * 1. 事件驱动聚合：提供显式 ingest/接收入口，消费既有事件流（Supervisor 分派审计、
 *    Mission 终态回调、n8n 观测回调、n8n cost.usage 回传），统一追加事件日志；
 *    本模块不发起任何网络请求、不注册任何 timer/轮询循环（0 个 setInterval/setTimeout）。
 * 2. 状态镜像（约束 2 / 29 号 §5）：按 workflowRunId 维护 n8n 侧 observed_* 镜像字段
 *    （只镜像不裁决）；GoodJob 侧原始状态只读引用（Supervisor 分派记录/内核 Mission 状态
 *    经注入读取器只读透传，不复制不覆盖）；语义冲突时冻结镜像、保留双方原始值、生成
 *    对账条目（交后续 Cost Ledger / 对账消费），自动 last-writer-wins 被禁止。
 * 3. G-2 回调接收端（30 号 §6）：Mission 终态回调入口 receiveOpcMonitorMissionTerminal，
 *    失败终态经既有 reportOpcSupervisorMissionFailure 显式上报 Supervisor（不改其已交付
 *    代码）；成功/取消终态仅记录。本任务只做接收端与记录，不在内核挂钩子。
 * 4. 统一视图与健康摘要：三键（mission_id / agent_task_id / workflow_run_id）跨引擎
 *    聚合查询 + Agent/Mission/工作流运行健康汇总（失败率、转人工量、在途数），为
 *    前端/运维预留。
 *
 * 明确不做：
 * - 不挂载 server.ts 路由（挂载随后续集成统一进行）；
 * - 不建表/DDL（镜像/对账/事件/终态表由 mysql-store.ts ensureSchema 统一创建，
 *   本模块 MySQL 实现复用调用方连接池，不执行任何 SQL/DDL）；
 * - 不触碰 ai-agent.ts / server.ts / 已交付 opc 文件（agent-registry / agent-supervisor /
 *   n8n-adapter-types / outbound-mail-gateway / agent-model-governance 只读复用）；
 * - 不重构既有监控散落点（清单见 docs/goodjob-assessment/33-t15-monitor.md §6）；
 * - 对 agentUsageLedgerFeed 只做查询时只读引用（拉取发生在查询调用内，非轮询）。
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { hasIamPermission } from "../auth.js";
import { agentUsageLedgerFeed } from "../agent-model-governance.js";
import type { CrmStore } from "../store.js";
import type { AgentActor } from "../ai-agent.js";
import type { SessionUser } from "../types.js";
import type {
  N8nCallbackEventType,
  N8nExecutionStatus
} from "./n8n-adapter-types.js";
import {
  reportOpcSupervisorMissionFailure,
  type OpcSupervisorAuditEvent,
  type OpcSupervisorDispatchRecord,
  type OpcSupervisorEscalationRecord,
  type OpcSupervisorStore
} from "./agent-supervisor.js";
import type { OpcAgentRegistryStore } from "./agent-registry.js";

// ---------------------------------------------------------------------------
// 类型
// ---------------------------------------------------------------------------

/** 统一事件日志类别：全部事件均为显式推送/接收，无任何定时产生。 */
export type OpcMonitorEventKind =
  | "supervisor_audit"
  | "mission_terminal"
  | "n8n_observation"
  | "n8n_cost_usage";

/** Mission 终态类别（G-2 接收端；timeout_unknown 仅记观测异常，不推断终态——29 号 §5.1 stale 规则）。 */
export type OpcMissionTerminalOutcome = "succeeded" | "failed" | "cancelled" | "timeout_unknown";

/** 终态回调来源（内核挂点 / n8n 回调映射 / 人工 / 后台 Runner 接线，供审计区分）。 */
export type OpcMissionTerminalSource = "kernel_hook" | "n8n_callback" | "manual" | "background_runner";

/** 统一事件日志条目（追加式；幂等键 eventId 可空——Q4 幂等键格式待定，29 号 §2.3）。 */
export interface OpcMonitorEvent {
  id: string;
  at: string;
  teamId: string;
  kind: OpcMonitorEventKind;
  /** 幂等键（来源方 eventId；重复投递不产生第二条业务记录，只在此标注 replayed） */
  eventId: string;
  replayed: boolean;
  workflowRunId: string;
  missionRunId: string;
  agentTaskId: string;
  /** 关联记录 id（审计事件/终态事件/镜像/对账条目） */
  refId: string;
  summary: string;
}

/** Mission 终态事件（G-2 接收端落点；GoodJob Mission 权威状态仍在内核，本表只做回调记录）。 */
export interface OpcMissionTerminalEvent {
  id: string;
  occurredAt: string;
  teamId: string;
  missionRunId: string;
  agentTaskId: string;
  workflowRunId: string;
  outcome: OpcMissionTerminalOutcome;
  reason: string;
  source: OpcMissionTerminalSource;
  /** 命中的 Supervisor 分派记录（只读关联，不覆盖其状态） */
  supervisorDispatchId: string;
  /** 失败终态上报 Supervisor 的处置结果（retry_scheduled / escalated / 未上报为空） */
  supervisorAction: "" | "retry_scheduled" | "escalated";
  supervisorEscalationId: string;
}

/**
 * n8n 侧观测镜像记录（约束 2：只镜像不裁决；29 号 §5.2 规则 1——展示时必须与
 * GoodJob 权威状态区分，本记录全部字段不得被任何读取方当作业务终态使用）。
 */
export interface OpcN8nMirrorRecord {
  id: string;
  teamId: string;
  workflowRunId: string;
  /** 延迟回填（29 号 §4.3）：webhook 形态下首回调可能缺省 */
  n8nExecutionId: string;
  workflowCode: string;
  /** 双向查询键（29 号 §4.2 opc_n8n_engine_link.mission_id / agent_task_id 镜像对位） */
  missionId: string;
  agentTaskId: string;
  /** n8n 状态观测镜像（waiting→running、unknown→stale 按 29 号 §5.1 映射） */
  observedN8nStatus: N8nExecutionStatus | "stale" | null;
  observedAt: string | null;
  /** 冲突冻结标记：true 时镜像字段停止更新（事件日志照常追加），交对账裁决 */
  frozen: boolean;
  frozenReason: string;
  lastEventType: N8nCallbackEventType | null;
  lastEventAt: string | null;
  /** 指向成本事件（T16 / 约束 3；n8n cost.usage 回传登记位） */
  costUsageRef: string;
  createdAt: string;
  updatedAt: string;
}

/** 对账条目（29 号 §5.2 规则 2：冲突冻结镜像、保留双方原始值，交 Cost Ledger/对账消费）。 */
export interface OpcMonitorReconciliationEntry {
  id: string;
  teamId: string;
  workflowRunId: string;
  missionRunId: string;
  /** 冲突类别：n8n 侧互斥终态 vs GoodJob 侧终态矛盾 */
  kind: "n8n_vs_n8n_terminal" | "n8n_vs_goodjob_terminal";
  /** n8n 侧原始观测值（保留，不覆盖） */
  n8nObservedValue: string;
  /** GoodJob 侧原始值（保留，不覆盖；n8n_vs_n8n 时为空串） */
  goodJobObservedValue: string;
  detectedAt: string;
  resolution: "pending_reconciliation" | "resolved";
  resolvedBy: string;
  resolvedAt: string;
  note: string;
}

/** 三键查询键（29 号 §4.3 双向查询路径对齐）。 */
export type OpcMonitorLookupKey =
  | { kind: "byMissionId"; missionId: string }
  | { kind: "byAgentTaskId"; agentTaskId: string }
  | { kind: "byWorkflowRunId"; workflowRunId: string };

/** Mission 权威状态只读读取器（注入式；由集成层接内核/既有查询实现，本模块不 import ai-agent.ts）。 */
export type OpcMonitorMissionStateReader = (missionRunId: string) => { status: string; updatedAt: string } | null;

// ---------------------------------------------------------------------------
// 存储接口（CrmStore 式双实现；本模块自持接口，不改 store.ts 主接口）
// ---------------------------------------------------------------------------

export interface OpcMonitorStore {
  mode: "memory" | "mysql";
  listEvents(): Promise<OpcMonitorEvent[]>;
  saveEvent(event: OpcMonitorEvent): Promise<void>;
  findEventByEventId(eventId: string): Promise<OpcMonitorEvent | undefined>;
  listTerminalEvents(): Promise<OpcMissionTerminalEvent[]>;
  saveTerminalEvent(event: OpcMissionTerminalEvent): Promise<void>;
  findTerminalByMissionRunId(missionRunId: string): Promise<OpcMissionTerminalEvent | undefined>;
  listMirrors(): Promise<OpcN8nMirrorRecord[]>;
  findMirrorByWorkflowRunId(workflowRunId: string): Promise<OpcN8nMirrorRecord | undefined>;
  saveMirror(record: OpcN8nMirrorRecord): Promise<void>;
  listReconciliationEntries(): Promise<OpcMonitorReconciliationEntry[]>;
  saveReconciliationEntry(entry: OpcMonitorReconciliationEntry): Promise<void>;
  findReconciliationEntryById(id: string): Promise<OpcMonitorReconciliationEntry | undefined>;
}

export function createMemoryOpcMonitorStore(): OpcMonitorStore {
  const events: OpcMonitorEvent[] = [];
  const terminalEvents: OpcMissionTerminalEvent[] = [];
  const mirrors: OpcN8nMirrorRecord[] = [];
  const reconciliationEntries: OpcMonitorReconciliationEntry[] = [];
  return {
    mode: "memory",
    async listEvents() {
      return events;
    },
    async saveEvent(event) {
      // 按 id upsert：重放路径会对既有条目标注 replayed 后回写，不能重复追加
      const index = events.findIndex((item) => item.id === event.id);
      if (index >= 0) events[index] = event;
      else events.unshift(event);
    },
    async findEventByEventId(eventId) {
      return events.find((item) => item.eventId === eventId);
    },
    async listTerminalEvents() {
      return terminalEvents;
    },
    async saveTerminalEvent(event) {
      const index = terminalEvents.findIndex((item) => item.id === event.id);
      if (index >= 0) terminalEvents[index] = event;
      else terminalEvents.unshift(event);
    },
    async findTerminalByMissionRunId(missionRunId) {
      return terminalEvents.find((item) => item.missionRunId === missionRunId);
    },
    async listMirrors() {
      return mirrors;
    },
    async findMirrorByWorkflowRunId(workflowRunId) {
      return mirrors.find((item) => item.workflowRunId === workflowRunId);
    },
    async saveMirror(record) {
      const index = mirrors.findIndex((item) => item.workflowRunId === record.workflowRunId);
      if (index >= 0) mirrors[index] = record;
      else mirrors.unshift(record);
    },
    async listReconciliationEntries() {
      return reconciliationEntries;
    },
    async saveReconciliationEntry(entry) {
      const index = reconciliationEntries.findIndex((item) => item.id === entry.id);
      if (index >= 0) reconciliationEntries[index] = entry;
      else reconciliationEntries.unshift(entry);
    },
    async findReconciliationEntryById(id) {
      return reconciliationEntries.find((item) => item.id === id);
    }
  };
}

// ---------------------------------------------------------------------------
// MySQL 实现（36 号已建 opc_n8n_observed_mirror / opc_monitor_reconciliation /
// opc_monitor_event_log / opc_mission_terminal_event 表，DDL 见 mysql-store.ts
// ensureSchema；与 agent-registry.ts / agent-supervisor.ts 的 MySQL 实现同构：
// 复用调用方连接池，不自建连接、不执行 DDL、UTC 会话落库）
// ---------------------------------------------------------------------------

/**
 * DATETIME(3) → ISO 字符串。与 n8n-adapter.ts / agent-registry.ts 的 toIso 同构：
 * 连接池以 UTC 会话写入（SET time_zone='+00:00'），读回按 UTC 解释，避免已知时区错位。
 */
function toIso(value: unknown): string {
  if (!value) return new Date().toISOString();
  if (value instanceof Date) return value.toISOString();
  const text = String(value);
  const date = new Date(text.includes("T") || text.includes("Z") ? text : `${text.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? new Date().toISOString() : date.toISOString();
}

/** ISO 字符串 → Date（写入 DATETIME(3)，由 UTC 会话落库；空串/null → null）。 */
function toMysqlDateOrNull(iso: string): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

function toMysqlDate(iso: string): Date {
  return toMysqlDateOrNull(iso) ?? new Date();
}

type MysqlRow = Record<string, unknown>;

function mapMonitorEventRow(row: MysqlRow): OpcMonitorEvent {
  return {
    id: String(row.id),
    at: toIso(row.at),
    teamId: String(row.team_id),
    kind: String(row.kind) as OpcMonitorEventKind,
    eventId: String(row.event_id ?? ""),
    replayed: Boolean(row.replayed),
    workflowRunId: String(row.workflow_run_id ?? ""),
    missionRunId: String(row.mission_run_id ?? ""),
    agentTaskId: String(row.agent_task_id ?? ""),
    refId: String(row.ref_id ?? ""),
    summary: String(row.summary ?? "")
  };
}

function mapTerminalEventRow(row: MysqlRow): OpcMissionTerminalEvent {
  return {
    id: String(row.id),
    occurredAt: toIso(row.occurred_at),
    teamId: String(row.team_id),
    missionRunId: String(row.mission_run_id),
    agentTaskId: String(row.agent_task_id ?? ""),
    workflowRunId: String(row.workflow_run_id ?? ""),
    outcome: String(row.outcome) as OpcMissionTerminalEvent["outcome"],
    reason: String(row.reason ?? ""),
    source: String(row.source) as OpcMissionTerminalEvent["source"],
    supervisorDispatchId: String(row.supervisor_dispatch_id ?? ""),
    supervisorAction: String(row.supervisor_action ?? "") as OpcMissionTerminalEvent["supervisorAction"],
    supervisorEscalationId: String(row.supervisor_escalation_id ?? "")
  };
}

function mapMirrorRow(row: MysqlRow): OpcN8nMirrorRecord {
  return {
    id: String(row.id),
    teamId: String(row.team_id),
    workflowRunId: String(row.workflow_run_id),
    n8nExecutionId: String(row.n8n_execution_id ?? ""),
    workflowCode: String(row.workflow_code ?? ""),
    missionId: String(row.mission_run_id ?? ""),
    agentTaskId: String(row.agent_task_id ?? ""),
    observedN8nStatus: (row.observed_n8n_status ?? null) as OpcN8nMirrorRecord["observedN8nStatus"],
    observedAt: row.observed_at ? toIso(row.observed_at) : null,
    frozen: Boolean(row.frozen),
    frozenReason: String(row.frozen_reason ?? ""),
    lastEventType: (row.last_event_type || null) as OpcN8nMirrorRecord["lastEventType"],
    lastEventAt: row.last_event_at ? toIso(row.last_event_at) : null,
    costUsageRef: String(row.cost_usage_ref ?? ""),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at)
  };
}

function mapReconciliationRow(row: MysqlRow): OpcMonitorReconciliationEntry {
  return {
    id: String(row.id),
    teamId: String(row.team_id),
    workflowRunId: String(row.workflow_run_id),
    missionRunId: String(row.mission_run_id ?? ""),
    kind: String(row.kind) as OpcMonitorReconciliationEntry["kind"],
    n8nObservedValue: String(row.n8n_observed_value ?? ""),
    goodJobObservedValue: String(row.goodjob_observed_value ?? ""),
    detectedAt: toIso(row.detected_at),
    resolution: String(row.resolution) as OpcMonitorReconciliationEntry["resolution"],
    resolvedBy: String(row.resolved_by ?? ""),
    resolvedAt: row.resolved_at ? toIso(row.resolved_at) : "",
    note: String(row.note ?? "")
  };
}

/**
 * MySQL 实现（36 号已建表，见上）。使用调用方传入的连接池，不自建连接、不执行 DDL。
 * 四表均为标量列（无 JSON 列消费者），全部走 mapXxx 标量映射。
 */
export function createMysqlOpcMonitorStore(
  pool: import("mysql2/promise").Pool
): OpcMonitorStore {
  return {
    mode: "mysql",
    async listEvents() {
      const [rows] = await pool.query("SELECT * FROM opc_monitor_event_log ORDER BY at DESC");
      return (rows as MysqlRow[]).map(mapMonitorEventRow);
    },
    async saveEvent(event) {
      await pool.query(
        `INSERT INTO opc_monitor_event_log
          (id, at, team_id, kind, event_id, replayed, workflow_run_id, mission_run_id, agent_task_id, ref_id, summary)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE replayed = VALUES(replayed)`,
        [
          event.id, toMysqlDate(event.at), event.teamId, event.kind, event.eventId,
          event.replayed ? 1 : 0, event.workflowRunId, event.missionRunId, event.agentTaskId,
          event.refId, event.summary
        ]
      );
    },
    async findEventByEventId(eventId) {
      const [rows] = await pool.query(
        "SELECT * FROM opc_monitor_event_log WHERE event_id = ? ORDER BY at DESC LIMIT 1",
        [eventId]
      );
      const row = (rows as MysqlRow[])[0];
      return row ? mapMonitorEventRow(row) : undefined;
    },
    async listTerminalEvents() {
      const [rows] = await pool.query("SELECT * FROM opc_mission_terminal_event ORDER BY occurred_at DESC");
      return (rows as MysqlRow[]).map(mapTerminalEventRow);
    },
    async saveTerminalEvent(event) {
      await pool.query(
        `INSERT INTO opc_mission_terminal_event
          (id, occurred_at, team_id, mission_run_id, agent_task_id, workflow_run_id, outcome,
           reason, source, supervisor_dispatch_id, supervisor_action, supervisor_escalation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          outcome = VALUES(outcome), reason = VALUES(reason),
          supervisor_action = VALUES(supervisor_action),
          supervisor_escalation_id = VALUES(supervisor_escalation_id)`,
        [
          event.id, toMysqlDate(event.occurredAt), event.teamId, event.missionRunId,
          event.agentTaskId, event.workflowRunId, event.outcome, event.reason, event.source,
          event.supervisorDispatchId, event.supervisorAction, event.supervisorEscalationId
        ]
      );
    },
    async findTerminalByMissionRunId(missionRunId) {
      const [rows] = await pool.query(
        "SELECT * FROM opc_mission_terminal_event WHERE mission_run_id = ? ORDER BY occurred_at DESC LIMIT 1",
        [missionRunId]
      );
      const row = (rows as MysqlRow[])[0];
      return row ? mapTerminalEventRow(row) : undefined;
    },
    async listMirrors() {
      const [rows] = await pool.query("SELECT * FROM opc_n8n_observed_mirror ORDER BY updated_at DESC");
      return (rows as MysqlRow[]).map(mapMirrorRow);
    },
    async findMirrorByWorkflowRunId(workflowRunId) {
      const [rows] = await pool.query(
        "SELECT * FROM opc_n8n_observed_mirror WHERE workflow_run_id = ? LIMIT 1",
        [workflowRunId]
      );
      const row = (rows as MysqlRow[])[0];
      return row ? mapMirrorRow(row) : undefined;
    },
    async saveMirror(record) {
      await pool.query(
        `INSERT INTO opc_n8n_observed_mirror
          (id, team_id, workflow_run_id, n8n_execution_id, workflow_code, mission_run_id, agent_task_id,
           observed_n8n_status, observed_at, frozen, frozen_reason, last_event_type, last_event_at,
           cost_usage_ref, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          n8n_execution_id = VALUES(n8n_execution_id), workflow_code = VALUES(workflow_code),
          mission_run_id = VALUES(mission_run_id), agent_task_id = VALUES(agent_task_id),
          observed_n8n_status = VALUES(observed_n8n_status), observed_at = VALUES(observed_at),
          frozen = VALUES(frozen), frozen_reason = VALUES(frozen_reason),
          last_event_type = VALUES(last_event_type), last_event_at = VALUES(last_event_at),
          cost_usage_ref = VALUES(cost_usage_ref), updated_at = VALUES(updated_at)`,
        [
          record.id, record.teamId, record.workflowRunId, record.n8nExecutionId || null,
          record.workflowCode, record.missionId || null, record.agentTaskId || null,
          record.observedN8nStatus, toMysqlDateOrNull(record.observedAt || ""),
          record.frozen ? 1 : 0, record.frozenReason, record.lastEventType,
          toMysqlDateOrNull(record.lastEventAt || ""), record.costUsageRef || null,
          toMysqlDate(record.createdAt), toMysqlDate(record.updatedAt)
        ]
      );
    },
    async listReconciliationEntries() {
      const [rows] = await pool.query("SELECT * FROM opc_monitor_reconciliation ORDER BY detected_at DESC");
      return (rows as MysqlRow[]).map(mapReconciliationRow);
    },
    async saveReconciliationEntry(entry) {
      await pool.query(
        `INSERT INTO opc_monitor_reconciliation
          (id, team_id, workflow_run_id, mission_run_id, kind, n8n_observed_value, goodjob_observed_value,
           detected_at, resolution, resolved_by, resolved_at, note)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON DUPLICATE KEY UPDATE
          resolution = VALUES(resolution), resolved_by = VALUES(resolved_by),
          resolved_at = VALUES(resolved_at), note = VALUES(note)`,
        [
          entry.id, entry.teamId, entry.workflowRunId, entry.missionRunId, entry.kind,
          entry.n8nObservedValue, entry.goodJobObservedValue, toMysqlDate(entry.detectedAt),
          entry.resolution, entry.resolvedBy, toMysqlDateOrNull(entry.resolvedAt || ""), entry.note
        ]
      );
    },
    async findReconciliationEntryById(id) {
      const [rows] = await pool.query(
        "SELECT * FROM opc_monitor_reconciliation WHERE id = ? LIMIT 1",
        [id]
      );
      const row = (rows as MysqlRow[])[0];
      return row ? mapReconciliationRow(row) : undefined;
    }
  };
}

/**
 * 存储解析：CRM_STORE=mysql 时需调用方显式传入连接池
 * （见 createMysqlOpcMonitorStore(pool)；与 resolveOpcAgentRegistryStore 同构）。
 */
export function resolveOpcMonitorStore(): OpcMonitorStore {
  if (process.env.CRM_STORE === "mysql") {
    throw new Error(
      "opc Agent Monitor MySQL 实现需要 mysql2 连接池（createMysqlOpcMonitorStore(pool)）"
    );
  }
  return createMemoryOpcMonitorStore();
}

// ---------------------------------------------------------------------------
// 输入校验（zod strict，风格对齐 agent-supervisor.ts）
// ---------------------------------------------------------------------------

const n8nObservationInputSchema = z.object({
  teamId: z.string().trim().min(1).max(64),
  workflowRunId: z.string().regex(/^wfr_[A-Za-z0-9._:-]{6,120}$/u, "workflowRunId 须为 wfr_ 前缀关联锚点（Q4 待定前按 T13 建议格式校验）"),
  n8nExecutionId: z.string().trim().max(120).optional(),
  workflowCode: z.string().trim().max(160).optional(),
  observedN8nStatus: z.enum(["new", "running", "waiting", "succeeded", "failed", "crashed", "canceled", "unknown"]),
  occurredAt: z.string().trim().min(8).max(64).optional(),
  eventType: z.enum([
    "execution.started", "execution.succeeded", "execution.failed", "execution.canceled",
    "execution.crashed", "node.result", "cost.usage", "outbound.request"
  ]).optional(),
  missionId: z.string().trim().max(80).optional(),
  agentTaskId: z.string().trim().max(80).optional()
}).strict();

export type OpcMonitorN8nObservationInput = z.infer<typeof n8nObservationInputSchema>;

const missionTerminalInputSchema = z.object({
  missionRunId: z.string().trim().min(1).max(80),
  outcome: z.enum(["succeeded", "failed", "cancelled", "timeout_unknown"]),
  reason: z.string().trim().max(500).default(""),
  source: z.enum(["kernel_hook", "n8n_callback", "manual", "background_runner"]).default("kernel_hook"),
  agentTaskId: z.string().trim().max(80).optional(),
  workflowRunId: z.string().trim().max(130).optional(),
  occurredAt: z.string().trim().min(8).max(64).optional()
}).strict();

export type OpcMonitorMissionTerminalInput = z.infer<typeof missionTerminalInputSchema>;

const n8nCostUsageInputSchema = z.object({
  teamId: z.string().trim().min(1).max(64),
  workflowRunId: z.string().trim().min(4).max(130),
  occurredAt: z.string().trim().min(8).max(64).optional(),
  provider: z.string().trim().max(60).optional(),
  model: z.string().trim().max(160).optional(),
  promptTokens: z.coerce.number().int().min(0).optional(),
  completionTokens: z.coerce.number().int().min(0).optional(),
  totalTokens: z.coerce.number().int().min(0).optional(),
  usageSource: z.enum(["provider", "estimated"]).optional(),
  estimatedCostUsd: z.coerce.number().min(0).optional(),
  note: z.string().trim().max(300).optional()
}).strict();

export type OpcMonitorN8nCostUsageInput = z.infer<typeof n8nCostUsageInputSchema>;

// ---------------------------------------------------------------------------
// 内部工具
// ---------------------------------------------------------------------------

function nowIso() {
  return new Date().toISOString();
}

/** n8n 状态 → 镜像字段值映射（29 号 §5.1：waiting→running 附标记；unknown→stale 不推断终态）。 */
function mapObservedMirrorStatus(status: N8nExecutionStatus): N8nExecutionStatus | "stale" {
  if (status === "waiting") return "running";
  if (status === "unknown") return "stale";
  return status;
}

const TERMINAL_MIRROR_STATUSES: ReadonlySet<string> = new Set(["succeeded", "failed", "crashed", "canceled"]);

function isTerminalMirrorStatus(status: string): boolean {
  return TERMINAL_MIRROR_STATUSES.has(status);
}

function actorCanRead(actor: SessionUser, teamId: string): boolean {
  return actor.teamId === teamId || actor.role === "super_admin";
}

async function appendEvent(
  monitor: OpcMonitorStore,
  input: {
    teamId: string;
    kind: OpcMonitorEventKind;
    eventId?: string;
    workflowRunId?: string;
    missionRunId?: string;
    agentTaskId?: string;
    refId?: string;
    summary: string;
  }
): Promise<OpcMonitorEvent> {
  const eventId = input.eventId?.trim() || `opme_${randomUUID()}`;
  const existing = await monitor.findEventByEventId(eventId);
  if (existing) {
    // 重放：不追加第二条业务事件，仅在原条目标注（29 号 §2.3 重放语义）
    existing.replayed = true;
    await monitor.saveEvent(existing);
    return existing;
  }
  const event: OpcMonitorEvent = {
    id: `opme_${randomUUID()}`,
    at: nowIso(),
    teamId: input.teamId,
    kind: input.kind,
    eventId,
    replayed: false,
    workflowRunId: input.workflowRunId || "",
    missionRunId: input.missionRunId || "",
    agentTaskId: input.agentTaskId || "",
    refId: input.refId || "",
    summary: input.summary.slice(0, 600)
  };
  await monitor.saveEvent(event);
  return event;
}

async function upsertMirrorSkeleton(
  monitor: OpcMonitorStore,
  teamId: string,
  workflowRunId: string
): Promise<OpcN8nMirrorRecord> {
  const existing = await monitor.findMirrorByWorkflowRunId(workflowRunId);
  if (existing) return existing;
  const now = nowIso();
  const mirror: OpcN8nMirrorRecord = {
    id: `opcm_${randomUUID()}`,
    teamId,
    workflowRunId,
    n8nExecutionId: "",
    workflowCode: "",
    missionId: "",
    agentTaskId: "",
    observedN8nStatus: null,
    observedAt: null,
    frozen: false,
    frozenReason: "",
    lastEventType: null,
    lastEventAt: null,
    costUsageRef: "",
    createdAt: now,
    updatedAt: now
  };
  await monitor.saveMirror(mirror);
  return mirror;
}

async function findDispatchByMissionRunId(
  supervisor: OpcSupervisorStore,
  teamId: string,
  missionRunId: string
): Promise<OpcSupervisorDispatchRecord | undefined> {
  return (await supervisor.listDispatches())
    .find((item) => item.teamId === teamId && item.missionRunId === missionRunId);
}

async function latestTerminalEventForMission(
  monitor: OpcMonitorStore,
  teamId: string,
  missionRunId: string
): Promise<OpcMissionTerminalEvent | undefined> {
  return (await monitor.listTerminalEvents())
    .filter((item) => item.teamId === teamId && item.missionRunId === missionRunId)
    .sort((left, right) => right.occurredAt.localeCompare(left.occurredAt))[0];
}

async function recordConflict(
  monitor: OpcMonitorStore,
  mirror: OpcN8nMirrorRecord,
  input: {
    kind: OpcMonitorReconciliationEntry["kind"];
    n8nObservedValue: string;
    goodJobObservedValue: string;
    missionRunId: string;
    reason: string;
  }
): Promise<OpcMonitorReconciliationEntry> {
  // 29 号 §5.2 规则 2：冻结镜像更新、保留双方原始值、生成对账条目；last-writer-wins 禁止
  mirror.frozen = true;
  mirror.frozenReason = input.reason.slice(0, 300);
  mirror.updatedAt = nowIso();
  await monitor.saveMirror(mirror);
  const entry: OpcMonitorReconciliationEntry = {
    id: `opcr_${randomUUID()}`,
    teamId: mirror.teamId,
    workflowRunId: mirror.workflowRunId,
    missionRunId: input.missionRunId,
    kind: input.kind,
    n8nObservedValue: input.n8nObservedValue,
    goodJobObservedValue: input.goodJobObservedValue,
    detectedAt: nowIso(),
    resolution: "pending_reconciliation",
    resolvedBy: "",
    resolvedAt: "",
    note: input.reason.slice(0, 500)
  };
  await monitor.saveReconciliationEntry(entry);
  await appendEvent(monitor, {
    teamId: mirror.teamId,
    kind: "n8n_observation",
    workflowRunId: mirror.workflowRunId,
    missionRunId: input.missionRunId,
    refId: entry.id,
    summary: `冲突冻结：${input.reason}（n8n=${input.n8nObservedValue}，GoodJob=${input.goodJobObservedValue || "（空）"}）；镜像已冻结，交对账`
  });
  return entry;
}

// ---------------------------------------------------------------------------
// 事件源 1：Supervisor 分派审计接入（事件驱动：集成层在审计产生后显式推送；不轮询 supervisor store）
// ---------------------------------------------------------------------------

/** 接收 Supervisor 审计事件（只读复制进统一事件日志；不修改 Supervisor 任何记录）。 */
export async function ingestOpcMonitorSupervisorAuditEvent(
  monitor: OpcMonitorStore,
  event: OpcSupervisorAuditEvent
): Promise<OpcMonitorEvent> {
  if (!event || typeof event.id !== "string" || !event.id || typeof event.teamId !== "string" || !event.teamId) {
    throw new Error("Supervisor 审计事件缺少 id/teamId，拒绝接入");
  }
  return appendEvent(monitor, {
    teamId: event.teamId,
    kind: "supervisor_audit",
    eventId: event.id,
    missionRunId: "",
    refId: event.dispatchId,
    summary: `supervisor.${event.decision}：${event.reason}`
  });
}

// ---------------------------------------------------------------------------
// 事件源 2：n8n 观测回调 → observed_* 镜像（约束 2：只镜像不裁决 + 冲突冻结）
// ---------------------------------------------------------------------------

/**
 * 应用一次 n8n 侧观测（n8n execution 状态权威在 n8n，本函数只更新镜像字段）：
 * - waiting→running（附标记）、unknown→stale（29 号 §5.1 映射表）；
 * - 冲突 A：同一 workflowRunId 收到互斥终态（如 succeeded 后又 failed）→ 冻结 + 对账；
 * - 冲突 B：n8n 终态与 GoodJob 侧 Mission 终态记录矛盾 → 冻结 + 对账（保留双方原值）；
 * - 晚到事件（29 号 §5.2 规则 3）：GoodJob 侧已终态后 n8n 终态到达 → 只追加事件日志，
 *   不回滚任何 GoodJob 侧状态；语义一致时允许镜像照常更新；
 * - 镜像已冻结期间：事件照常入日志，镜像字段不更新（直至对账 resolved 解冻）。
 */
export async function applyOpcMonitorN8nObservation(
  monitor: OpcMonitorStore,
  rawInput: unknown
): Promise<{ mirror: OpcN8nMirrorRecord; conflict: OpcMonitorReconciliationEntry | null; frozenSuppressed: boolean }> {
  const input = n8nObservationInputSchema.parse(rawInput);
  const mirror = await upsertMirrorSkeleton(monitor, input.teamId, input.workflowRunId);
  if (input.teamId !== mirror.teamId) throw new Error("workflowRunId 已归属其他团队，拒绝跨团队镜像写入");
  if (input.n8nExecutionId && !mirror.n8nExecutionId) mirror.n8nExecutionId = input.n8nExecutionId;
  if (input.workflowCode && !mirror.workflowCode) mirror.workflowCode = input.workflowCode;
  if (input.missionId && !mirror.missionId) mirror.missionId = input.missionId;
  if (input.agentTaskId && !mirror.agentTaskId) mirror.agentTaskId = input.agentTaskId;
  const occurredAt = input.occurredAt || nowIso();
  const mapped = mapObservedMirrorStatus(input.observedN8nStatus);
  let conflict: OpcMonitorReconciliationEntry | null = null;
  let frozenSuppressed = false;

  const current = mirror.observedN8nStatus;
  if (mirror.frozen) {
    frozenSuppressed = true;
    await appendEvent(monitor, {
      teamId: input.teamId,
      kind: "n8n_observation",
      eventId: input.eventType ? `${input.workflowRunId}|${input.eventType}|${occurredAt}` : undefined,
      workflowRunId: input.workflowRunId,
      missionRunId: mirror.missionId,
      agentTaskId: mirror.agentTaskId,
      refId: mirror.id,
      summary: `镜像冻结中，观测仅入事件日志：${input.observedN8nStatus} → ${mapped}（${occurredAt}）`
    });
    mirror.lastEventType = input.eventType ?? mirror.lastEventType;
    mirror.lastEventAt = occurredAt;
    mirror.updatedAt = nowIso();
    await monitor.saveMirror(mirror);
    return { mirror, conflict: null, frozenSuppressed };
  }

  // 冲突 A：n8n 侧互斥终态（29 号 §5.2 规则 2 场景 2）
  if (isTerminalMirrorStatus(String(current)) && isTerminalMirrorStatus(mapped) && mapped !== current) {
    conflict = await recordConflict(monitor, mirror, {
      kind: "n8n_vs_n8n_terminal",
      n8nObservedValue: String(mapped),
      goodJobObservedValue: "",
      missionRunId: mirror.missionId,
      reason: `同一 workflowRunId 收到互斥终态：原镜像 ${current}，新观测 ${mapped}`
    });
    return { mirror, conflict, frozenSuppressed: false };
  }

  // 冲突 B：n8n 终态 vs GoodJob 侧 Mission 终态记录矛盾
  if (isTerminalMirrorStatus(mapped) && mirror.missionId) {
    const terminal = await latestTerminalEventForMission(monitor, input.teamId, mirror.missionId);
    if (terminal && terminal.outcome !== "timeout_unknown") {
      const contradictory =
        (["failed", "crashed"].includes(mapped) && terminal.outcome === "succeeded")
        || (mapped === "succeeded" && terminal.outcome === "failed")
        || (mapped === "canceled" && ["succeeded", "failed"].includes(terminal.outcome));
      if (contradictory) {
        conflict = await recordConflict(monitor, mirror, {
          kind: "n8n_vs_goodjob_terminal",
          n8nObservedValue: String(mapped),
          goodJobObservedValue: terminal.outcome,
          missionRunId: terminal.missionRunId,
          reason: `n8n 终态与 GoodJob Mission 终态矛盾（29 号 §5.2 规则 2）：镜像冻结，双方原值保留交对账`
        });
        return { mirror, conflict, frozenSuppressed: false };
      }
    }
  }

  // 正常镜像更新（晚到但语义一致：允许更新镜像，不回滚 GoodJob 侧任何状态——规则 3）
  mirror.observedN8nStatus = mapped;
  mirror.observedAt = occurredAt;
  mirror.lastEventType = input.eventType ?? mirror.lastEventType;
  mirror.lastEventAt = occurredAt;
  mirror.updatedAt = nowIso();
  await monitor.saveMirror(mirror);
  await appendEvent(monitor, {
    teamId: input.teamId,
    kind: "n8n_observation",
    eventId: input.eventType ? `${input.workflowRunId}|${input.eventType}|${occurredAt}` : undefined,
    workflowRunId: input.workflowRunId,
    missionRunId: mirror.missionId,
    agentTaskId: mirror.agentTaskId,
    refId: mirror.id,
    summary: `n8n 观测镜像更新：${input.observedN8nStatus} → ${mapped}${input.eventType ? `（${input.eventType}）` : ""}`
  });
  return { mirror, conflict: null, frozenSuppressed: false };
}

// ---------------------------------------------------------------------------
// 事件源 3：n8n cost.usage 回传登记（只登记不换算；统一账本归 Cost Ledger——约束 3）
// ---------------------------------------------------------------------------

/** 登记 n8n 工作流内模型调用 usage 回传（约束 3：两侧 usage 必须进统一成本口径；本函数只记录引用位）。 */
export async function recordOpcMonitorN8nCostUsage(
  monitor: OpcMonitorStore,
  rawInput: unknown
): Promise<{ event: OpcMonitorEvent; mirror: OpcN8nMirrorRecord }> {
  const input = n8nCostUsageInputSchema.parse(rawInput);
  const mirror = await upsertMirrorSkeleton(monitor, input.teamId, input.workflowRunId);
  const occurredAt = input.occurredAt || nowIso();
  const event = await appendEvent(monitor, {
    teamId: input.teamId,
    kind: "n8n_cost_usage",
    workflowRunId: input.workflowRunId,
    missionRunId: mirror.missionId,
    agentTaskId: mirror.agentTaskId,
    refId: mirror.id,
    summary: `n8n cost.usage 回传登记：provider=${input.provider || "?"} model=${input.model || "?"} `
      + `tokens=${input.totalTokens ?? "-"} source=${input.usageSource || "-"} cost=${input.estimatedCostUsd ?? "-"}`
      + `${input.note ? `（${input.note}）` : ""}（金额换算与账本聚合归 Cost Ledger）`
  });
  mirror.costUsageRef = event.id;
  mirror.lastEventType = "cost.usage";
  mirror.lastEventAt = occurredAt;
  mirror.updatedAt = nowIso();
  await monitor.saveMirror(mirror);
  return { event, mirror };
}

// ---------------------------------------------------------------------------
// G-2 回调接收端（30 号 §6 缺口：内核无 Mission 终态回调，本模块为预期接入方）
// ---------------------------------------------------------------------------

/**
 * Mission 终态回调接收端（30 号 G-2：供 Supervisor/内核/集成层未来接入；本任务只做
 * 接收端与记录，不改 Supervisor 已交付代码，不在内核挂钩子）：
 * - 任何终态：记录 Mission 终态事件（GoodJob Mission 权威状态仍在内核，此处只做回调记录）；
 * - failed：按团队命中 Supervisor 分派记录后，经既有 reportOpcSupervisorMissionFailure
 *   显式上报（重试额度/转人工决策完全归 Supervisor，权限闸由 Supervisor 自查）；
 * - timeout_unknown：仅记观测异常，不推断终态、不上报（29 号 §5.1 stale 规则）；
 * - succeeded / cancelled：仅记录，不触碰 Supervisor 分派状态（Supervisor 无成功终态 API，
 *   分派 resolved 归人工处置/后续集成，见 33 号文档 open questions）。
 */
export async function receiveOpcMonitorMissionTerminal(
  monitor: OpcMonitorStore,
  supervisor: OpcSupervisorStore,
  registry: OpcAgentRegistryStore,
  actor: SessionUser,
  rawInput: unknown
): Promise<{
  terminal: OpcMissionTerminalEvent;
  supervisorReported: boolean;
  supervisorAction: "" | "retry_scheduled" | "escalated";
  dispatch: OpcSupervisorDispatchRecord | null;
  escalation: OpcSupervisorEscalationRecord | null;
}> {
  const input = missionTerminalInputSchema.parse(rawInput);
  const occurredAt = input.occurredAt || nowIso();
  const dispatch = (await findDispatchByMissionRunId(supervisor, actor.teamId, input.missionRunId)) || null;
  const terminal: OpcMissionTerminalEvent = {
    id: `opct_${randomUUID()}`,
    occurredAt,
    teamId: actor.teamId,
    missionRunId: input.missionRunId,
    agentTaskId: input.agentTaskId || "",
    workflowRunId: input.workflowRunId || (dispatch ? await findMirrorWorkflowRunIdForMission(monitor, actor.teamId, dispatch.id) : ""),
    outcome: input.outcome,
    reason: input.reason,
    source: input.source,
    supervisorDispatchId: dispatch?.id || "",
    supervisorAction: "",
    supervisorEscalationId: ""
  };
  await monitor.saveTerminalEvent(terminal);
  await appendEvent(monitor, {
    teamId: actor.teamId,
    kind: "mission_terminal",
    workflowRunId: terminal.workflowRunId,
    missionRunId: terminal.missionRunId,
    agentTaskId: terminal.agentTaskId,
    refId: terminal.id,
    summary: `Mission 终态回调（${input.source}）：${input.outcome}${input.reason ? `：${input.reason}` : ""}`
  });
  let supervisorReported = false;
  let supervisorAction: "" | "retry_scheduled" | "escalated" = "";
  let escalation: OpcSupervisorEscalationRecord | null = null;
  if (input.outcome === "failed" && dispatch && ["dispatched", "retrying"].includes(dispatch.status)) {
    // 显式上报既有 Supervisor 失败恢复入口（不改其代码；重试/转人工决策归 Supervisor）
    const report = await reportOpcSupervisorMissionFailure(
      supervisor,
      registry,
      actor,
      dispatch.id,
      input.reason || `Mission 终态回调上报失败（source=${input.source}）`
    );
    supervisorReported = true;
    supervisorAction = report.action;
    escalation = report.escalation ?? null;
    terminal.supervisorAction = report.action;
    terminal.supervisorEscalationId = report.escalation?.id || "";
    await monitor.saveTerminalEvent(terminal);
  }
  return { terminal, supervisorReported, supervisorAction, dispatch, escalation };
}

async function findMirrorWorkflowRunIdForMission(
  monitor: OpcMonitorStore,
  teamId: string,
  _dispatchId: string
): Promise<string> {
  return (await monitor.listMirrors())
    .find((item) => item.teamId === teamId && item.missionId !== "")
    ?.workflowRunId || "";
}

// ---------------------------------------------------------------------------
// 对账裁决（消费端：Cost Ledger / 运维对账；resolved 后解冻镜像）
// ---------------------------------------------------------------------------

/** 对账裁决：仅具备 agent.manage 权限者可标记 resolved；resolved 后镜像解冻、恢复后续观测更新。 */
export async function resolveOpcMonitorReconciliation(
  monitor: OpcMonitorStore,
  actor: SessionUser,
  entryId: string,
  note = ""
): Promise<OpcMonitorReconciliationEntry> {
  const entry = await monitor.findReconciliationEntryById(entryId);
  if (!entry || !actorCanRead(actor, entry.teamId)) throw new Error("对账条目不存在或无权访问");
  if (!hasIamPermission(actor, "agent.manage")) throw new Error("需要 agent.manage 权限才能裁决对账条目");
  if (entry.resolution === "resolved") throw new Error("对账条目已裁决，不能重复处置");
  entry.resolution = "resolved";
  entry.resolvedBy = actor.id;
  entry.resolvedAt = nowIso();
  entry.note = (note.trim() || entry.note).slice(0, 500);
  await monitor.saveReconciliationEntry(entry);
  const mirror = await monitor.findMirrorByWorkflowRunId(entry.workflowRunId);
  if (mirror && mirror.frozen) {
    // 解冻：下一次观测照常更新镜像（保留本条对账记录作审计）
    mirror.frozen = false;
    mirror.frozenReason = "";
    mirror.updatedAt = nowIso();
    await monitor.saveMirror(mirror);
  }
  await appendEvent(monitor, {
    teamId: entry.teamId,
    kind: "n8n_observation",
    workflowRunId: entry.workflowRunId,
    missionRunId: entry.missionRunId,
    refId: entry.id,
    summary: `对账条目 ${entry.id} 已裁决（resolved by ${actor.id}）：${entry.note}`
  });
  return entry;
}

// ---------------------------------------------------------------------------
// 统一视图（三键跨引擎聚合查询；GoodJob 侧原始状态只读引用，区分展示——29 号 §5.2 规则 1）
// ---------------------------------------------------------------------------

export interface OpcMonitorRunView {
  key: OpcMonitorLookupKey;
  /** GoodJob 侧（权威归 GoodJob，只读透传） */
  goodJob: {
    /** Supervisor 分派记录（协调态；Mission 本体权威在内核） */
    dispatch: OpcSupervisorDispatchRecord | null;
    /** 内核 Mission 权威状态（经注入只读读取器透传；未注入时为 null） */
    missionState: { status: string; updatedAt: string } | null;
    /** Mission 终态回调记录（G-2 接收端落点） */
    terminalEvents: OpcMissionTerminalEvent[]
  };
  /** n8n 侧（权威归 n8n；以下全部为观测镜像，非权威——29 号 §5.2 规则 1） */
  n8n: {
    mirror: OpcN8nMirrorRecord | null;
    /** 展示口径：镜像状态 + 是否冻结，读取方不得当作业务终态 */
    observedN8nStatus: N8nExecutionStatus | "stale" | null;
    observedAt: string | null;
    frozen: boolean;
    reconciliation: OpcMonitorReconciliationEntry[];
    costUsageRef: string;
  };
  /** 关联状态（GoodJob 适配层负责关联，不覆盖双方原始状态——约束 2 末行） */
  correlation: {
    linked: boolean;
    missionRunId: string;
    agentTaskId: string;
    workflowRunId: string;
    supervisorDispatchId: string;
  };
}

async function collectView(
  monitor: OpcMonitorStore,
  supervisor: OpcSupervisorStore,
  actor: SessionUser,
  missionStateReader: OpcMonitorMissionStateReader | null,
  scope: { workflowRunId: string; missionId: string; agentTaskId: string; dispatchId: string }
): Promise<OpcMonitorRunView> {
  const dispatch = scope.dispatchId
    ? (await supervisor.listDispatches()).find((item) => item.id === scope.dispatchId) || null
    : scope.missionId
      ? (await findDispatchByMissionRunId(supervisor, actor.teamId, scope.missionId)) || null
      : null;
  const missionRunId = scope.missionId || dispatch?.missionRunId || "";
  const agentTaskId = scope.agentTaskId;
  const workflowRunId = scope.workflowRunId
    || (await monitor.listMirrors()).find((item) =>
      item.teamId === actor.teamId
      && (item.missionId === missionRunId && missionRunId !== "" || item.agentTaskId === agentTaskId && agentTaskId !== ""))?.workflowRunId
    || "";
  const mirrorRecord = workflowRunId ? await monitor.findMirrorByWorkflowRunId(workflowRunId) || null : null;
  const mirror = mirrorRecord && actorCanRead(actor, mirrorRecord.teamId) ? mirrorRecord : null;
  const terminalEvents = (await monitor.listTerminalEvents())
    .filter((item) => actorCanRead(actor, item.teamId))
    .filter((item) =>
      (missionRunId && item.missionRunId === missionRunId)
      || (agentTaskId && item.agentTaskId === agentTaskId)
      || (workflowRunId && item.workflowRunId === workflowRunId));
  const reconciliation = workflowRunId
    ? (await monitor.listReconciliationEntries()).filter((item) => item.workflowRunId === workflowRunId)
    : [];
  return {
    key: scope.workflowRunId
      ? { kind: "byWorkflowRunId", workflowRunId: scope.workflowRunId }
      : scope.agentTaskId
        ? { kind: "byAgentTaskId", agentTaskId: scope.agentTaskId }
        : { kind: "byMissionId", missionId: scope.missionId },
    goodJob: {
      dispatch,
      missionState: missionRunId && missionStateReader ? missionStateReader(missionRunId) : null,
      terminalEvents
    },
    n8n: {
      mirror,
      observedN8nStatus: mirror?.observedN8nStatus ?? null,
      observedAt: mirror?.observedAt ?? null,
      frozen: mirror?.frozen ?? false,
      reconciliation,
      costUsageRef: mirror?.costUsageRef || ""
    },
    correlation: {
      linked: Boolean((dispatch || terminalEvents.length) && (mirror || workflowRunId)),
      missionRunId,
      agentTaskId,
      workflowRunId,
      supervisorDispatchId: dispatch?.id || ""
    }
  };
}

/** 按 mission_id 查询聚合视图。 */
export async function getOpcMonitorRunViewByMissionId(
  monitor: OpcMonitorStore,
  supervisor: OpcSupervisorStore,
  actor: SessionUser,
  missionId: string,
  missionStateReader: OpcMonitorMissionStateReader | null = null
): Promise<OpcMonitorRunView> {
  const id = missionId.trim();
  if (!id) throw new Error("missionId 不能为空");
  return collectView(monitor, supervisor, actor, missionStateReader, { workflowRunId: "", missionId: id, agentTaskId: "", dispatchId: "" });
}

/** 按 agent_task_id 查询聚合视图（opc_agent_task 预留键，当前经镜像记录关联）。 */
export async function getOpcMonitorRunViewByAgentTaskId(
  monitor: OpcMonitorStore,
  supervisor: OpcSupervisorStore,
  actor: SessionUser,
  agentTaskId: string,
  missionStateReader: OpcMonitorMissionStateReader | null = null
): Promise<OpcMonitorRunView> {
  const id = agentTaskId.trim();
  if (!id) throw new Error("agentTaskId 不能为空");
  return collectView(monitor, supervisor, actor, missionStateReader, { workflowRunId: "", missionId: "", agentTaskId: id, dispatchId: "" });
}

/** 按 workflow_run_id 查询聚合视图（n8n 侧锚点；孤儿 workflowRunId 返回空视图不报错）。 */
export async function getOpcMonitorRunViewByWorkflowRunId(
  monitor: OpcMonitorStore,
  supervisor: OpcSupervisorStore,
  actor: SessionUser,
  workflowRunId: string,
  missionStateReader: OpcMonitorMissionStateReader | null = null
): Promise<OpcMonitorRunView> {
  const id = workflowRunId.trim();
  if (!id) throw new Error("workflowRunId 不能为空");
  return collectView(monitor, supervisor, actor, missionStateReader, { workflowRunId: id, missionId: "", agentTaskId: "", dispatchId: "" });
}

// ---------------------------------------------------------------------------
// 健康摘要（Agent/Mission/工作流运行健康：失败率、转人工量、在途数；为前端/运维预留）
// ---------------------------------------------------------------------------

export interface OpcMonitorHealthSummary {
  /** Supervisor 分派面（GoodJob 权威） */
  dispatches: {
    total: number;
    inFlight: number;
    escalated: number;
    resolved: number;
    openEscalations: number;
    escalationRatePercent: number;
  };
  /** Mission 终态回调面（G-2 接收端记录；权威状态仍在内核） */
  missions: {
    terminalReported: number;
    succeeded: number;
    failed: number;
    cancelled: number;
    timeoutUnknown: number;
    failureRatePercent: number;
  };
  /** n8n 镜像面（观测镜像，非权威） */
  workflows: {
    links: number;
    inFlight: number;
    failed: number;
    stale: number;
    frozen: number;
    pendingReconciliation: number;
  };
  /** 事件日志规模 */
  events: { total: number; byKind: Record<OpcMonitorEventKind, number> };
}

/** 团队级运行健康汇总（全部为查询时只读统计，无轮询、无缓存刷新线程）。 */
export async function getOpcMonitorHealthSummary(
  monitor: OpcMonitorStore,
  supervisor: OpcSupervisorStore,
  actor: SessionUser
): Promise<OpcMonitorHealthSummary> {
  const teamScoped = <T extends { teamId: string }>(rows: T[]) => rows.filter((item) => actorCanRead(actor, item.teamId));
  const dispatches = teamScoped(await supervisor.listDispatches());
  const escalations = teamScoped(await supervisor.listEscalations());
  const inFlight = dispatches.filter((item) => ["dispatched", "retrying"].includes(item.status)).length;
  const escalatedCount = dispatches.filter((item) => item.status === "escalated").length;
  const resolvedCount = dispatches.filter((item) => item.status === "resolved").length;
  const terminal = teamScoped(await monitor.listTerminalEvents());
  const failed = terminal.filter((item) => item.outcome === "failed").length;
  const succeeded = terminal.filter((item) => item.outcome === "succeeded").length;
  const cancelled = terminal.filter((item) => item.outcome === "cancelled").length;
  const timeoutUnknown = terminal.filter((item) => item.outcome === "timeout_unknown").length;
  const decidedTerminal = failed + succeeded + cancelled;
  const mirrors = teamScoped(await monitor.listMirrors());
  const reconciliation = teamScoped(await monitor.listReconciliationEntries());
  const events = teamScoped(await monitor.listEvents());
  const byKind: Record<OpcMonitorEventKind, number> = {
    supervisor_audit: 0,
    mission_terminal: 0,
    n8n_observation: 0,
    n8n_cost_usage: 0
  };
  for (const item of events) byKind[item.kind] += 1;
  return {
    dispatches: {
      total: dispatches.length,
      inFlight,
      escalated: escalatedCount,
      resolved: resolvedCount,
      openEscalations: escalations.filter((item) => item.status === "open").length,
      escalationRatePercent: dispatches.length ? Math.round(escalatedCount / dispatches.length * 100) : 0
    },
    missions: {
      terminalReported: terminal.length,
      succeeded,
      failed,
      cancelled,
      timeoutUnknown,
      failureRatePercent: decidedTerminal ? Math.round(failed / decidedTerminal * 100) : 0
    },
    workflows: {
      links: mirrors.length,
      inFlight: mirrors.filter((item) => item.observedN8nStatus === "running" || item.observedN8nStatus === "new").length,
      failed: mirrors.filter((item) => isTerminalMirrorStatus(String(item.observedN8nStatus)) && item.observedN8nStatus !== "succeeded" && item.observedN8nStatus !== "canceled").length,
      stale: mirrors.filter((item) => item.observedN8nStatus === "stale").length,
      frozen: mirrors.filter((item) => item.frozen).length,
      pendingReconciliation: reconciliation.filter((item) => item.resolution === "pending_reconciliation").length
    },
    events: { total: events.length, byKind }
  };
}

// ---------------------------------------------------------------------------
// 成本观测（只读引用 agentUsageLedgerFeed——32 号 §4 接口位；金额换算/账本聚合归 Cost Ledger）
// ---------------------------------------------------------------------------

export interface OpcMonitorCostObservation {
  rows: Array<ReturnType<typeof agentUsageLedgerFeed>[number]>;
  totals: {
    rows: number;
    successRows: number;
    failureRows: number;
    providerRows: number;
    estimatedRows: number;
    totalTokens: number;
    estimatedCostUsd: number;
    /** 按一次业务任务（runId）累计口径预览——正式归集归 Cost Ledger（约束 3） */
    byRunId: Array<{ runId: string; rows: number; totalTokens: number; estimatedCostUsd: number }>;
  };
}

/** 查询时只读拉取 usage 流水（32 号 agentUsageLedgerFeed 直读；拉取发生在本次调用内，非轮询）。 */
export function getOpcMonitorCostObservation(
  store: CrmStore,
  actor: AgentActor,
  options?: { runId?: string; sinceIso?: string }
): OpcMonitorCostObservation {
  const rows = agentUsageLedgerFeed(store, actor, options);
  const successRows = rows.filter((item) => item.success);
  const byRunMap = new Map<string, { runId: string; rows: number; totalTokens: number; estimatedCostUsd: number }>();
  for (const row of rows) {
    const bucket = byRunMap.get(row.runId) || { runId: row.runId, rows: 0, totalTokens: 0, estimatedCostUsd: 0 };
    bucket.rows += 1;
    bucket.totalTokens += row.totalTokens;
    bucket.estimatedCostUsd += row.estimatedCostUsd;
    byRunMap.set(row.runId, bucket);
  }
  return {
    rows,
    totals: {
      rows: rows.length,
      successRows: successRows.length,
      failureRows: rows.length - successRows.length,
      providerRows: rows.filter((item) => item.usageSource === "provider").length,
      estimatedRows: rows.filter((item) => item.usageSource === "estimated").length,
      totalTokens: rows.reduce((sum, item) => sum + item.totalTokens, 0),
      estimatedCostUsd: Number(rows.reduce((sum, item) => sum + item.estimatedCostUsd, 0).toFixed(6)),
      byRunId: [...byRunMap.values()].sort((left, right) => right.rows - left.rows)
    }
  };
}

// ---------------------------------------------------------------------------
// MySQL 表字段设计草案（仅供评审；不执行任何 SQL/DDL，不创建表）
// ---------------------------------------------------------------------------

export const OPC_AGENT_MONITOR_MYSQL_FIELD_DESIGN_DRAFT = {
  tables: [
    {
      table: "opc_n8n_observed_mirror",
      purpose: "n8n 侧观测镜像（约束 2：只镜像不裁决；全部 observed_* 字段不得被当作业务终态）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键，opcm_ 前缀" },
        { name: "team_id", type: "VARCHAR(64)", notes: "索引" },
        { name: "workflow_run_id", type: "VARCHAR(130)", notes: "UNIQUE；GoodJob 生成关联锚点（Q4 待定）" },
        { name: "n8n_execution_id", type: "VARCHAR(130)", notes: "延迟回填（29 号 §4.3），可空" },
        { name: "workflow_code", type: "VARCHAR(160)" },
        { name: "mission_id", type: "VARCHAR(80)", notes: "索引（双向查询键 A）" },
        { name: "agent_task_id", type: "VARCHAR(80)", notes: "索引（双向查询键 B，预留）" },
        { name: "observed_n8n_status", type: "VARCHAR(24)", notes: "waiting→running、unknown→stale 映射后镜像值，可空" },
        { name: "observed_at", type: "DATETIME(3)", notes: "可空" },
        { name: "frozen", type: "TINYINT(1)", notes: "冲突冻结标记" },
        { name: "frozen_reason", type: "VARCHAR(300)" },
        { name: "last_event_type", type: "VARCHAR(40)" },
        { name: "last_event_at", type: "DATETIME(3)" },
        { name: "cost_usage_ref", type: "VARCHAR(64)", notes: "指向成本事件（T16）" },
        { name: "created_at", type: "DATETIME(3)" },
        { name: "updated_at", type: "DATETIME(3)" }
      ]
    },
    {
      table: "opc_monitor_reconciliation",
      purpose: "状态冲突对账条目（29 号 §5.2 规则 2：冻结镜像、保留双方原值，禁止 last-writer-wins）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键，opcr_ 前缀" },
        { name: "team_id", type: "VARCHAR(64)", notes: "索引" },
        { name: "workflow_run_id", type: "VARCHAR(130)", notes: "索引" },
        { name: "mission_run_id", type: "VARCHAR(80)" },
        { name: "kind", type: "VARCHAR(40)", notes: "n8n_vs_n8n_terminal / n8n_vs_goodjob_terminal" },
        { name: "n8n_observed_value", type: "VARCHAR(40)", notes: "n8n 侧原始值（保留不覆盖）" },
        { name: "goodjob_observed_value", type: "VARCHAR(40)", notes: "GoodJob 侧原始值（保留不覆盖）" },
        { name: "detected_at", type: "DATETIME(3)" },
        { name: "resolution", type: "VARCHAR(24)", notes: "pending_reconciliation / resolved" },
        { name: "resolved_by", type: "VARCHAR(64)" },
        { name: "resolved_at", type: "DATETIME(3)" },
        { name: "note", type: "VARCHAR(500)" }
      ]
    },
    {
      table: "opc_monitor_event_log",
      purpose: "统一事件日志（追加式；幂等键 event_id 判重，重放只标 replayed）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键，opme_ 前缀" },
        { name: "at", type: "DATETIME(3)", notes: "索引" },
        { name: "team_id", type: "VARCHAR(64)", notes: "索引" },
        { name: "kind", type: "VARCHAR(24)", notes: "supervisor_audit / mission_terminal / n8n_observation / n8n_cost_usage" },
        { name: "event_id", type: "VARCHAR(160)", notes: "幂等键（Q4 格式待定；UNIQUE）" },
        { name: "replayed", type: "TINYINT(1)" },
        { name: "workflow_run_id", type: "VARCHAR(130)", notes: "索引" },
        { name: "mission_run_id", type: "VARCHAR(80)", notes: "索引" },
        { name: "agent_task_id", type: "VARCHAR(80)", notes: "索引" },
        { name: "ref_id", type: "VARCHAR(64)", notes: "关联记录 id" },
        { name: "summary", type: "VARCHAR(600)" }
      ]
    },
    {
      table: "opc_mission_terminal_event",
      purpose: "Mission 终态回调记录（G-2 接收端落点；Mission 权威状态仍归内核，本表只做回调记录）",
      columns: [
        { name: "id", type: "VARCHAR(64)", notes: "主键，opct_ 前缀" },
        { name: "occurred_at", type: "DATETIME(3)", notes: "索引" },
        { name: "team_id", type: "VARCHAR(64)", notes: "索引" },
        { name: "mission_run_id", type: "VARCHAR(80)", notes: "索引" },
        { name: "agent_task_id", type: "VARCHAR(80)" },
        { name: "workflow_run_id", type: "VARCHAR(130)" },
        { name: "outcome", type: "VARCHAR(20)", notes: "succeeded/failed/cancelled/timeout_unknown" },
        { name: "reason", type: "VARCHAR(500)" },
        { name: "source", type: "VARCHAR(24)", notes: "kernel_hook/n8n_callback/manual/background_runner" },
        { name: "supervisor_dispatch_id", type: "VARCHAR(64)", notes: "索引" },
        { name: "supervisor_action", type: "VARCHAR(20)", notes: "空/retry_scheduled/escalated" },
        { name: "supervisor_escalation_id", type: "VARCHAR(64)" }
      ]
    }
  ],
  note: "36 号已按本草案建表（见 mysql-store.ts ensureSchema）；本常量保留作字段设计留痕。"
} as const;
