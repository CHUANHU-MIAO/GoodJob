/**
 * OPC 控制台（金方砖 AI OPC · 阶段 4 开通：T10 岗位登记 / T14 Agent 派单 / T15 统一观测）。
 *
 * 数据源：/api/opc/*（routes/opc.ts；服务层闸门在 agent-registry / agent-supervisor / agent-monitor）。
 * 展示口径遵守约束 2：GoodJob 侧状态为权威；n8n 观测镜像只作展示并标注「镜像」。
 */
import { api, toast } from "./ui";
import { escapeHtml, qs } from "./shared";
import { hasIamCapability } from "./auth";

type Position = {
  id: string; code: string; name: string; description: string; teamId: string; ownerId: string;
  status: "draft" | "active" | "paused" | "archived"; currentVersion: number;
  capabilities: { modelRefs: Array<{ ref: string; purpose: string }>; toolRefs: string[]; skillRefs: string[]; knowledgeRefs: string[]; permissionCodes: string[] };
  config: { goalTemplate: string; maxConcurrentMissions: number; requireApprovalForExternalWrite: boolean; escalationUserId: string; notes: string };
  createdAt: string; updatedAt: string;
};
type Dispatch = {
  id: string; taskKey: string; teamId: string; requestedBy: string; positionId: string; positionCode: string;
  goal: string; missionRunId: string; conversationId: string; status: string;
  attemptCount: number; maxAttempts: number; updatedAt: string;
};
type Escalation = {
  id: string; dispatchId: string; taskKey: string; teamId: string; positionId: string; missionRunId: string;
  escalationUserId: string; reason: string; status: string; resolvedBy: string; resolvedAt: string; updatedAt: string;
};
type AuditEvent = { id: string; at: string; taskKey: string; dispatchId: string; positionId: string; decision: string; reason: string };
type Health = {
  dispatches: { total: number; inFlight: number; escalated: number; resolved: number; openEscalations: number; escalationRatePercent: number };
  missions: { terminalReported: number; succeeded: number; failed: number; cancelled: number; timeoutUnknown: number; failureRatePercent: number };
  workflows: { links: number; inFlight: number; failed: number; stale: number; frozen: number; pendingReconciliation: number };
  events: { total: number };
};

const STATUS_LABEL: Record<string, string> = {
  draft: "草稿", active: "在岗", paused: "暂停", archived: "已归档",
  dispatched: "执行中", retrying: "重试中", escalated: "已转人工", resolved: "已完成"
};

function canManage() {
  return hasIamCapability("agent.manage");
}

function canDispatch() {
  return hasIamCapability("agent.use");
}

function statusBadge(status: string) {
  const tone = status === "active" || status === "dispatched" || status === "succeeded"
    ? "green"
    : status === "escalated" || status === "failed" || status === "archived"
      ? "red"
      : status === "retrying" || status === "paused" || status === "timeout_unknown"
        ? "amber"
        : "gray";
  return `<span class="badge ${tone}">${escapeHtml(STATUS_LABEL[status] || status)}</span>`;
}

// ---------------------------------------------------------------------------
// 渲染
// ---------------------------------------------------------------------------

function renderHealth(summary: Health | null) {
  const node = qs<HTMLElement>("#opcHealthCards");
  if (!node) return;
  if (!summary) {
    node.innerHTML = `<div class="agent-empty">等待健康摘要数据</div>`;
    return;
  }
  const card = (label: string, value: string | number, hint = "") =>
    `<div class="opc-health-card"><b>${escapeHtml(String(value))}</b><span>${escapeHtml(label)}</span>${hint ? `<small>${escapeHtml(hint)}</small>` : ""}</div>`;
  node.innerHTML = [
    card("在途分派", summary.dispatches.inFlight, `累计 ${summary.dispatches.total}`),
    card("转人工", summary.dispatches.escalated, `待处置 ${summary.dispatches.openEscalations}`),
    card("Mission 成功", summary.missions.succeeded, `失败率 ${summary.missions.failureRatePercent}%`),
    card("n8n 镜像", summary.workflows.links, `冲突待对账 ${summary.workflows.pendingReconciliation}`),
    card("事件日志", summary.events.total)
  ].join("");
}

function renderPositions(positions: Position[]) {
  const node = qs<HTMLElement>("#opcPositionList");
  if (!node) return;
  if (!positions.length) {
    node.innerHTML = `<div class="agent-empty">暂无 Agent 岗位，先用下方表单登记一个岗位</div>`;
    return;
  }
  node.innerHTML = positions.map((position) => `<div class="opc-position" data-id="${escapeHtml(position.id)}">
    <div class="opc-position-head">
      <b>${escapeHtml(position.name)}</b>
      <code>${escapeHtml(position.code)}</code>
      ${statusBadge(position.status)}
      <small>v${position.currentVersion} · 并发 ${position.config.maxConcurrentMissions} · ${position.config.requireApprovalForExternalWrite ? "外写需审批" : "外写直行"}</small>
    </div>
    <div class="opc-position-body">
      <span>技能：${escapeHtml(position.capabilities.skillRefs.join("、") || "—")}</span>
      <span>工具：${escapeHtml(position.capabilities.toolRefs.join("、") || "—")}</span>
      <span>权限码：${escapeHtml(position.capabilities.permissionCodes.join("、") || "—")}</span>
      <span>目标模板：${escapeHtml(position.config.goalTemplate || "—")}</span>
    </div>
    <div class="opc-position-actions">
      ${canDispatch() && position.status === "active" ? `<button class="btn" type="button" data-opc-action="pick-position" data-code="${escapeHtml(position.code)}">派单</button>` : ""}
      ${canManage() && ["draft", "paused"].includes(position.status) ? `<button class="btn" type="button" data-opc-action="activate" data-id="${escapeHtml(position.id)}">激活</button>` : ""}
      ${canManage() && position.status === "active" ? `<button class="btn" type="button" data-opc-action="pause" data-id="${escapeHtml(position.id)}">暂停</button>` : ""}
      ${canManage() && ["draft", "active", "paused"].includes(position.status) ? `<button class="btn danger" type="button" data-opc-action="archive" data-id="${escapeHtml(position.id)}">归档</button>` : ""}
    </div>
  </div>`).join("");
}

function renderDispatches(dispatches: Dispatch[]) {
  const node = qs<HTMLElement>("#opcDispatchList");
  if (!node) return;
  if (!dispatches.length) {
    node.innerHTML = `<div class="agent-empty">暂无分派记录</div>`;
    return;
  }
  node.innerHTML = dispatches.map((dispatch) => `<div class="opc-dispatch" data-id="${escapeHtml(dispatch.id)}">
    <div class="opc-position-head">
      <b>${escapeHtml(dispatch.positionCode)}</b>
      ${statusBadge(dispatch.status)}
      <small>attempt ${dispatch.attemptCount}/${dispatch.maxAttempts} · ${escapeHtml(dispatch.taskKey)}</small>
      ${dispatch.missionRunId ? `<small>Mission ${escapeHtml(dispatch.missionRunId)}</small>` : ""}
    </div>
    <div class="opc-position-body"><span>${escapeHtml(dispatch.goal)}</span></div>
    <div class="opc-position-actions">
      ${canDispatch() && ["dispatched", "retrying"].includes(dispatch.status) ? `<button class="btn" type="button" data-opc-action="retry" data-id="${escapeHtml(dispatch.id)}">重试</button>` : ""}
      ${canDispatch() && ["dispatched", "retrying"].includes(dispatch.status) ? `<button class="btn danger" type="button" data-opc-action="escalate" data-id="${escapeHtml(dispatch.id)}">转人工</button>` : ""}
      ${canDispatch() && ["dispatched", "retrying"].includes(dispatch.status) ? `<button class="btn" type="button" data-opc-action="report-failure" data-id="${escapeHtml(dispatch.id)}">上报失败</button>` : ""}
    </div>
  </div>`).join("");
}

function renderEscalations(escalations: Escalation[]) {
  const node = qs<HTMLElement>("#opcEscalationList");
  if (!node) return;
  const open = escalations.filter((item) => item.status === "open");
  if (!escalations.length) {
    node.innerHTML = `<div class="agent-empty">暂无转人工记录</div>`;
    return;
  }
  node.innerHTML = open.length
    ? open.map((item) => `<div class="opc-escalation">
        <div class="opc-position-head">
          ${statusBadge(item.status)}
          <small>${escapeHtml(item.taskKey)} · ${escapeHtml(item.missionRunId || "无 Mission")}</small>
          <small>处置人：${escapeHtml(item.escalationUserId || "待管理员指派")}</small>
        </div>
        <div class="opc-position-body"><span>${escapeHtml(item.reason)}</span></div>
        <div class="opc-position-actions"><button class="btn primary" type="button" data-opc-action="resolve-escalation" data-id="${escapeHtml(item.id)}">标记已处置</button></div>
      </div>`).join("")
    : `<div class="agent-empty">没有待处置的转人工记录（历史 ${escalations.length} 条均已 resolved）</div>`;
}

function renderAudit(events: AuditEvent[]) {
  const node = qs<HTMLElement>("#opcAuditList");
  if (!node) return;
  if (!events.length) {
    node.innerHTML = `<div class="agent-empty">暂无审计事件</div>`;
    return;
  }
  node.innerHTML = events.slice(0, 30).map((event) => `<div class="opc-audit-row">
    <code>${escapeHtml(event.at.replace("T", " ").slice(0, 19))}</code>
    <b>${escapeHtml(event.decision)}</b>
    <span>${escapeHtml(event.reason)}</span>
  </div>`).join("");
}

// ---------------------------------------------------------------------------
// 数据加载
// ---------------------------------------------------------------------------

async function refresh() {
  const [healthResult, positionResult, dispatchResult, escalationResult, auditResult] = await Promise.all([
    api<{ summary: Health }>("/api/opc/monitor/health").catch(() => ({ summary: null })),
    api<{ positions: Position[] }>("/api/opc/positions").catch(() => ({ positions: [] })),
    api<{ dispatches: Dispatch[] }>("/api/opc/dispatches").catch(() => ({ dispatches: [] })),
    api<{ escalations: Escalation[] }>("/api/opc/escalations").catch(() => ({ escalations: [] })),
    api<{ events: AuditEvent[] }>("/api/opc/audit").catch(() => ({ events: [] }))
  ]);
  renderHealth(healthResult.summary);
  renderPositions(positionResult.positions);
  renderDispatches(dispatchResult.dispatches);
  renderEscalations(escalationResult.escalations);
  renderAudit(auditResult.events);
}

function csv(value: string) {
  return value.split(/[，,]/u).map((item) => item.trim()).filter(Boolean);
}

function inputValue(selector: string) {
  return qs<HTMLInputElement>(selector)?.value.trim() || "";
}

async function createPosition() {
  const payload = {
    code: inputValue("#opcPositionCode"),
    name: inputValue("#opcPositionName"),
    description: inputValue("#opcPositionDesc"),
    capabilities: {
      modelRefs: [{ ref: "AGENT_MODEL_ROUTE_PLANNING", purpose: "planning" }],
      toolRefs: csv(inputValue("#opcPositionTools")),
      skillRefs: csv(inputValue("#opcPositionSkills")),
      knowledgeRefs: [],
      permissionCodes: csv(inputValue("#opcPositionPermissions"))
    },
    config: {
      goalTemplate: inputValue("#opcPositionGoalTemplate"),
      maxConcurrentMissions: Number(inputValue("#opcPositionConcurrency") || 1),
      requireApprovalForExternalWrite: true,
      escalationUserId: inputValue("#opcPositionEscalationUser"),
      notes: ""
    }
  };
  await api("/api/opc/positions", { method: "POST", body: JSON.stringify(payload) });
  toast("岗位已登记（草稿）", "success");
  await refresh();
}

async function dispatchTask() {
  const payload = {
    taskKey: inputValue("#opcDispatchTaskKey"),
    goal: inputValue("#opcDispatchGoal"),
    preferredPositionId: inputValue("#opcDispatchPositionId"),
    requirement: {
      skills: csv(inputValue("#opcDispatchSkills")),
      tools: csv(inputValue("#opcDispatchTools")),
      permissionCodes: csv(inputValue("#opcDispatchPermissions"))
    },
    maxAttempts: Number(inputValue("#opcDispatchMaxAttempts") || 2)
  };
  const result = await api<{ duplicate: boolean; dispatch: Dispatch }>("/api/opc/dispatches", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  toast(result.duplicate ? `该 taskKey 已派过单（幂等返回）` : `派单成功：${result.dispatch.positionCode} → Mission ${result.dispatch.missionRunId}`, "success");
  await refresh();
}

// ---------------------------------------------------------------------------
// T13 n8n 工作流触发（GoodJob → n8n 出站；回程由适配层签名回调承担）
// ---------------------------------------------------------------------------

type N8nLink = {
  workflowRunId: string; workflowCode: string; n8nExecutionId: string | null;
  observedN8nStatus: string | null; observedAt: string | null; dispatchStatus: string;
  lastEventType: string | null; missionId: string | null; mirrorFrozen: boolean;
};

const N8N_STATUS_LABEL: Record<string, string> = {
  registered: "已登记", dispatched: "已下发", awaiting_execution_id: "等待执行",
  dispatch_failed: "下发失败", terminal: "已结束",
  new: "新建", running: "运行中", success: "成功", failed: "失败", canceled: "已取消",
  crashed: "崩溃", unknown: "未知", stale: "疑似失联"
};

function renderN8nResult(html: string) {
  const node = qs<HTMLElement>("#opcN8nResult");
  if (node) node.innerHTML = html;
}

async function triggerN8nWorkflow() {
  const workflowCode = inputValue("#opcN8nWorkflowCode");
  let payload: Record<string, unknown> = {};
  const rawPayload = inputValue("#opcN8nPayload");
  if (rawPayload.trim()) {
    try {
      payload = JSON.parse(rawPayload) as Record<string, unknown>;
    } catch {
      toast("payload 不是合法 JSON", "error");
      return;
    }
  }
  const result = await api<{ workflowRunId: string; acceptedAt: string; link: N8nLink }>("/api/opc/n8n/trigger", {
    method: "POST",
    body: JSON.stringify({ workflowCode, payload, missionRunId: inputValue("#opcN8nMissionRunId") })
  });
  const runIdInput = qs<HTMLInputElement>("#opcN8nQueryRunId");
  if (runIdInput) runIdInput.value = result.workflowRunId;
  renderN8nResult(`<div class="agent-empty">已触发 <b>${escapeHtml(result.workflowRunId)}</b>（${escapeHtml(result.acceptedAt)}）。n8n 执行完成后回调将写回镜像，可点「查询运行状态」跟进。</div>`);
  toast("n8n 工作流已触发", "success");
  await refresh();
}

async function queryN8nRun() {
  const workflowRunId = inputValue("#opcN8nQueryRunId");
  if (!workflowRunId) {
    toast("请先填写 workflowRunId 或先触发一次", "info");
    return;
  }
  const { link } = await api<{ link: N8nLink }>(`/api/opc/n8n/link/${encodeURIComponent(workflowRunId)}`);
  const status = link.observedN8nStatus || link.dispatchStatus;
  renderN8nResult(
    `<div class="agent-empty"><b>${escapeHtml(link.workflowRunId)}</b> · 工作流 ${escapeHtml(link.workflowCode)} · `
    + `状态 <b>${escapeHtml(N8N_STATUS_LABEL[status] || status)}</b>`
    + (link.n8nExecutionId ? ` · n8n 执行 #${escapeHtml(link.n8nExecutionId)}` : "")
    + (link.lastEventType ? ` · 最近事件 ${escapeHtml(link.lastEventType)}` : "")
    + (link.observedAt ? ` · 观测于 ${escapeHtml(link.observedAt)}` : "")
    + (link.mirrorFrozen ? ` · <b>镜像已冻结（有冲突待对账）</b>` : "")
    + `</div>`
  );
}

// ---------------------------------------------------------------------------
// 事件绑定（模块内自治，挂一次）
// ---------------------------------------------------------------------------

let eventsInstalled = false;

function installEvents() {
  if (eventsInstalled) return;
  eventsInstalled = true;
  const root = document;

  root.addEventListener("click", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-opc-action]");
    if (!target) return;
    const action = target.dataset.opcAction;
    const id = target.dataset.id || "";
    void (async () => {
      try {
        if (action === "activate" || action === "pause" || action === "archive") {
          const status = action === "activate" ? "active" : action === "pause" ? "paused" : "archived";
          await api(`/api/opc/positions/${id}/status`, { method: "POST", body: JSON.stringify({ status }) });
          toast(status === "archived" ? "岗位已归档" : status === "active" ? "岗位已激活" : "岗位已暂停", "success");
        } else if (action === "pick-position") {
          const code = target.dataset.code || "";
          const input = qs<HTMLInputElement>("#opcDispatchPositionId");
          if (input) input.value = code;
          const goalInput = qs<HTMLInputElement>("#opcDispatchGoal");
          goalInput?.focus();
          toast(`已选择岗位 ${code}，填写目标后派单`, "info");
        } else if (action === "retry") {
          const result = await api<{ action: string; dispatch: Dispatch }>(`/api/opc/dispatches/${id}/retry`, { method: "POST", body: "{}" });
          toast(result.action === "re_dispatched" ? `重试成功：Mission ${result.dispatch.missionRunId}` : result.action === "escalated" ? "重试额度耗尽，已转人工" : "重试未成功，稍后可再试", result.action === "re_dispatched" ? "success" : "error");
        } else if (action === "escalate") {
          await api(`/api/opc/dispatches/${id}/escalate`, { method: "POST", body: JSON.stringify({ reason: "控制台人工转派" }) });
          toast("已转人工", "success");
        } else if (action === "report-failure") {
          const result = await api<{ action: string }>(`/api/opc/dispatches/${id}/report-failure`, { method: "POST", body: JSON.stringify({ reason: "控制台手动上报执行失败" }) });
          toast(result.action === "retry_scheduled" ? "已进入重试队列" : "已转人工", result.action === "retry_scheduled" ? "info" : "success");
        } else if (action === "resolve-escalation") {
          await api(`/api/opc/escalations/${id}/resolve`, { method: "POST", body: JSON.stringify({ note: "控制台人工处置完成" }) });
          toast("转人工记录已处置", "success");
        }
        await refresh();
      } catch (error) {
        toast(error instanceof Error ? error.message : "操作失败", "error");
      }
    })();
  });

  qs<HTMLButtonElement>("#opcCreatePositionButton")?.addEventListener("click", () => {
    void createPosition().catch((error) => toast(error instanceof Error ? error.message : "岗位登记失败", "error"));
  });
  qs<HTMLButtonElement>("#opcDispatchButton")?.addEventListener("click", () => {
    void dispatchTask().catch((error) => toast(error instanceof Error ? error.message : "派单失败", "error"));
  });
  qs<HTMLButtonElement>("#opcN8nTriggerButton")?.addEventListener("click", () => {
    void triggerN8nWorkflow().catch((error) => toast(error instanceof Error ? error.message : "触发失败", "error"));
  });
  qs<HTMLButtonElement>("#opcN8nQueryButton")?.addEventListener("click", () => {
    void queryN8nRun().catch((error) => toast(error instanceof Error ? error.message : "查询失败", "error"));
  });
  qs<HTMLButtonElement>("#opcRefreshButton")?.addEventListener("click", () => {
    void refresh().catch((error) => toast(error instanceof Error ? error.message : "刷新失败", "error"));
  });
}

export async function loadOpcConsole() {
  installEvents();
  const manageNode = qs<HTMLElement>("#opcManageForms");
  if (manageNode) manageNode.hidden = !canManage();
  const dispatchNode = qs<HTMLElement>("#opcDispatchForm");
  if (dispatchNode) dispatchNode.hidden = !canDispatch();
  try {
    await refresh();
  } catch (error) {
    toast(error instanceof Error ? error.message : "OPC 控制台数据加载失败", "error");
  }
}
