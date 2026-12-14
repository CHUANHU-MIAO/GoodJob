/**
 * OPC 控制台路由（金方砖 AI OPC · 阶段 4 开通：把 T10/T13/T14/T15 后端能力变成可用界面）。
 *
 * 端点全部挂 requireAuth（用户身份；引擎回调已由 n8n-adapter-routes.ts 单独承担）：
 * - Agent 岗位登记（T10）：/api/opc/positions*（写操作要求 agent.manage，读要求 agent.use，
 *   与 agent-registry.ts 服务层闸门一致，路由层不重复实现、只做透传）；
 * - Agent 派单（T14）：/api/opc/dispatches*（派单要求 agent.use，重试/转人工由服务层闸）；
 * - 统一观测（T15）：/api/opc/monitor/*（三键视图 / 健康摘要 / n8n 观测镜像 / Mission 终态回调
 *   接收 / 对账裁决）；
 * - 成本观测（T16 只读引用）：/api/opc/cost-observation。
 *
 * 存储解析（与 createMysqlStore 共享池，getMysqlPool()）：MySQL 持久化模式下三个 opc store
 * 走真实 MySQL 实现（36 号已建 opc_* 表）；内存模式走 memory 实现。解析按请求惰性执行
 * （路由注册早于 startServer 建池）。
 *
 * Mission 工厂/状态读取器注入（不修改 ai-agent.ts）：
 * - 派单工厂 = createAgentPlan 包装（R4/A-5）；
 * - Mission 权威状态读取器 = getAgentRun 只读透传（约束 2：GoodJob 权威）。
 */
import type { Express } from "express";
import { type Request, type Response } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { requireAuth } from "../auth.js";
import { createAgentPlan, getAgentRun } from "../ai-agent.js";
import { getStore } from "../store.js";
import { getMysqlPool } from "../mysql-store.js";
import { asyncRoute } from "../server-core.js";
import { createN8nApiClient } from "../opc/n8n-api-client.js";
import { readN8nAdapterConfig, resolveN8nLinkStore } from "../opc/n8n-adapter.js";
import type { SessionUser } from "../types.js";
import {
  createMemoryOpcAgentRegistryStore,
  createMysqlOpcAgentRegistryStore,
  createOpcAgentPosition,
  deleteOpcAgentPosition,
  getOpcAgentPosition,
  listOpcAgentPositionConfigVersions,
  listOpcAgentPositions,
  planOpcAgentDispatch,
  resolveOpcAgentPositionCapabilities,
  setOpcAgentPositionStatus,
  updateOpcAgentPosition,
  type OpcAgentRegistryStore
} from "../opc/agent-registry.js";
import {
  createMemoryOpcSupervisorStore,
  createMysqlOpcSupervisorStore,
  dispatchOpcAgentTask,
  escalateOpcSupervisorDispatch,
  listOpcSupervisorAuditTrail,
  listOpcSupervisorDispatches,
  listOpcSupervisorEscalations,
  reportOpcSupervisorMissionFailure,
  resolveOpcSupervisorEscalation,
  retryOpcSupervisorDispatch,
  type OpcSupervisorMissionFactory
} from "../opc/agent-supervisor.js";
import {
  applyOpcMonitorN8nObservation,
  createMemoryOpcMonitorStore,
  createMysqlOpcMonitorStore,
  getOpcMonitorCostObservation,
  getOpcMonitorHealthSummary,
  getOpcMonitorRunViewByAgentTaskId,
  getOpcMonitorRunViewByMissionId,
  getOpcMonitorRunViewByWorkflowRunId,
  receiveOpcMonitorMissionTerminal,
  recordOpcMonitorN8nCostUsage,
  resolveOpcMonitorReconciliation,
  type OpcMonitorMissionStateReader
} from "../opc/agent-monitor.js";
import type { CrmStore } from "../store.js";

// ---------------------------------------------------------------------------
// 存储解析（惰性；pool 为 null 时全部走 memory 实现）
// ---------------------------------------------------------------------------

function resolveRegistryStore(): OpcAgentRegistryStore {
  const pool = getMysqlPool();
  return pool
    ? createMysqlOpcAgentRegistryStore(pool, getStore())
    : createMemoryOpcAgentRegistryStore();
}

function resolveSupervisorStore() {
  const pool = getMysqlPool();
  return pool ? createMysqlOpcSupervisorStore(pool) : createMemoryOpcSupervisorStore();
}

function resolveMonitorStore() {
  const pool = getMysqlPool();
  return pool ? createMysqlOpcMonitorStore(pool) : createMemoryOpcMonitorStore();
}

/** Mission 创建工厂：包装既有内核 createAgentPlan（不改 ai-agent.ts；R4/A-5）。 */
function missionFactory(): OpcSupervisorMissionFactory {
  return async (actor, goal, context) => {
    const run = await createAgentPlan(getStore(), actor, goal, {
      conversationId: context.conversationId,
      automationPolicy: context.automationPolicy
    });
    return { id: run.id };
  };
}

/** Mission 权威状态只读读取器（GoodJob 侧；约束 2，只读透传不覆盖）。 */
function missionStateReader(actor: SessionUser): OpcMonitorMissionStateReader {
  return (missionRunId) => {
    try {
      const run = getAgentRun(getStore(), missionRunId, actor);
      return run ? { status: run.status, updatedAt: run.updatedAt } : null;
    } catch {
      return null;
    }
  };
}

// ---------------------------------------------------------------------------
// 错误映射（服务层抛中文错误；路由层翻译为 HTTP 语义）
// ---------------------------------------------------------------------------

function opcFail(res: Response, error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  if (error instanceof z.ZodError) {
    res.status(400).json({ message: "参数格式错误", issues: error.issues });
    return;
  }
  if (/不存在或无权访问|不存在/.test(message)) {
    res.status(404).json({ message });
    return;
  }
  // 显式 status 优先（403/503 等由抛出方精确指定；修跨团队 403 误报 500 的历史缺口）
  const explicitStatus = (error as { status?: unknown }).status;
  if (typeof explicitStatus === "number" && explicitStatus >= 400 && explicitStatus < 500) {
    res.status(explicitStatus).json({ message });
    return;
  }
  if (/需要 .*权限|权限不足|无权|仅派单人|仅指定处置人|仅具备|agent\.manage|agent\.use/.test(message)) {
    res.status(403).json({ message });
    return;
  }
  if (/不能|无法|已达上限|不接受|无需|不能重复|已存在|终态|归档|重试耗尽|已转人工/.test(message)) {
    res.status(409).json({ message });
    return;
  }
  if (process.env.NODE_ENV !== "test") console.error("[opc-route]", error);
  res.status(500).json({ message: "OPC 服务处理失败" });
}

/** 团队越权守卫：观测写入类输入自带 teamId，必须与操作者一致（超管放行）。 */
function assertTeamScope(actor: SessionUser, teamId: string) {
  if (actor.teamId !== teamId && actor.role !== "super_admin") {
    throw Object.assign(new Error("不允许跨团队写入观测数据"), { status: 403 });
  }
}

// ---------------------------------------------------------------------------
// 路由注册
// ---------------------------------------------------------------------------

export function registerOpcRoutes(app: Express): void {
  const actor = (req: Request) => req.user as SessionUser;

  // ---- T10 Agent 岗位登记 ----

  app.get("/api/opc/positions", requireAuth, asyncRoute(async (req, res) => {
    const positions = await listOpcAgentPositions(resolveRegistryStore(), actor(req));
    res.json({ positions });
  }));

  app.post("/api/opc/positions", requireAuth, asyncRoute(async (req, res) => {
    try {
      const position = await createOpcAgentPosition(resolveRegistryStore(), actor(req), req.body);
      res.status(201).json({ position });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/positions/:id", requireAuth, asyncRoute(async (req, res) => {
    try {
      const position = await getOpcAgentPosition(resolveRegistryStore(), actor(req), req.params.id!);
      res.json({ position });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/positions/:id/capabilities", requireAuth, asyncRoute(async (req, res) => {
    try {
      const envelope = await resolveOpcAgentPositionCapabilities(
        resolveRegistryStore(), actor(req), req.params.id!
      );
      res.json({ envelope });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/positions/:id/versions", requireAuth, asyncRoute(async (req, res) => {
    try {
      const versions = await listOpcAgentPositionConfigVersions(resolveRegistryStore(), actor(req), req.params.id!);
      res.json({ versions });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/positions/:id/dispatch-plan", requireAuth, asyncRoute(async (req, res) => {
    try {
      const goal = String((req.query.goal as string) || "").trim();
      const plan = await planOpcAgentDispatch(resolveRegistryStore(), actor(req), req.params.id!, { goal });
      res.json({ plan });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.patch("/api/opc/positions/:id", requireAuth, asyncRoute(async (req, res) => {
    try {
      const position = await updateOpcAgentPosition(resolveRegistryStore(), actor(req), req.params.id!, req.body);
      res.json({ position });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/positions/:id/status", requireAuth, asyncRoute(async (req, res) => {
    try {
      const input = z.object({ status: z.enum(["active", "paused", "archived"]) }).strict().parse(req.body);
      const position = await setOpcAgentPositionStatus(resolveRegistryStore(), actor(req), req.params.id!, input.status);
      res.json({ position });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.delete("/api/opc/positions/:id", requireAuth, asyncRoute(async (req, res) => {
    try {
      const deleted = await deleteOpcAgentPosition(resolveRegistryStore(), actor(req), req.params.id!);
      res.json({ deleted });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  // ---- T14 Agent 派单 ----

  app.post("/api/opc/dispatches", requireAuth, asyncRoute(async (req, res) => {
    try {
      const result = await dispatchOpcAgentTask(
        resolveSupervisorStore(),
        resolveRegistryStore(),
        actor(req),
        req.body,
        missionFactory()
      );
      res.status(result.duplicate ? 200 : 201).json(result);
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/dispatches", requireAuth, asyncRoute(async (req, res) => {
    try {
      const dispatches = await listOpcSupervisorDispatches(resolveSupervisorStore(), actor(req));
      res.json({ dispatches });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/audit", requireAuth, asyncRoute(async (req, res) => {
    try {
      const taskKey = String(req.query.taskKey || "");
      const events = await listOpcSupervisorAuditTrail(resolveSupervisorStore(), actor(req), taskKey);
      res.json({ events });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/escalations", requireAuth, asyncRoute(async (req, res) => {
    try {
      const escalations = await listOpcSupervisorEscalations(resolveSupervisorStore(), actor(req));
      res.json({ escalations });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/dispatches/:id/retry", requireAuth, asyncRoute(async (req, res) => {
    try {
      const result = await retryOpcSupervisorDispatch(
        resolveSupervisorStore(), resolveRegistryStore(), actor(req), req.params.id!, missionFactory()
      );
      res.json(result);
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/dispatches/:id/escalate", requireAuth, asyncRoute(async (req, res) => {
    try {
      const input = z.object({ reason: z.string().trim().max(500).default("") }).strict().parse(req.body ?? {});
      const escalation = await escalateOpcSupervisorDispatch(
        resolveSupervisorStore(), resolveRegistryStore(), actor(req), req.params.id!, input.reason
      );
      res.status(201).json({ escalation });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/dispatches/:id/report-failure", requireAuth, asyncRoute(async (req, res) => {
    try {
      const input = z.object({ reason: z.string().trim().max(500).default("") }).strict().parse(req.body ?? {});
      const report = await reportOpcSupervisorMissionFailure(
        resolveSupervisorStore(), resolveRegistryStore(), actor(req), req.params.id!, input.reason
      );
      res.json(report);
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/escalations/:id/resolve", requireAuth, asyncRoute(async (req, res) => {
    try {
      const input = z.object({ note: z.string().trim().max(500).default("") }).strict().parse(req.body ?? {});
      const escalation = await resolveOpcSupervisorEscalation(
        resolveSupervisorStore(), actor(req), req.params.id!, input.note
      );
      res.json({ escalation });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  // ---- T15 统一观测 ----

  app.get("/api/opc/monitor/run-view", requireAuth, asyncRoute(async (req, res) => {
    try {
      const monitor = resolveMonitorStore();
      const supervisor = resolveSupervisorStore();
      const user = actor(req);
      const reader = missionStateReader(user);
      const missionId = String(req.query.missionId || "").trim();
      const agentTaskId = String(req.query.agentTaskId || "").trim();
      const workflowRunId = String(req.query.workflowRunId || "").trim();
      if (Number(missionId ? 1 : 0) + (agentTaskId ? 1 : 0) + (workflowRunId ? 1 : 0) !== 1) {
        res.status(400).json({ message: "missionId / agentTaskId / workflowRunId 三选一" });
        return;
      }
      const view = missionId
        ? await getOpcMonitorRunViewByMissionId(monitor, supervisor, user, missionId, reader)
        : agentTaskId
          ? await getOpcMonitorRunViewByAgentTaskId(monitor, supervisor, user, agentTaskId, reader)
          : await getOpcMonitorRunViewByWorkflowRunId(monitor, supervisor, user, workflowRunId, reader);
      res.json({ view });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/monitor/health", requireAuth, asyncRoute(async (req, res) => {
    try {
      const summary = await getOpcMonitorHealthSummary(resolveMonitorStore(), resolveSupervisorStore(), actor(req));
      res.json({ summary });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/monitor/n8n-observation", requireAuth, asyncRoute(async (req, res) => {
    try {
      const input = (req.body ?? {}) as Record<string, unknown>;
      assertTeamScope(actor(req), String(input.teamId || ""));
      const result = await applyOpcMonitorN8nObservation(resolveMonitorStore(), input);
      res.status(201).json(result);
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/monitor/mission-terminal", requireAuth, asyncRoute(async (req, res) => {
    try {
      const result = await receiveOpcMonitorMissionTerminal(
        resolveMonitorStore(), resolveSupervisorStore(), resolveRegistryStore(), actor(req), req.body
      );
      res.status(201).json(result);
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/monitor/n8n-cost-usage", requireAuth, asyncRoute(async (req, res) => {
    try {
      const input = (req.body ?? {}) as Record<string, unknown>;
      assertTeamScope(actor(req), String(input.teamId || ""));
      const result = await recordOpcMonitorN8nCostUsage(resolveMonitorStore(), input);
      res.status(201).json(result);
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.post("/api/opc/monitor/reconciliation/:id/resolve", requireAuth, asyncRoute(async (req, res) => {
    try {
      const input = z.object({ note: z.string().trim().max(500).default("") }).strict().parse(req.body ?? {});
      const entry = await resolveOpcMonitorReconciliation(
        resolveMonitorStore(), actor(req), req.params.id!, input.note
      );
      res.json({ entry });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  // ---- T16 成本观测（只读引用 agentUsageLedgerFeed）----

  app.get("/api/opc/cost-observation", requireAuth, asyncRoute(async (req, res) => {
    try {
      const store: CrmStore = getStore();
      const runId = String(req.query.runId || "").trim() || undefined;
      const sinceIso = String(req.query.sinceIso || "").trim() || undefined;
      const observation = getOpcMonitorCostObservation(store, actor(req), { runId, sinceIso });
      res.json(observation);
    } catch (error) {
      opcFail(res, error);
    }
  }));

  // ---- T13 n8n 工作流触发（GoodJob → n8n 出站；回程由 n8n-adapter-routes.ts /api/n8n/callbacks 承担）----

  app.post("/api/opc/n8n/trigger", requireAuth, asyncRoute(async (req, res) => {
    try {
      const input = z.object({
        /** n8n Webhook 路径（生产工作流 path）；仅允许 URL 安全字符 */
        workflowCode: z.string().trim().min(1).max(160).regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/u, "workflowCode 仅允许字母数字与 . _ : -"),
        payload: z.record(z.unknown()).default({}),
        /** 可选关联既有 Mission（分派 missionRunId），便于观测视图聚合 */
        missionRunId: z.string().trim().max(130).default(""),
        agentTaskId: z.string().trim().max(130).default("")
      }).strict().parse(req.body ?? {});
      const config = readN8nAdapterConfig();
      if (!config.enabled || !config.baseUrl) {
        throw Object.assign(
          new Error("n8n 适配器未启用：需 N8N_ADAPTER_ENABLED=true 且 N8N_BASE_URL 已配置"),
          { status: 503 }
        );
      }
      const user = actor(req);
      const store = await resolveN8nLinkStore();
      const client = createN8nApiClient(config, { store });
      const workflowRunId = `opwr_${randomUUID()}`;
      const result = await client.triggerWorkflow({
        workflowCode: input.workflowCode,
        workflowRunId,
        initiator: { kind: "manual", actorId: user.id },
        payload: input.payload,
        idempotencyKey: workflowRunId
      });
      const link = await store.createLink({
        teamId: user.teamId,
        workflowRunId,
        workflowCode: input.workflowCode,
        missionRunId: input.missionRunId || null,
        agentTaskId: input.agentTaskId || null,
        triggerActorId: user.id,
        dispatchStatus: "awaiting_execution_id"
      });
      res.json({ workflowRunId: result.workflowRunId, acceptedAt: result.acceptedAt, link });
    } catch (error) {
      opcFail(res, error);
    }
  }));

  app.get("/api/opc/n8n/link/:workflowRunId", requireAuth, asyncRoute(async (req, res) => {
    try {
      const store = await resolveN8nLinkStore();
      const link = await store.findByWorkflowRunId(String(req.params.workflowRunId || ""));
      if (!link || (link.teamId !== actor(req).teamId && actor(req).role !== "super_admin")) {
        throw new Error("工作流运行记录不存在或无权访问");
      }
      res.json({ link });
    } catch (error) {
      opcFail(res, error);
    }
  }));
}
