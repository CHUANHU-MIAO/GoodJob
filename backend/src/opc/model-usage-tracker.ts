import {
  callAiModel,
  callAiModelWithWebSearch,
  type AiProviderUsage,
  type AiWebSearchResult
} from "../ai-model-runtime.js";
import { recordTrackedModelCall, sidecarEstimatedTokens } from "./model-usage-record.js";
import type { CrmStore } from "../store.js";
import type { AgentModelCallPurpose, AiModelConfig } from "../types.js";

// —— 旁路模型调用统一记账包装器（T16 二期，35 号执行记录）——
// 目标：关闭 V0.5 §3.3 禁止的"平台看不到的模型调用"双账本缺口。此前 routes/*、server-core、
// prospect-super-search、kb-training、website-contact-ai、prospect-worker 等
// 直调 callAiModel / callAiModelWithWebSearch，用量完全不经 store.agentModelCalls 账本。
// （ai-model-runtime 内部的 aiGenerateLeads 直调走 ./model-usage-record.js 底层，避免依赖环。）
//
// 与 callGovernedAgentModel（治理层）的刻意差别：
// 1. 不做预算闸、不做候选路由、不改变任何调用点的模型选择与错误语义——只是记账旁挂层；
// 2. 归因以 AiModelConfig 自带的 ownerId/teamId 为准（每个直调点都持有 config，无需层层透传）；
// 3. persist 采用 fire-and-forget，避免给业务路径增加等待延迟；
// 4. purpose 默认 "business"，runId/agentId/missionId 由调用方可选透传，缺省空串；
// 5. 调用失败时先落账失败记录再原样抛出，调用方既有 catch 语义不变。

export interface TrackedModelCallOptions {
  fetcher?: (url: string, init?: RequestInit) => Promise<globalThis.Response>;
  timeoutMs?: number;
  // 可选关联维度：获客任务等已持有 run/mission 上下文的调用点透传；缺省空串（登记于 35 号执行记录）。
  runId?: string;
  purpose?: AgentModelCallPurpose;
}

/** 旁路记账版 callAiModel：语义与直调完全一致，仅追加 store.agentModelCalls 记账后原样返回/抛错。 */
export async function callTrackedModel(
  store: CrmStore,
  config: AiModelConfig,
  prompt: string,
  maxInputChars = 12_000,
  options: TrackedModelCallOptions = {}
): Promise<string> {
  const startedAt = Date.now();
  const estimatedInputTokens = sidecarEstimatedTokens(prompt.slice(0, maxInputChars));
  const purpose = options.purpose || "business";
  const runId = options.runId || "";
  let usage: AiProviderUsage | null = null;
  try {
    const content = await callAiModel(config, prompt, maxInputChars, options.fetcher, options.timeoutMs, (event) => {
      usage = event;
    });
    recordTrackedModelCall(store, config, purpose, runId, startedAt, true, usage as AiProviderUsage | null, content, "", estimatedInputTokens);
    return content;
  } catch (error) {
    recordTrackedModelCall(store, config, purpose, runId, startedAt, false, null, "", error instanceof Error ? error.message : "模型调用失败", estimatedInputTokens);
    throw error;
  }
}

/** 旁路记账版 callAiModelWithWebSearch：语义与直调完全一致，仅追加账本记录。 */
export async function callTrackedModelWithWebSearch(
  store: CrmStore,
  config: AiModelConfig,
  prompt: string,
  maxInputChars = 12_000,
  options: TrackedModelCallOptions = {}
): Promise<AiWebSearchResult> {
  const startedAt = Date.now();
  const estimatedInputTokens = sidecarEstimatedTokens(prompt.slice(0, maxInputChars));
  const purpose = options.purpose || "business";
  const runId = options.runId || "";
  let usage: AiProviderUsage | null = null;
  try {
    const result = await callAiModelWithWebSearch(config, prompt, maxInputChars, options.fetcher, options.timeoutMs, (event) => {
      usage = event;
    });
    recordTrackedModelCall(store, config, purpose, runId, startedAt, true, usage as AiProviderUsage | null, result.content, "", estimatedInputTokens);
    return result;
  } catch (error) {
    recordTrackedModelCall(store, config, purpose, runId, startedAt, false, null, "", error instanceof Error ? error.message : "模型调用失败", estimatedInputTokens);
    throw error;
  }
}
