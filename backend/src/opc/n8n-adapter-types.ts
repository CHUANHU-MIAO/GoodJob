/**
 * T13 · n8n 集成适配层纯类型定义（M-5 接口先行，2026-12-14）
 *
 * 约束声明：
 * - 本文件仅含 TypeScript 类型与接口，无运行时逻辑、无副作用、无外部 import；
 *   供 T14 Supervisor / T15 Monitor / T16 Cost Ledger 消费。
 * - 全部字段命名与语义对应 docs/goodjob-assessment/29-t13-n8n-adapter-interface-design.md（29 号）。
 * - 依据 24 号边界决策记录 §4 R2/R6/R7、§6.1 约束 2/4 设计；属设计草案，
 *   Q2/Q3/Q4 未定项以「待定」注释标注，收敛前不得据此实现运行时行为。
 * - 仅自有代码：不含任何 n8n 源码/派生代码。
 */

// ---------------------------------------------------------------------------
// §1.4 错误分类
// ---------------------------------------------------------------------------

export type N8nAdapterErrorCode =
  | "N8N_NETWORK_ERROR"
  | "N8N_TIMEOUT"
  | "N8N_AUTH_ERROR"
  | "N8N_NOT_FOUND"
  | "N8N_VALIDATION_ERROR"
  | "N8N_RATE_LIMITED"
  | "N8N_SERVER_ERROR"
  | "N8N_IDEMPOTENCY_CONFLICT"
  | "N8N_OUTBOUND_NOT_AVAILABLE"
  | "N8N_UNKNOWN";

export interface N8nAdapterErrorShape {
  code: N8nAdapterErrorCode;
  message: string;
  /** n8n 侧 HTTP 状态码（无响应时为 null，如网络错误/超时） */
  httpStatus: number | null;
  /** 是否允许自动重试（按 29 号 §1.4 重试策略表） */
  retryable: boolean;
  /** 关联锚点，重试时必须原样携带（29 号 §1.4 幂等底线） */
  workflowRunId?: string;
}

// ---------------------------------------------------------------------------
// §1.2/§1.3 GoodJob → n8n API client
// ---------------------------------------------------------------------------

export type N8nInitiatorKind = "mission" | "agent_task" | "manual";

export interface N8nInitiator {
  kind: N8nInitiatorKind;
  missionId?: string;
  agentTaskId?: string;
  /** 人工发起时的 GoodJob 用户 id */
  actorId?: string;
}

/**
 * GoodJob 侧工作流注册名（非 n8n 内部 id；n8n id 映射由 GoodJob 配置持有）。
 */
export type N8nWorkflowCode = string;

/** 关联锚点（29 号 §4.1）。生成方默认建议 GoodJob 下发——Q4 开放项，待定。 */
export type N8nWorkflowRunId = string;

export interface N8nTriggerWorkflowRequest {
  workflowCode: N8nWorkflowCode;
  workflowRunId: N8nWorkflowRunId;
  initiator: N8nInitiator;
  /** 白名单字段载荷；禁止自由透传（实现任务负责 schema 收敛） */
  payload: Record<string, unknown>;
  /** 幂等键（Q4 待定；默认建议 workflowRunId 端到端贯穿） */
  idempotencyKey: string;
}

export interface N8nTriggerWorkflowResult {
  workflowRunId: N8nWorkflowRunId;
  /**
   * n8n execution id；webhook 触发形态下可能不可即时获得，
   * 由首个回调或 getExecution 成功后延迟回填（29 号 §4.3）。
   */
  n8nExecutionId: string | null;
  acceptedAt: string;
}

/** n8n execution 权威状态（观测镜像来源；权威始终在 n8n，24 号 §6.1 约束 2） */
export type N8nExecutionStatus =
  | "new"
  | "running"
  | "waiting"
  | "succeeded"
  | "canceled"
  | "failed"
  | "crashed"
  | "unknown";

export interface N8nExecutionSnapshot {
  n8nExecutionId: string;
  workflowRunId: N8nWorkflowRunId | null;
  status: N8nExecutionStatus;
  startedAt: string | null;
  stoppedAt: string | null;
  retryOf: string | null;
  /** 节点级摘要为可选透传，节点级状态权威在 n8n */
  nodeSummary: Array<Record<string, unknown>> | null;
  fetchedAt: string;
}

export interface N8nCancelExecutionRequest {
  workflowRunId: N8nWorkflowRunId;
  /** 取消属对外写/业务动作：由 Agent 发起时须经 R6 审批强制点（29 号 §6） */
  requestedBy: N8nInitiator;
  reason?: string;
}

export interface N8nCancelExecutionResult {
  workflowRunId: N8nWorkflowRunId;
  n8nExecutionId: string | null;
  /** n8n 是否受理取消（异步语义，终态以回调/查询为准） */
  cancelAccepted: boolean;
}

export interface N8nApiClient {
  triggerWorkflow(request: N8nTriggerWorkflowRequest): Promise<N8nTriggerWorkflowResult>;
  getExecution(n8nExecutionId: string): Promise<N8nExecutionSnapshot>;
  cancelExecution(n8nExecutionId: string, request: N8nCancelExecutionRequest): Promise<N8nCancelExecutionResult>;
}

// ---------------------------------------------------------------------------
// §2 n8n → GoodJob 回调契约（仅设计，未挂载）
// ---------------------------------------------------------------------------

export type N8nCallbackEventType =
  | "execution.started"
  | "execution.succeeded"
  | "execution.failed"
  | "execution.canceled"
  | "execution.crashed"
  | "node.result"
  | "cost.usage"
  | "outbound.request";

/** 回调信封（29 号 §2.2 草案；Zod 收敛属实现任务） */
export interface N8nCallbackEnvelope {
  schemaVersion: "v1";
  /** n8n 侧一次性事件 ID，幂等键要素（Q4 待定；缺失时的兜底派生规则见 29 号 §2.3） */
  eventId: string;
  workflowRunId: N8nWorkflowRunId;
  /** 首个回调允许缺省（延迟回填，29 号 §4.3） */
  n8nExecutionId?: string;
  workflowCode: N8nWorkflowCode;
  eventType: N8nCallbackEventType;
  occurredAt: string;
  attempt: number;
  payload: Record<string, unknown>;
  /** n8n 工作流内模型调用 usage 回传，字段定义属 T16（24 号 §6.1 约束 3） */
  costUsage?: Record<string, unknown>;
}

export type N8nCallbackOutcome =
  | { status: 200; replayed: boolean }
  | { status: 202; approvalPending: true }
  | { status: 401 | 404 | 410 | 422 | 503; errorCode: N8nAdapterErrorCode };

// ---------------------------------------------------------------------------
// §3 回调签名校验（复用 integration-credential-vault.ts 密钥派生思路）
// ---------------------------------------------------------------------------

/** 签名头格式：`t=<unix秒>, v1=<hex hmac-sha256>`，签名串 `${t}.${nonce}.${rawBody}` */
export interface N8nCallbackSignatureHeader {
  timestampSeconds: number;
  version: "v1";
  signatureHex: string;
}

export interface N8nCallbackVerifyInput {
  rawBody: Buffer;
  signatureHeader: string;
  nonce: string;
  /** 由 N8N_CALLBACK_SIGNING_KEY 经 vault 同源派生（29 号 §3.1），实现任务负责派生函数 */
  derivedSecret: string;
  nowMs?: number;
  /** 默认 300s（对齐 integration-webhook.ts 缺省容差） */
  toleranceSeconds?: number;
}

export interface N8nCallbackVerifyResult {
  timestampSeconds: number;
  payloadHashHex: string;
}

// ---------------------------------------------------------------------------
// §4 双向关联 ID 与存储建议（字段建议；建表需另行设计评审，本任务不建表）
// ---------------------------------------------------------------------------

export type N8nLinkDispatchStatus =
  | "registered"
  | "dispatched"
  | "awaiting_execution_id"
  | "dispatch_failed"
  | "terminal";

export interface N8nEngineLinkRecord {
  id: string;
  workflowRunId: N8nWorkflowRunId;
  n8nExecutionId: string | null;
  n8nWorkflowId: string;
  workflowCode: N8nWorkflowCode;
  missionId: string | null;
  /** 为 M-9 opc_agent_task 预留（29 号 §4.1），当前可空 */
  agentTaskId: string | null;
  triggerActorId: string;
  /** 观测镜像字段：非权威，仅供 Monitor/前端区分展示（29 号 §5.2 规则 1） */
  observedN8nStatus: N8nExecutionStatus | "stale" | null;
  observedAt: string | null;
  lastEventType: N8nCallbackEventType | null;
  lastEventAt: string | null;
  dispatchStatus: N8nLinkDispatchStatus;
  /** 指向成本事件（T16；约束 3） */
  costUsageRef: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 双向查询路径（29 号 §4.3）：GoodJob→n8n 按 mission/agentTask 索引；n8n→GoodJob 按 workflowRunId/executionId */
export type N8nLinkLookupKey =
  | { kind: "byMissionId"; missionId: string }
  | { kind: "byAgentTaskId"; agentTaskId: string }
  | { kind: "byWorkflowRunId"; workflowRunId: N8nWorkflowRunId }
  | { kind: "byN8nExecutionId"; n8nExecutionId: string };

// ---------------------------------------------------------------------------
// §5 状态权威与冲突处理（24 号 §6.1 约束 2 落地）
// ---------------------------------------------------------------------------

/** 适配层允许写入的镜像事件；任何事件都不得直接改写 Mission/Step 权威状态 */
export interface N8nObservedStatusEvent {
  workflowRunId: N8nWorkflowRunId;
  n8nExecutionId: string | null;
  observedN8nStatus: N8nExecutionStatus | "stale";
  occurredAt: string;
  /** Mission/Step 侧语义提示（供 Supervisor 感知），非状态写入 */
  hint: "notify" | "result_ready" | "failure_notice" | "canceled_notice" | "stale_detected" | null;
}

/** 冲突事件：语义矛盾时冻结镜像更新、保留双方原始值，交 T15 Monitor 对账（29 号 §5.2 规则 2） */
export interface N8nStatusConflictRecord {
  workflowRunId: N8nWorkflowRunId;
  n8nObservedValue: N8nExecutionStatus;
  goodJobObservedValue: string;
  detectedAt: string;
  resolution: "pending_reconciliation" | "resolved";
  resolvedBy?: string;
}

// ---------------------------------------------------------------------------
// §6 R6 权限审批强制点（回调处理管线风险分级草案）
// ---------------------------------------------------------------------------

export type N8nCallbackRiskTier = "low_risk" | "high_risk";

export type N8nApprovalHookKind =
  /** Run 级 awaiting_confirmation / askUser 审批事件（ai-agent.ts:1505 形态） */
  | "mission_confirmation"
  /** AgentTrigger 规则 approval 模式（types.ts:137） */
  | "trigger_approval"
  /** 业务单据 submit-approval 流（iam approval-*） */
  | "document_approval";

export interface N8nCallbackRiskAssessment {
  tier: N8nCallbackRiskTier;
  /** 高风险动作必须转入的既有审批挂点（不得新建第四条审批通道，29 号 §6） */
  approvalHook: N8nApprovalHookKind | null;
  /** 回调信封中的任何 approval/confirmed 字段一律忽略（防伪造）；此字段仅供审计对照 */
  envelopeApprovalClaimIgnored: boolean;
}

// ---------------------------------------------------------------------------
// §7 对外发送唯一出口接口位（Z4 / 24 号 §6.1 约束 4——目标态，不实现）
// ---------------------------------------------------------------------------

/**
 * 目标态接口位：三入口治理（sendOutboundEmail / dispatchOutboundEmail /
 * sendProspectBatchEmail）完成前「对外发送归 GoodJob 唯一出口」属目标态，
 * 本任务不实现邮件发送调用；过渡期 outbound.request 一律 503
 * N8N_OUTBOUND_NOT_AVAILABLE（29 号 §7）。
 */
export interface N8nOutboundEmailRequest {
  workflowRunId: N8nWorkflowRunId;
  initiator: N8nInitiator;
  to: string;
  subject: string;
  bodyKind: "text" | "html";
  body: string;
}

export interface N8nOutboundNotificationRequest {
  workflowRunId: N8nWorkflowRunId;
  initiator: N8nInitiator;
  channel: "wecom";
  message: string;
}

export interface N8nOutboundReceipt {
  workflowRunId: N8nWorkflowRunId;
  accepted: boolean;
  /** 回执/回执引用（统一出口治理完成后由其定义） */
  receiptRef: string | null;
}

export interface N8nOutboundGateway {
  requestOutboundEmail(request: N8nOutboundEmailRequest): Promise<N8nOutboundReceipt>;
  requestOutboundNotification(request: N8nOutboundNotificationRequest): Promise<N8nOutboundReceipt>;
}
