import assert from "node:assert/strict";
import { callTrackedModel, callTrackedModelWithWebSearch } from "./model-usage-tracker.js";
import { memoryStore, type CrmStore } from "../store.js";
import type { AiModelConfig } from "../types.js";

// T16 二期旁路记账测试（35 号执行记录）：验证 callTrackedModel / callTrackedModelWithWebSearch
// 的记账口径与 callGovernedAgentModel 对齐（provider 真实口径 / estimated 回退 / 失败登记），
// 且不改变调用语义（原样返回、原样抛错）。

function isolatedStore() {
  const store = Object.fromEntries(Object.entries(memoryStore).map(([key, value]) => [
    key,
    Array.isArray(value) ? structuredClone(value) : value
  ])) as unknown as CrmStore;
  store.agentModelCalls = [];
  return store;
}

function config(overrides?: Partial<AiModelConfig>): AiModelConfig {
  return {
    id: "model-primary",
    provider: "custom",
    protocol: "openai-compatible",
    name: "primary-model",
    baseUrl: "https://model.example/v1",
    model: "primary-model",
    apiKey: "test-key",
    enabled: true,
    temperature: 0.1,
    useLeadFinder: true,
    useWebsiteParse: true,
    useScoring: true,
    useEmailDraft: true,
    useExam: false,
    ownerId: "u_sales_shirley",
    teamId: "europe",
    updatedAt: "2026-07-20T02:00:00.000Z",
    ...overrides
  };
}

async function main() {
  // 1. 成功 + provider 真实 usage：来源 provider、token 取真实值、归因取 config 自带 owner/team。
  {
    const store = isolatedStore();
    let persistCount = 0;
    store.persist = async () => { persistCount += 1; };
    const content = await callTrackedModel(store, config(), "只返回 JSON", 2_000, {
      runId: "sidecar-run-1",
      fetcher: async () => new Response(JSON.stringify({
        choices: [{ message: { content: "{\"ok\":true}" } }],
        usage: { prompt_tokens: 123, completion_tokens: 45, total_tokens: 168 }
      }), { status: 200, headers: { "content-type": "application/json" } })
    });
    assert.equal(content, "{\"ok\":true}");
    assert.equal(store.agentModelCalls.length, 1);
    const record = store.agentModelCalls[0]!;
    assert.equal(record.success, true);
    assert.equal(record.usageSource, "provider");
    assert.equal(record.inputTokens, 123);
    assert.equal(record.outputTokens, 45);
    assert.equal(record.totalTokens, 168);
    assert.equal(record.purpose, "business");
    assert.equal(record.runId, "sidecar-run-1");
    assert.equal(record.ownerId, "u_sales_shirley");
    assert.equal(record.teamId, "europe");
    assert.equal(record.routeIndex, 0);
    assert.equal(record.agentId, "");
    assert.equal(record.missionId, "");
    assert.equal(record.configId, "model-primary");
    assert.equal(record.error, "");
    assert.ok(record.estimatedCostUsd > 0);
    assert.ok(record.latencyMs >= 0);
    assert.ok(persistCount >= 1);
  }

  // 2. 成功但 provider 未返回 usage：回退估算口径。
  {
    const store = isolatedStore();
    const content = await callTrackedModel(store, config(), "返回 ok", 2_000, {
      fetcher: async () => new Response(JSON.stringify({
        choices: [{ message: { content: "{\"ok\":true}" } }]
      }), { status: 200, headers: { "content-type": "application/json" } })
    });
    assert.equal(content, "{\"ok\":true}");
    const record = store.agentModelCalls[0]!;
    assert.equal(record.usageSource, "estimated");
    assert.ok(record.inputTokens > 0);
    assert.ok(record.outputTokens > 0);
    assert.equal(record.totalTokens, record.inputTokens + record.outputTokens);
    assert.ok(record.estimatedCostUsd > 0);
  }

  // 3. 失败：先落失败记录（估算口径、费用 0、error 非空）再原样抛错，调用方 catch 语义不变。
  {
    const store = isolatedStore();
    await assert.rejects(
      () => callTrackedModel(store, config(), "test", 2_000, {
        fetcher: async () => { throw new Error("upstream unavailable"); }
      }),
      /upstream unavailable/u
    );
    assert.equal(store.agentModelCalls.length, 1);
    const record = store.agentModelCalls[0]!;
    assert.equal(record.success, false);
    assert.equal(record.usageSource, "estimated");
    assert.equal(record.estimatedCostUsd, 0);
    assert.ok(record.inputTokens > 0);
    assert.match(record.error, /upstream unavailable/u);
  }

  // 4. purpose 可覆盖；Web Search 包装器成功时同样落账（真实 usage 缺失时回退估算）。
  {
    const store = isolatedStore();
    const result = await callTrackedModelWithWebSearch(store, config(), "research Example Company", 4_000, {
      purpose: "planning",
      runId: "web-run-1",
      fetcher: async (url) => {
        assert.equal(url, "https://model.example/v1/responses");
        return new Response(JSON.stringify({
          output: [
            { type: "web_search_call", action: { query: "Example Company official profile" } },
            {
              type: "message",
              content: [{
                type: "output_text",
                text: "{\"summary\":\"Verified company\"}",
                annotations: [
                  { type: "url_citation", title: "Official profile", url: "https://example.com/company", start_index: 0, end_index: 20 }
                ]
              }]
            }
          ],
          usage: { prompt_tokens: 200, completion_tokens: 30, total_tokens: 230 }
        }), { status: 200, headers: { "content-type": "application/json" } });
      }
    });
    assert.equal(result.usedSearch, true);
    assert.equal(store.agentModelCalls.length, 1);
    const record = store.agentModelCalls[0]!;
    assert.equal(record.purpose, "planning");
    assert.equal(record.runId, "web-run-1");
    assert.equal(record.usageSource, "provider");
    assert.equal(record.totalTokens, 230);
  }

  // 5. Web Search 失败：落失败记录并原样抛错。
  {
    const store = isolatedStore();
    await assert.rejects(
      () => callTrackedModelWithWebSearch(store, config(), "research", 4_000, {
        fetcher: async () => new Response("{}", { status: 500, headers: { "content-type": "application/json" } })
      })
    );
    assert.equal(store.agentModelCalls.length, 1);
    assert.equal(store.agentModelCalls[0]!.success, false);
    assert.equal(store.agentModelCalls[0]!.usageSource, "estimated");
  }

  // 6. persist 失败不阻断调用：persist 抛错时调用仍成功返回且记录已入内存账本。
  {
    const store = isolatedStore();
    store.persist = async () => { throw new Error("persist boom"); };
    const content = await callTrackedModel(store, config(), "只返回 JSON：{\"ok\":true}", 2_000, {
      fetcher: async () => new Response(JSON.stringify({
        choices: [{ message: { content: "{\"ok\":true}" } }],
        usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 }
      }), { status: 200, headers: { "content-type": "application/json" } })
    });
    assert.equal(content, "{\"ok\":true}");
    assert.equal(store.agentModelCalls.length, 1);
    assert.equal(store.agentModelCalls[0]!.usageSource, "provider");
  }

  console.log("opc model-usage-tracker tests passed");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
