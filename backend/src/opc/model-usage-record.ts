import { randomUUID } from "node:crypto";
import type { AiProviderUsage } from "../ai-model-runtime.js";
import type { CrmStore } from "../store.js";
import type { AgentModelCallPurpose, AgentModelUsageSource, AiModelConfig } from "../types.js";

// —— 旁路模型调用落账底层（T16 二期，35 号执行记录）——
// 本模块刻意只依赖 node:crypto 与类型导入，不 import ai-model-runtime，
// 因此 ai-model-runtime 内部（aiGenerateLeads）与外层包装器（model-usage-tracker）
// 可以共用同一套落账口径而不形成依赖环。
// 记账口径与 callGovernedAgentModel 逐字段对齐：成功且拿到 provider usage 记真实口径
// （usageSource="provider"），否则回退估算（"estimated"）；失败路径一律估算口径、费用 0。
// 估算公式与 agent-model-governance.ts 保持一致；如调整必须两处同步。

export function sidecarEstimatedTokens(text: string) {
  return Math.max(1, Math.ceil(text.length / 3.2));
}

function positiveNumber(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function sidecarEstimatedCost(inputTokens: number, outputTokens: number) {
  const inputRate = positiveNumber(process.env.AGENT_INPUT_USD_PER_MILLION_TOKENS, 0.5);
  const outputRate = positiveNumber(process.env.AGENT_OUTPUT_USD_PER_MILLION_TOKENS, 1.5);
  return Number(((inputTokens * inputRate + outputTokens * outputRate) / 1_000_000).toFixed(6));
}

export function recordTrackedModelCall(
  store: CrmStore,
  config: AiModelConfig,
  purpose: AgentModelCallPurpose,
  runId: string,
  startedAt: number,
  success: boolean,
  usage: AiProviderUsage | null,
  contentForEstimate: string,
  error: string,
  estimatedInputTokens: number
) {
  const inputTokens = success ? (usage?.promptTokens || estimatedInputTokens) : estimatedInputTokens;
  const outputTokens = success ? (usage?.completionTokens || sidecarEstimatedTokens(contentForEstimate)) : 0;
  const totalTokens = usage ? usage.totalTokens : inputTokens + outputTokens;
  const usageSource: AgentModelUsageSource = usage ? "provider" : "estimated";
  store.agentModelCalls.unshift({
    id: `agmc_${randomUUID()}`,
    runId,
    ownerId: config.ownerId,
    teamId: config.teamId,
    purpose,
    configId: config.id,
    provider: config.provider,
    model: config.model,
    routeIndex: 0,
    success,
    inputTokens,
    outputTokens,
    totalTokens,
    usageSource,
    agentId: "",
    missionId: "",
    estimatedCostUsd: success ? sidecarEstimatedCost(inputTokens, outputTokens) : 0,
    latencyMs: Date.now() - startedAt,
    error: error.slice(0, 500),
    createdAt: new Date().toISOString()
  });
  // fire-and-forget：旁路记账不改变业务路径的延迟语义；失败仅记日志不抛出。
  void store.persist().catch((err) => console.error("sidecar model usage persist failed:", err));
}
