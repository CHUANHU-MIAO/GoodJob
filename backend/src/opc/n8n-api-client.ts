/**
 * T13 · GoodJob → n8n API client 运行时实现（M-5，2026-12-14）
 *
 * 依据：29 号接口设计 §1（客户端方法签名与错误分类）；37 号 T4 连通性验证（实测 API 形态）。
 *
 * T4 实测事实（本文件据此实现，勿凭记忆改写）：
 * - 公开 API 前缀 `/api/v1/*`，认证头 `X-N8N-API-KEY`；无 key → 401；不存在的 execution → 404。
 * - `GET /api/v1/executions/{id}` 返回**裸对象**（无 `{data}` 包装），字段：
 *   id(string) / finished(bool) / mode / status / retryOf / createdAt / startedAt / stoppedAt / workflowId。
 *   列表端点 `GET /api/v1/executions` 才返回 `{data:[], nextCursor}`。
 * - `POST /api/v1/executions/{id}/stop` 存在；对非 running/waiting 执行返回 409
 *   （"Only running or waiting executions can be stopped"）。
 * - webhook 触发（`POST {baseUrl}/webhook/{path}`）响应为 lastNode 输出，**不含 execution id**
 *   → n8nExecutionId 只能由首个回调或 getExecution 延迟回填（29 号 §4.3）。
 *
 * 约束：
 * - 状态权威在 n8n，本层只读拉取快照，不改写 n8n 侧状态（cancel 除外，且属显式业务动作）。
 * - API key 只从环境变量读取，不落明文配置、不写日志。
 * - 重试策略只做标记（retryable），实际重试由调用方队列承担；重试必须携带同一 workflowRunId。
 */
import type {
  N8nAdapterErrorCode,
  N8nAdapterErrorShape,
  N8nApiClient,
  N8nCancelExecutionRequest,
  N8nCancelExecutionResult,
  N8nExecutionSnapshot,
  N8nTriggerWorkflowRequest,
  N8nTriggerWorkflowResult
} from "./n8n-adapter-types.js";
import { mapN8nApiExecutionStatus, type N8nAdapterConfig, type N8nLinkStore } from "./n8n-adapter.js";

export class N8nAdapterError extends Error implements N8nAdapterErrorShape {
  readonly code: N8nAdapterErrorCode;
  readonly httpStatus: number | null;
  readonly retryable: boolean;
  readonly workflowRunId?: string;

  constructor(shape: N8nAdapterErrorShape) {
    super(shape.message);
    this.name = "N8nAdapterError";
    this.code = shape.code;
    this.httpStatus = shape.httpStatus;
    this.retryable = shape.retryable;
    this.workflowRunId = shape.workflowRunId;
  }
}

/** HTTP 状态 → 错误分类（29 号 §1.4 重试策略表） */
export function classifyN8nHttpStatus(status: number): { code: N8nAdapterErrorCode; retryable: boolean } {
  if (status === 401 || status === 403) return { code: "N8N_AUTH_ERROR", retryable: false };
  if (status === 404) return { code: "N8N_NOT_FOUND", retryable: false };
  if (status === 409) return { code: "N8N_IDEMPOTENCY_CONFLICT", retryable: false };
  if (status === 400 || status === 422) return { code: "N8N_VALIDATION_ERROR", retryable: false };
  if (status === 429) return { code: "N8N_RATE_LIMITED", retryable: true };
  if (status >= 500) return { code: "N8N_SERVER_ERROR", retryable: true };
  return { code: "N8N_UNKNOWN", retryable: false };
}

export interface N8nApiClientDeps {
  /** 可选：用于触发前幂等判重（同一 workflowRunId 已有进行中触发 → 冲突，不重试） */
  store?: N8nLinkStore;
  /** workflowCode → webhook path 映射；缺省时以 workflowCode 作为 path */
  webhookPaths?: Record<string, string>;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

interface RequestOptions {
  method: "GET" | "POST";
  path: string;
  body?: unknown;
  timeoutMs: number;
  authenticated: boolean;
  workflowRunId?: string;
}

async function requestJson(
  config: N8nAdapterConfig,
  deps: N8nApiClientDeps,
  options: RequestOptions
): Promise<{ status: number; payload: unknown }> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs);
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  if (options.authenticated) {
    if (!config.apiKey) {
      throw new N8nAdapterError({
        code: "N8N_AUTH_ERROR",
        message: "n8n API key 未配置",
        httpStatus: null,
        retryable: false,
        workflowRunId: options.workflowRunId
      });
    }
    headers["X-N8N-API-KEY"] = config.apiKey;
  }
  let response: Response;
  try {
    response = await fetchImpl(`${config.baseUrl}${options.path}`, {
      method: options.method,
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      signal: controller.signal
    });
  } catch (error) {
    const aborted = error instanceof Error && (error.name === "AbortError" || /abort/iu.test(error.message));
    throw new N8nAdapterError({
      code: aborted ? "N8N_TIMEOUT" : "N8N_NETWORK_ERROR",
      message: aborted ? "n8n 请求超时" : "n8n 网络不可达",
      httpStatus: null,
      retryable: true,
      workflowRunId: options.workflowRunId
    });
  } finally {
    clearTimeout(timer);
  }

  const text = await response.text().catch(() => "");
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { raw: text.slice(0, 500) };
    }
  }
  if (!response.ok) {
    const { code, retryable } = classifyN8nHttpStatus(response.status);
    const detail =
      payload && typeof payload === "object" && "message" in (payload as Record<string, unknown>)
        ? String((payload as Record<string, unknown>).message)
        : "";
    throw new N8nAdapterError({
      code,
      message: `n8n 响应 ${response.status}${detail ? `：${detail.slice(0, 200)}` : ""}`,
      httpStatus: response.status,
      retryable,
      workflowRunId: options.workflowRunId
    });
  }
  return { status: response.status, payload };
}

/** n8n 详情端点可能返回裸对象或 {data} 包装，两种都兼容 */
function unwrapExecution(payload: unknown): Record<string, unknown> | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as Record<string, unknown>;
  if (record.data && typeof record.data === "object" && !Array.isArray(record.data)) {
    return record.data as Record<string, unknown>;
  }
  return record;
}

export function createN8nApiClient(config: N8nAdapterConfig, deps: N8nApiClientDeps = {}): N8nApiClient {
  const now = deps.now ?? (() => Date.now());

  return {
    async triggerWorkflow(request: N8nTriggerWorkflowRequest): Promise<N8nTriggerWorkflowResult> {
      if (!config.baseUrl) {
        throw new N8nAdapterError({
          code: "N8N_NETWORK_ERROR",
          message: "N8N_BASE_URL 未配置",
          httpStatus: null,
          retryable: false,
          workflowRunId: request.workflowRunId
        });
      }
      // 幂等判重：同一 workflowRunId 已有进行中触发 → 冲突，不重试（29 号 §1.4）
      if (deps.store) {
        const existing = await deps.store.findByWorkflowRunId(request.workflowRunId);
        if (existing && existing.dispatchStatus !== "dispatch_failed" && existing.dispatchStatus !== "terminal") {
          throw new N8nAdapterError({
            code: "N8N_IDEMPOTENCY_CONFLICT",
            message: `workflowRunId 已存在进行中的触发（dispatchStatus=${existing.dispatchStatus}）`,
            httpStatus: null,
            retryable: false,
            workflowRunId: request.workflowRunId
          });
        }
      }
      const path = deps.webhookPaths?.[request.workflowCode] ?? request.workflowCode;
      await requestJson(config, deps, {
        method: "POST",
        path: `/webhook/${encodeURIComponent(path)}`,
        // 关联 ID 随载荷下发，n8n 工作流据此回调（29 号 §4.1：GoodJob 生成下发）
        body: {
          workflowRunId: request.workflowRunId,
          idempotencyKey: request.idempotencyKey,
          workflowCode: request.workflowCode,
          initiator: request.initiator,
          payload: request.payload
        },
        timeoutMs: config.triggerTimeoutMs,
        authenticated: false,
        workflowRunId: request.workflowRunId
      });
      return {
        workflowRunId: request.workflowRunId,
        // webhook 触发形态不返回 execution id（T4 实测），由首个回调或 getExecution 回填
        n8nExecutionId: null,
        acceptedAt: new Date(now()).toISOString()
      };
    },

    async getExecution(n8nExecutionId: string): Promise<N8nExecutionSnapshot> {
      const { payload } = await requestJson(config, deps, {
        method: "GET",
        path: `/api/v1/executions/${encodeURIComponent(n8nExecutionId)}`,
        timeoutMs: config.queryTimeoutMs,
        authenticated: true
      });
      const record = unwrapExecution(payload);
      if (!record) {
        throw new N8nAdapterError({
          code: "N8N_UNKNOWN",
          message: "n8n execution 响应无法解析",
          httpStatus: null,
          retryable: false
        });
      }
      return {
        n8nExecutionId: String(record.id ?? n8nExecutionId),
        // n8n 侧不持有 GoodJob 关联 ID；由调用方按 link 记录关联
        workflowRunId: null,
        status: mapN8nApiExecutionStatus(record.status),
        startedAt: record.startedAt ? String(record.startedAt) : null,
        stoppedAt: record.stoppedAt ? String(record.stoppedAt) : null,
        retryOf: record.retryOf ? String(record.retryOf) : null,
        // 节点级摘要不拉取（避免大载荷；节点状态权威在 n8n，需要时由调用方直查）
        nodeSummary: null,
        fetchedAt: new Date(now()).toISOString()
      };
    },

    async cancelExecution(n8nExecutionId: string, request: N8nCancelExecutionRequest): Promise<N8nCancelExecutionResult> {
      try {
        await requestJson(config, deps, {
          method: "POST",
          path: `/api/v1/executions/${encodeURIComponent(n8nExecutionId)}/stop`,
          body: { reason: request.reason ?? "" },
          timeoutMs: config.queryTimeoutMs,
          authenticated: true,
          workflowRunId: request.workflowRunId
        });
        return { workflowRunId: request.workflowRunId, n8nExecutionId, cancelAccepted: true };
      } catch (error) {
        // 409 = 执行已非 running/waiting，属业务拒绝而非故障：不重试，cancelAccepted=false
        if (error instanceof N8nAdapterError && error.httpStatus === 409) {
          return { workflowRunId: request.workflowRunId, n8nExecutionId, cancelAccepted: false };
        }
        throw error;
      }
    }
  };
}
