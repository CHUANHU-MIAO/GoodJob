/**
 * T13 · n8n 回调路由注册（M-5，2026-12-14）
 *
 * 依据：29 号接口设计 §2.1（单入口回调端点）、§3（签名校验为身份闸门）；37 号 T4 实测。
 *
 * 端点：`POST /api/n8n/callbacks`
 * - 引擎级端点：**不挂 requireAuth**（回调是引擎身份，非用户身份，24 号 R6）；
 *   身份闸门是 §3 签名校验（`X-GoodJob-Signature` + `X-GoodJob-Nonce`，与
 *   integration-http-routes.ts / routes/leads.ts 全仓既有头约定一致）。
 * - raw body 必须来自 server-core 的 verify 捕获（`n8nRawBody`）；
 *   **缺失时一律 401，不以重新序列化的 JSON 兜底**（重序列化会破坏签名字节）。
 * - 默认关闭：`N8N_ADAPTER_ENABLED !== "true"` 时不注册任何路由（对齐
 *   outbound-mail-gateway 默认旁路模式），生产需显式开启。
 * - 不 import server-core.ts（避免循环依赖）。
 */
import type { Express, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import {
  createMemoryNonceReplayGuard,
  processN8nCallback,
  readN8nAdapterConfig,
  resolveN8nLinkStore,
  type N8nAdapterConfig,
  type N8nCallbackAuditEvent,
  type N8nLinkStore,
  type NonceReplayGuard
} from "./n8n-adapter.js";

export interface RegisterN8nAdapterRoutesOptions {
  config?: N8nAdapterConfig;
  store?: N8nLinkStore;
  nonceGuard?: NonceReplayGuard;
}

export function registerN8nAdapterRoutes(app: Express, options: RegisterN8nAdapterRoutesOptions = {}): boolean {
  const config = options.config ?? readN8nAdapterConfig();
  if (!config.enabled) return false;

  const nonceGuard = options.nonceGuard ?? createMemoryNonceReplayGuard({
    // TTL ≥ 2×容差窗口（29 号 §3.2）
    ttlMs: Math.max(10 * 60 * 1000, config.toleranceSeconds * 2 * 1000)
  });
  let storePromise: Promise<N8nLinkStore> | null = options.store ? Promise.resolve(options.store) : null;
  const resolveStore = () => {
    if (!storePromise) storePromise = resolveN8nLinkStore();
    return storePromise;
  };

  const callbackLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: ["test", "e2e"].includes(process.env.NODE_ENV || "") ? 100_000 : 120,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: { received: false, errorCode: "N8N_RATE_LIMITED" }
  });

  const audit = (event: N8nCallbackAuditEvent) => {
    if (process.env.NODE_ENV === "test") return;
    // 不记录 payload 本体与任何密钥；仅记录关联与结果摘要
    console.warn("[n8n-callback]", JSON.stringify(event));
  };

  app.post("/api/n8n/callbacks", callbackLimiter, async (req: Request, res: Response) => {
    const captured = (req as Request & { n8nRawBody?: Buffer }).n8nRawBody;
    const rawBody = captured ?? (Buffer.isBuffer(req.body) ? req.body : null);
    const sourceIp = String(req.ip || req.socket?.remoteAddress || "");
    if (!rawBody) {
      // raw body 缺失无法验签：拒绝，不降级（29 号 §3.3 规则 4）
      audit({ at: new Date().toISOString(), httpStatus: 401, outcome: "unauthorized", reason: "raw_body_missing", sourceIp });
      res.status(401).json({ received: false, errorCode: "N8N_AUTH_ERROR" });
      return;
    }
    try {
      const store = await resolveStore();
      const outcome = await processN8nCallback(
        {
          rawBody,
          signatureHeader: String(req.headers["x-goodjob-signature"] || ""),
          nonce: String(req.headers["x-goodjob-nonce"] || ""),
          sourceIp
        },
        { config, store, nonceGuard, audit }
      );
      if (outcome.status === 200) {
        res.status(200).json({ received: true, replayed: outcome.replayed });
        return;
      }
      if (outcome.status === 202) {
        // 高风险动作进入审批挂起（当前实现不产生该分支，随 T14 审批挂点接入启用）
        res.status(202).json({ received: true, approvalPending: true });
        return;
      }
      // 401 统一文案，不区分具体失败原因（防探测，29 号 §3.3 规则 1）
      res.status(outcome.status).json({ received: false, errorCode: outcome.errorCode });
    } catch (error) {
      audit({
        at: new Date().toISOString(),
        httpStatus: 503,
        outcome: "error",
        reason: error instanceof Error ? error.message : "route_failed",
        sourceIp
      });
      res.status(503).json({ received: false, errorCode: "N8N_UNKNOWN" });
    }
  });

  return true;
}
