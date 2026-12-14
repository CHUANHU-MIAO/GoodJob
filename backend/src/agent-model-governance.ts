import { randomUUID } from "node:crypto";
import { callAiModel, type AiProviderUsage } from "./ai-model-runtime.js";
import type { AgentActor, AgentPlanContext, AgentRun } from "./ai-agent.js";
import { GJAB_VERSION, runGjabPlanBenchmark } from "./agent-benchmark.js";
import { runAgentIntentCorpusBenchmark } from "./agent-intent-corpus.js";
import type { CrmStore } from "./store.js";
import type { AgentEvaluationRunRecord, AgentModelCallPurpose, AgentModelUsageSource, AiModelConfig } from "./types.js";

function positiveNumber(value: string | undefined, fallback: number) {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function estimatedTokens(text: string) {
  return Math.max(1, Math.ceil(text.length / 3.2));
}

function estimatedCost(inputTokens: number, outputTokens: number) {
  const inputRate = positiveNumber(process.env.AGENT_INPUT_USD_PER_MILLION_TOKENS, 0.5);
  const outputRate = positiveNumber(process.env.AGENT_OUTPUT_USD_PER_MILLION_TOKENS, 1.5);
  return Number(((inputTokens * inputRate + outputTokens * outputRate) / 1_000_000).toFixed(6));
}

function routeValue(purpose: AgentModelCallPurpose) {
  return purpose === "planning" ? process.env.AGENT_MODEL_ROUTE_PLANNING : process.env.AGENT_MODEL_ROUTE_EVALUATION;
}

export function agentModelCandidates(store: CrmStore, actor: AgentActor, purpose: AgentModelCallPurpose, preferred?: AiModelConfig) {
  const enabled = store.aiModelConfigs
    .filter((item) => item.ownerId === actor.id && item.teamId === actor.teamId && item.enabled && item.apiKey)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const route = (routeValue(purpose) || "").trim();
  const routed = route ? enabled.find((item) => item.id === route || item.model === route) : undefined;
  const ordered = [routed, preferred, ...enabled].filter((item): item is AiModelConfig => Boolean(item));
  return ordered.filter((item, index) => ordered.findIndex((entry) => entry.id === item.id) === index).slice(0, 3);
}

function budgetUsage(store: CrmStore, actor: AgentActor, runId: string) {
  const today = new Date().toISOString().slice(0, 10);
  const visible = store.agentModelCalls.filter((item) => item.ownerId === actor.id && item.teamId === actor.teamId && item.success);
  return {
    daily: visible.filter((item) => item.createdAt.startsWith(today)).reduce((sum, item) => sum + item.estimatedCostUsd, 0),
    mission: visible.filter((item) => item.runId === runId).reduce((sum, item) => sum + item.estimatedCostUsd, 0)
  };
}

export async function callGovernedAgentModel(input: {
  store: CrmStore;
  actor: AgentActor;
  runId: string;
  purpose: AgentModelCallPurpose;
  preferred: AiModelConfig;
  prompt: string;
  maxInputChars: number;
  fetcher?: (url: string, init?: RequestInit) => Promise<globalThis.Response>;
  // 归因维度预留位（24 号 §6.1 约束 3）：Agent Registry / Mission 关联就绪后由调用方透传；当前默认空串并登记于 32 号文档。
  agentId?: string;
  missionId?: string;
}) {
  const dailyBudget = positiveNumber(process.env.AGENT_DAILY_BUDGET_USD, 10);
  const missionBudget = positiveNumber(process.env.AGENT_MISSION_BUDGET_USD, 2);
  const usage = budgetUsage(input.store, input.actor, input.runId);
  if (usage.daily >= dailyBudget) throw new Error("Agent 今日模型预算已用尽");
  if (usage.mission >= missionBudget) throw new Error("当前 Mission 模型预算已用尽");
  const candidates = agentModelCandidates(input.store, input.actor, input.purpose, input.preferred);
  let lastError: Error | null = null;
  for (const [routeIndex, config] of candidates.entries()) {
    const startedAt = Date.now();
    const estimatedInputTokens = estimatedTokens(input.prompt.slice(0, input.maxInputChars));
    const attribution = { agentId: input.agentId || "", missionId: input.missionId || "" };
    try {
      // 真实 usage 采集：响应处理层（ai-model-runtime）读出 provider usage 后经回调透传；拿不到时回退估算口径。
      let providerUsage: AiProviderUsage | null = null;
      const content = await callAiModel(config, input.prompt, input.maxInputChars, input.fetcher, undefined, (usage) => {
        providerUsage = usage;
      });
      const usage = providerUsage as AiProviderUsage | null;
      const inputTokens = usage?.promptTokens || estimatedInputTokens;
      const outputTokens = usage?.completionTokens || estimatedTokens(content);
      const totalTokens = usage ? usage.totalTokens : inputTokens + outputTokens;
      const usageSource: AgentModelUsageSource = usage ? "provider" : "estimated";
      input.store.agentModelCalls.unshift({ id: `agmc_${randomUUID()}`, runId: input.runId, ownerId: input.actor.id, teamId: input.actor.teamId, purpose: input.purpose, configId: config.id, provider: config.provider, model: config.model, routeIndex, success: true, inputTokens, outputTokens, totalTokens, usageSource, agentId: attribution.agentId, missionId: attribution.missionId, estimatedCostUsd: estimatedCost(inputTokens, outputTokens), latencyMs: Date.now() - startedAt, error: "", createdAt: new Date().toISOString() });
      await input.store.persist();
      return content;
    } catch (error) {
      lastError = error instanceof Error ? error : new Error("模型调用失败");
      input.store.agentModelCalls.unshift({ id: `agmc_${randomUUID()}`, runId: input.runId, ownerId: input.actor.id, teamId: input.actor.teamId, purpose: input.purpose, configId: config.id, provider: config.provider, model: config.model, routeIndex, success: false, inputTokens: estimatedInputTokens, outputTokens: 0, totalTokens: estimatedInputTokens, usageSource: "estimated", agentId: attribution.agentId, missionId: attribution.missionId, estimatedCostUsd: 0, latencyMs: Date.now() - startedAt, error: lastError.message.slice(0, 500), createdAt: new Date().toISOString() });
      await input.store.persist();
    }
  }
  throw lastError || new Error("没有可用的 Agent 模型");
}

export function agentModelMetrics(store: CrmStore, actor: AgentActor) {
  const calls = store.agentModelCalls.filter((item) => item.ownerId === actor.id && item.teamId === actor.teamId);
  const dayBoundary = Date.now() - 86_400_000;
  const recent = calls.filter((item) => new Date(item.createdAt).getTime() >= dayBoundary);
  const success = recent.filter((item) => item.success);
  const totalTokens = success.reduce((sum, item) => sum + item.inputTokens + item.outputTokens, 0);
  const estimatedCostUsd = success.reduce((sum, item) => sum + item.estimatedCostUsd, 0);
  return {
    last24Hours: { calls: recent.length, successes: success.length, failures: recent.length - success.length, fallbackCalls: recent.filter((item) => item.routeIndex > 0).length, successRate: recent.length ? Math.round(success.length / recent.length * 100) : 0, averageLatencyMs: success.length ? Math.round(success.reduce((sum, item) => sum + item.latencyMs, 0) / success.length) : 0, totalTokens, estimatedCostUsd: Number(estimatedCostUsd.toFixed(6)), providerUsageCalls: success.filter((item) => item.usageSource === "provider").length },
    budgets: { dailyUsd: positiveNumber(process.env.AGENT_DAILY_BUDGET_USD, 10), missionUsd: positiveNumber(process.env.AGENT_MISSION_BUDGET_USD, 2) },
    routes: { planning: routeValue("planning") || "当前主模型", evaluation: routeValue("evaluation") || "当前主模型", fallbackEnabled: true },
    recentCalls: recent.slice(0, 30),
    evaluations: store.agentEvaluationRuns.filter((item) => item.ownerId === actor.id && item.teamId === actor.teamId).slice(0, 10)
  };
}

export async function runAgentEvaluationSuite(store: CrmStore, actor: AgentActor, planner: (goal: string, context: AgentPlanContext) => Promise<AgentRun>) {
  const intentCorpus = runAgentIntentCorpusBenchmark();
  const benchmark = await runGjabPlanBenchmark(store, actor, planner);
  const results: AgentEvaluationRunRecord["results"] = [{
    id: "intent-corpus-v1",
    name: `真实表达意图语料（${intentCorpus.total} 条）`,
    passed: intentCorpus.failures.length === 0,
    detail: intentCorpus.failures.length
      ? `${intentCorpus.passed}/${intentCorpus.total}；${intentCorpus.failures.slice(0, 3).map((item) => `${item.phrase} -> ${item.actual}`).join("；")}`
      : `${intentCorpus.passed}/${intentCorpus.total} 全部通过`
  }, ...benchmark.results];
  const temporaryRuns = benchmark.temporaryRuns;
  const ids = new Set(temporaryRuns);
  store.agentRuns = store.agentRuns.filter((item) => !ids.has(item.id));
  store.agentRunSteps = store.agentRunSteps.filter((item) => !ids.has(item.runId));
  store.agentRunEvents = store.agentRunEvents.filter((item) => !ids.has(item.runId));
  store.agentMissionCheckpoints = store.agentMissionCheckpoints.filter((item) => !ids.has(item.runId));
  const record: AgentEvaluationRunRecord = { id: `agev_${randomUUID()}`, ownerId: actor.id, teamId: actor.teamId, version: GJAB_VERSION, passed: results.filter((item) => item.passed).length, total: results.length, results, createdAt: new Date().toISOString() };
  store.agentEvaluationRuns.unshift(record);
  await store.persist();
  return record;
}

// —— Cost Ledger（T16 后续任务）预留接口位 ——
// 只读归一化 usage 流水（含真实/估算来源标记与归因维度）；金额换算、账本聚合、n8n 侧回传统一由
// backend/src/opc/cost-ledger.ts 完整实现（24 号 §6.1 约束 3 / 约束 8），本函数不承担。
export function agentUsageLedgerFeed(store: CrmStore, actor: AgentActor, options?: { runId?: string; sinceIso?: string }) {
  return store.agentModelCalls
    .filter((item) => item.ownerId === actor.id && item.teamId === actor.teamId)
    .filter((item) => (options?.runId ? item.runId === options.runId : true))
    .filter((item) => (options?.sinceIso ? item.createdAt >= options.sinceIso : true))
    .map((item) => ({
      recordId: item.id,
      createdAt: item.createdAt,
      agentId: item.agentId || "",
      missionId: item.missionId || "",
      runId: item.runId,
      purpose: item.purpose,
      provider: item.provider,
      model: item.model,
      configId: item.configId,
      usageSource: item.usageSource || ("estimated" as AgentModelUsageSource),
      promptTokens: item.inputTokens,
      completionTokens: item.outputTokens,
      totalTokens: item.totalTokens ?? item.inputTokens + item.outputTokens,
      estimatedCostUsd: item.estimatedCostUsd,
      success: item.success
    }));
}
