/**
 * 受控邮件出口网关（金方砖 AI OPC · 邮件三入口治理）
 *
 * 依据：24 号边界决策记录 §6.1 约束 4（正式条款，冻结 2026-12-14）：
 * n8n 对外邮件/通知必须经 GoodJob 唯一受控出口；必须先治理现有三个邮件发送入口
 * （sendOutboundEmail / dispatchOutboundEmail / sendProspectBatchEmail，
 * server-core.ts）——统一审批、限额、回执、审计、成本归集——再开放适配层调用。
 *
 * 设计（实现策略：保守优先 / 策略管道）：
 * - 三入口底层路径差异较大（直发 SMTP / 幂等派发+台账 / 候选资格复核+派发），
 *   故不强行合并底层，采用「策略管道」：本网关提供 pre-send 检查链 +
 *   post-send 记录链，三入口在各自函数体内委托网关（见 server-core.ts 挂点）。
 * - 默认（OUTBOUND_MAIL_GATEWAY_ENABLED !== "true"）网关完全旁路：
 *   三入口外部签名与行为不变，既有测试全绿；生产行为由配置决定。
 * - 治理能力开启时：单封低风险直发路径不受审批闸门影响（保持现状行为）；
 *   批量/高风险发送（source 命中高风险名单或候选批次入口）必须先取得审批放行。
 *
 * 存储硬约束（11 清单"不提前建表"）：
 * - 不创建任何数据库表/DDL。回执、审计、审批单、限额计数全部用本模块内
 *   memory store（环形上限裁剪）；若后续评审需要持久化，见
 *   docs/goodjob-assessment/31-mail-three-entry-governance.md 字段草案。
 *
 * 禁止事项遵守情况：
 * - 不挂载路由（server.ts 未改动）；不触碰 ai-agent.ts；
 * - 本模块不 import server-core.ts / store.ts（避免循环依赖），纯独立模块。
 * - 成本归集为 T16 Cost Ledger 预留接口位：只做发信量计数，金额换算归 T16。
 */
import { createHash, randomUUID } from "node:crypto";

// ── 类型 ────────────────────────────────────────────────────────────────────

/** 三个受治理的邮件发送入口（server-core.ts 导出函数名） */
export type OutboundMailEntry =
  | "sendOutboundEmail"
  | "dispatchOutboundEmail"
  | "sendProspectBatchEmail";

export type OutboundMailSendStatus = "sent" | "failed" | "queued";

export interface OutboundMailGatewayContext {
  entry: OutboundMailEntry;
  /** 入口内的业务来源标识（dispatchOutboundEmail input.source，如 prospect_batch_send） */
  source?: string;
  ownerId: string;
  teamId: string;
  /** 发件箱地址（发件邮箱池轮换后即为实际使用的邮箱） */
  senderEmail: string;
  recipient: string;
  subject: string;
  /** dispatchOutboundEmail 的幂等 requestId */
  requestId?: string;
}

export interface OutboundMailSendOutcome {
  status: OutboundMailSendStatus;
  messageId?: string;
  error?: string;
}

export interface OutboundMailReceipt {
  id: string;
  at: string;
  entry: OutboundMailEntry;
  source: string;
  ownerId: string;
  teamId: string;
  senderEmail: string;
  to: string;
  subject: string;
  status: OutboundMailSendStatus;
  messageId: string;
  error: string;
  requestId: string;
}

export interface OutboundMailAuditRecord {
  id: string;
  at: string;
  /** 谁 */
  ownerId: string;
  teamId: string;
  /** 通过哪个入口 */
  entry: OutboundMailEntry;
  source: string;
  /** 发给谁 / 发什么 */
  senderEmail: string;
  to: string;
  subject: string;
  requestId: string;
  /** 结果（pre-send 检查结论或发送结果） */
  event: "presend_pass" | "presend_rejected" | "approval_pending" | "sent" | "failed" | "queued";
  detail: string;
  messageId: string;
  approvalId: string;
}

export interface OutboundMailApprovalRequest {
  id: string;
  createdAt: string;
  /** 稳定指纹：同一封内容的重试命中同一张审批单 */
  payloadKey: string;
  entry: OutboundMailEntry;
  source: string;
  ownerId: string;
  teamId: string;
  senderEmail: string;
  to: string;
  subject: string;
  requestId: string;
  status: "pending" | "approved" | "rejected";
  decidedAt: string | null;
  approverId: string;
  reason: string;
}

/** T16 Cost Ledger 接口位：只计发信量，金额换算由 T16 完成 */
export interface OutboundMailCostSnapshot {
  totalSent: number;
  byEntry: Record<string, { sent: number; failed: number; queued: number }>;
  bySender: Record<string, number>;
  note: "T16 Cost Ledger 接口位：发信量计数，金额换算由 T16 完成";
}

export interface OutboundMailGatewaySnapshot {
  enabled: boolean;
  approvals: OutboundMailApprovalRequest[];
  receipts: OutboundMailReceipt[];
  audit: OutboundMailAuditRecord[];
  cost: OutboundMailCostSnapshot;
  limits: { mailboxHourlyLimit: number; tenantHourlyLimit: number; windowMinutes: number };
}

const RECEIPT_CAP = 5000;
const AUDIT_CAP = 5000;
const APPROVAL_CAP = 2000;

// ── Memory store ────────────────────────────────────────────────────────────

const state = {
  receipts: [] as OutboundMailReceipt[],
  audit: [] as OutboundMailAuditRecord[],
  approvals: [] as OutboundMailApprovalRequest[]
};

// 测试替身：默认关闭网关，测试用 setOutboundMailGatewayForTest 开启
let gatewayTestEnabled = false;

function resetMemory() {
  state.receipts.length = 0;
  state.audit.length = 0;
  state.approvals.length = 0;
  costState.totalSent = 0;
  for (const key of Object.keys(costState.bySender)) delete costState.bySender[key];
  for (const key of Object.keys(costState.byEntry)) delete costState.byEntry[key];
  gatewayTestEnabled = false;
}

// ── 配置（调用时读环境变量，生产行为由配置决定） ────────────────────────────

function positiveEnvironmentNumber(name: string, fallback: number) {
  const parsed = Number(process.env[name]);
  return Number.isFinite(parsed) && parsed > 0 ? Math.floor(parsed) : fallback;
}

function listEnvironment(name: string, fallback: string) {
  return (process.env[name] || fallback)
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean);
}

export interface OutboundMailGatewaySettings {
  enabled: boolean;
  /** 批量/高风险来源名单（dispatchOutboundEmail input.source 值） */
  highRiskSources: string[];
  mailboxHourlyLimit: number;
  tenantHourlyLimit: number;
  windowMinutes: number;
}

export function outboundMailGatewaySettings(): OutboundMailGatewaySettings {
  return {
    enabled: process.env.OUTBOUND_MAIL_GATEWAY_ENABLED === "true" || gatewayTestEnabled,
    highRiskSources: listEnvironment(
      "OUTBOUND_MAIL_GATEWAY_HIGH_RISK_SOURCES",
      "prospect_batch_send,lead_batch_send,development_email_send,agent_send"
    ),
    mailboxHourlyLimit: positiveEnvironmentNumber("OUTBOUND_MAIL_GATEWAY_MAILBOX_HOURLY_LIMIT", 200),
    tenantHourlyLimit: positiveEnvironmentNumber("OUTBOUND_MAIL_GATEWAY_TENANT_HOURLY_LIMIT", 2000),
    windowMinutes: positiveEnvironmentNumber("OUTBOUND_MAIL_GATEWAY_WINDOW_MINUTES", 60)
  };
}

/** 测试替身：开启网关治理（与既有 *ForTest 模式一致，仅测试环境可用） */
export function setOutboundMailGatewayForTest(enabled: boolean) {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("邮件出口网关测试开关只能在测试环境使用");
  }
  gatewayTestEnabled = enabled;
}

export function resetOutboundMailGatewayForTest() {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("邮件出口网关测试重置只能在测试环境使用");
  }
  resetMemory();
}

// ── 内部工具 ────────────────────────────────────────────────────────────────

function nowIso() {
  return new Date().toISOString();
}

function trim255(value: string | undefined) {
  return String(value || "").slice(0, 255);
}

/** 稳定指纹：同一封内容的重试命中同一张审批单（requestId 参与区分幂等重试） */
function approvalPayloadKey(context: OutboundMailGatewayContext) {
  return createHash("sha256").update(JSON.stringify({
    ownerId: context.ownerId,
    entry: context.entry,
    source: context.source || "",
    to: context.recipient.trim().toLowerCase(),
    subject: context.subject,
    requestId: context.requestId || ""
  })).digest("hex");
}

function recordAudit(record: Omit<OutboundMailAuditRecord, "id" | "at">, at = nowIso()) {
  const full: OutboundMailAuditRecord = { ...record, id: `oma_${randomUUID()}`, at };
  state.audit.unshift(full);
  if (state.audit.length > AUDIT_CAP) state.audit.length = AUDIT_CAP;
  return full;
}

function recordReceipt(record: Omit<OutboundMailReceipt, "id" | "at">, at = nowIso()) {
  const full: OutboundMailReceipt = { ...record, id: `omr_${randomUUID()}`, at };
  state.receipts.unshift(full);
  if (state.receipts.length > RECEIPT_CAP) state.receipts.length = RECEIPT_CAP;
  return full;
}

function rejectionMessage(detail: string) {
  // 「发信保护：」前缀复用 outboundEmailError 的透传白名单，路由层无需改动即可原样返回给前端
  return `发信保护：${detail}`;
}

function classifyRisk(context: OutboundMailGatewayContext, settings: OutboundMailGatewaySettings) {
  const source = (context.source || "").trim().toLowerCase();
  if (context.entry === "sendProspectBatchEmail") return "high" as const;
  if (source && settings.highRiskSources.includes(source)) return "high" as const;
  return "low" as const;
}

// ── 审批闸门 ────────────────────────────────────────────────────────────────

export interface OutboundMailApprovalDecisionInput {
  approvalId: string;
  decision: "approved" | "rejected";
  approverId: string;
  reason?: string;
}

/**
 * 审批挂点（memory 版）：批量/高风险发送先取得放行，再进发送链路。
 * 当前为独立 memory 审批单；与既有 IAM 三层审批流（iam/approval-service.ts，
 * /api/v1/approval-workflows|instances|tasks）的对接属后续评审事项（见 31 号 open questions），
 * 对接后本函数由审批流 resolve 回调调用，接口形状保持不变。
 */
export function recordOutboundMailApprovalDecision(input: OutboundMailApprovalDecisionInput) {
  const request = state.approvals.find((item) => item.id === input.approvalId);
  if (!request) throw new Error(`发信审批单不存在：${input.approvalId}`);
  if (request.status !== "pending") throw new Error(`发信审批单已处理：${input.approvalId}`);
  request.status = input.decision;
  request.decidedAt = nowIso();
  request.approverId = trim255(input.approverId);
  request.reason = trim255(input.reason);
  recordAudit({
    ownerId: request.ownerId,
    teamId: request.teamId,
    entry: request.entry,
    source: request.source,
    senderEmail: request.senderEmail,
    to: request.to,
    subject: request.subject,
    requestId: request.requestId,
    event: "presend_pass",
    detail: `审批单 ${request.id} ${input.decision === "approved" ? "放行" : "驳回"}（审批人 ${request.approverId}）`,
    messageId: "",
    approvalId: request.id
  });
  return request;
}

function approvalGate(context: OutboundMailGatewayContext, settings: OutboundMailGatewaySettings) {
  if (classifyRisk(context, settings) !== "high") return;
  const payloadKey = approvalPayloadKey(context);
  let request = state.approvals.find((item) => item.payloadKey === payloadKey && item.status !== "pending")
    || state.approvals.find((item) => item.payloadKey === payloadKey);
  if (!request) {
    request = {
      id: `omapproval_${randomUUID()}`,
      createdAt: nowIso(),
      payloadKey,
      entry: context.entry,
      source: trim255(context.source),
      ownerId: context.ownerId,
      teamId: context.teamId,
      senderEmail: trim255(context.senderEmail),
      to: trim255(context.recipient),
      subject: trim255(context.subject),
      requestId: trim255(context.requestId),
      status: "pending",
      decidedAt: null,
      approverId: "",
      reason: ""
    };
    state.approvals.unshift(request);
    if (state.approvals.length > APPROVAL_CAP) state.approvals.length = APPROVAL_CAP;
  }
  if (request.status === "approved") return;
  if (request.status === "rejected") {
    recordAudit({
      ownerId: context.ownerId,
      teamId: context.teamId,
      entry: context.entry,
      source: trim255(context.source),
      senderEmail: trim255(context.senderEmail),
      to: trim255(context.recipient),
      subject: trim255(context.subject),
      requestId: trim255(context.requestId),
      event: "presend_rejected",
      detail: `审批单 ${request.id} 已驳回，发送被拒绝`,
      messageId: "",
      approvalId: request.id
    });
    throw new Error(rejectionMessage(`本次发送的审批单 ${request.id} 已被驳回（${request.reason || "未填写原因"}），不能重试发送`));
  }
  recordAudit({
    ownerId: context.ownerId,
    teamId: context.teamId,
    entry: context.entry,
    source: trim255(context.source),
    senderEmail: trim255(context.senderEmail),
    to: trim255(context.recipient),
    subject: trim255(context.subject),
    requestId: trim255(context.requestId),
    event: "approval_pending",
    detail: `批量/高风险发送待审批：审批单 ${request.id}`,
    messageId: "",
    approvalId: request.id
  });
  throw new Error(rejectionMessage(`批量/高风险发送需先审批放行（审批单 ${request.id}），审批确认后重试`));
}

// ── 限额（发件箱/租户/时间窗） ──────────────────────────────────────────────

function rateLimitGate(context: OutboundMailGatewayContext, settings: OutboundMailGatewaySettings) {
  const windowStart = Date.now() - settings.windowMinutes * 60_000;
  const sentInWindow = state.receipts.filter((item) =>
    item.status === "sent" && new Date(item.at).getTime() >= windowStart
  );
  const senderEmail = context.senderEmail.trim().toLowerCase();
  const mailboxCount = senderEmail
    ? sentInWindow.filter((item) => item.senderEmail.toLowerCase() === senderEmail).length
    : 0;
  if (mailboxCount >= settings.mailboxHourlyLimit) {
    recordAudit({
      ownerId: context.ownerId,
      teamId: context.teamId,
      entry: context.entry,
      source: trim255(context.source),
      senderEmail: trim255(context.senderEmail),
      to: trim255(context.recipient),
      subject: trim255(context.subject),
      requestId: trim255(context.requestId),
      event: "presend_rejected",
      detail: `发件箱 ${senderEmail} 在 ${settings.windowMinutes} 分钟窗口内已达 ${settings.mailboxHourlyLimit} 封限额`,
      messageId: "",
      approvalId: ""
    });
    throw new Error(rejectionMessage(`发件邮箱 ${senderEmail} 在 ${settings.windowMinutes} 分钟窗口内已达 ${settings.mailboxHourlyLimit} 封发送限额，本次发送被拒绝并留痕`));
  }
  const tenantCount = sentInWindow.filter((item) => item.teamId === context.teamId).length;
  if (tenantCount >= settings.tenantHourlyLimit) {
    recordAudit({
      ownerId: context.ownerId,
      teamId: context.teamId,
      entry: context.entry,
      source: trim255(context.source),
      senderEmail: trim255(context.senderEmail),
      to: trim255(context.recipient),
      subject: trim255(context.subject),
      requestId: trim255(context.requestId),
      event: "presend_rejected",
      detail: `租户 ${context.teamId} 在 ${settings.windowMinutes} 分钟窗口内已达 ${settings.tenantHourlyLimit} 封限额`,
      messageId: "",
      approvalId: ""
    });
    throw new Error(rejectionMessage(`当前租户在 ${settings.windowMinutes} 分钟窗口内已达 ${settings.tenantHourlyLimit} 封发送限额，本次发送被拒绝并留痕`));
  }
}

// ── Pre-send 检查链 ─────────────────────────────────────────────────────────

/**
 * pre-send 检查链：审批闸门 → 限额。治理关闭时完全旁路（不抛错、不留痕）。
 * 拒绝时抛 Error（「发信保护：」前缀，沿用 outboundEmailError 透传白名单）。
 */
export async function outboundMailGatewayPreSend(context: OutboundMailGatewayContext) {
  const settings = outboundMailGatewaySettings();
  if (!settings.enabled) return;
  approvalGate(context, settings);
  rateLimitGate(context, settings);
  recordAudit({
    ownerId: context.ownerId,
    teamId: context.teamId,
    entry: context.entry,
    source: trim255(context.source),
    senderEmail: trim255(context.senderEmail),
    to: trim255(context.recipient),
    subject: trim255(context.subject),
    requestId: trim255(context.requestId),
    event: "presend_pass",
    detail: "pre-send 检查通过（审批 + 限额）",
    messageId: "",
    approvalId: ""
  });
}

// ── Post-send 记录链（回执 + 审计 + 成本） ─────────────────────────────────

/** 派发通道（dispatchOutboundEmail）在台账落 pending 后登记「队列中」回执 */
export function outboundMailGatewayRecordQueued(context: OutboundMailGatewayContext, messageId: string) {
  const settings = outboundMailGatewaySettings();
  if (!settings.enabled) return;
  recordReceipt({
    entry: context.entry,
    source: trim255(context.source),
    ownerId: context.ownerId,
    teamId: context.teamId,
    senderEmail: trim255(context.senderEmail),
    to: trim255(context.recipient),
    subject: trim255(context.subject),
    status: "queued",
    messageId: trim255(messageId),
    error: "",
    requestId: trim255(context.requestId)
  });
  recordAudit({
    ownerId: context.ownerId,
    teamId: context.teamId,
    entry: context.entry,
    source: trim255(context.source),
    senderEmail: trim255(context.senderEmail),
    to: trim255(context.recipient),
    subject: trim255(context.subject),
    requestId: trim255(context.requestId),
    event: "queued",
    detail: "派发通道已建立发送台账（pending），等待 SMTP 结果",
    messageId: trim255(messageId),
    approvalId: ""
  });
}

/** 发送终态记录：成功/失败回执 + 审计 + 成本计数（只计 sent） */
export function outboundMailGatewayPostSend(context: OutboundMailGatewayContext, outcome: OutboundMailSendOutcome) {
  const settings = outboundMailGatewaySettings();
  if (!settings.enabled) return;
  const status: OutboundMailSendStatus = outcome.status === "queued" ? "queued" : outcome.status;
  recordReceipt({
    entry: context.entry,
    source: trim255(context.source),
    ownerId: context.ownerId,
    teamId: context.teamId,
    senderEmail: trim255(context.senderEmail),
    to: trim255(context.recipient),
    subject: trim255(context.subject),
    status,
    messageId: trim255(outcome.messageId),
    error: trim255(outcome.error),
    requestId: trim255(context.requestId)
  });
  recordAudit({
    ownerId: context.ownerId,
    teamId: context.teamId,
    entry: context.entry,
    source: trim255(context.source),
    senderEmail: trim255(context.senderEmail),
    to: trim255(context.recipient),
    subject: trim255(context.subject),
    requestId: trim255(context.requestId),
    event: status,
    detail: status === "sent"
      ? "发送成功"
      : status === "queued"
        ? "队列中"
        : `发送失败：${trim255(outcome.error)}`,
    messageId: trim255(outcome.messageId),
    approvalId: ""
  });
  if (status === "sent") {
    costState.bySender[context.senderEmail || "(unknown)"] =
      (costState.bySender[context.senderEmail || "(unknown)"] || 0) + 1;
    costState.totalSent += 1;
  }
  // byEntry 记录三种终态计数（供 T16 对账）；金额换算只按 T16 口径处理
  const bucket = costState.byEntry[context.entry] || { sent: 0, failed: 0, queued: 0 };
  bucket[status] += 1;
  costState.byEntry[context.entry] = bucket;
}

// ── 成本归集（T16 Cost Ledger 接口位） ─────────────────────────────────────

const costState = {
  totalSent: 0,
  bySender: {} as Record<string, number>,
  byEntry: {} as Record<string, { sent: number; failed: number; queued: number }>
};

/**
 * T16 Cost Ledger 接口位：返回发信量快照（按入口/发件箱）。
 * 金额换算、与模型调用成本的归并均由 T16 完成，本模块不做任何计价。
 */
export function getOutboundMailCostSnapshot(): OutboundMailCostSnapshot {
  return {
    totalSent: costState.totalSent,
    byEntry: Object.fromEntries(Object.entries(costState.byEntry).map(([key, value]) => [key, { ...value }])),
    bySender: { ...costState.bySender },
    note: "T16 Cost Ledger 接口位：发信量计数，金额换算由 T16 完成"
  };
}

// ── 快照（运维/测试观测） ──────────────────────────────────────────────────

export function getOutboundMailGatewaySnapshot(): OutboundMailGatewaySnapshot {
  const settings = outboundMailGatewaySettings();
  return {
    enabled: settings.enabled,
    approvals: [...state.approvals],
    receipts: [...state.receipts],
    audit: [...state.audit],
    cost: getOutboundMailCostSnapshot(),
    limits: {
      mailboxHourlyLimit: settings.mailboxHourlyLimit,
      tenantHourlyLimit: settings.tenantHourlyLimit,
      windowMinutes: settings.windowMinutes
    }
  };
}
