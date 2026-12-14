import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import {
  assessCallbackRisk,
  buildCallbackIdempotencyKey,
  createMemoryN8nLinkStore,
  createMemoryNonceReplayGuard,
  deriveN8nCallbackSecret,
  hasEnvelopeApprovalClaim,
  mapEventToObservedStatus,
  mapN8nApiExecutionStatus,
  processN8nCallback,
  readN8nAdapterConfig,
  type N8nAdapterConfig,
  type N8nCallbackAuditEvent
} from "./n8n-adapter.js";
import { classifyN8nHttpStatus, createN8nApiClient, N8nAdapterError } from "./n8n-api-client.js";

// ---------------------------------------------------------------------------
// T13 n8n 适配层单元测试（29 号接口设计 + 37 号 T4 实测形态）
//
// 覆盖：签名校验正反例、nonce 重放、schema 校验、幂等重放、孤儿回调 410、
// outbound.request 过渡期 503、观测镜像写入、终态冲突冻结、API client 错误分类。
// 全程使用 memory store，不依赖数据库。
// ---------------------------------------------------------------------------

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

const MASTER_KEY = "n8n-callback-master-key-for-test-0123456789";
const NOW_MS = Date.parse("2026-12-14T12:00:00.000Z");

function testConfig(overrides: Partial<N8nAdapterConfig> = {}): N8nAdapterConfig {
  return {
    enabled: true,
    baseUrl: "http://127.0.0.1:5678",
    apiKey: "test-api-key",
    signingMasterKey: MASTER_KEY,
    deploymentId: "test-deployment",
    toleranceSeconds: 300,
    triggerTimeoutMs: 5_000,
    queryTimeoutMs: 5_000,
    ...overrides
  };
}

function envelope(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: "v1",
    eventId: "evt_00000001",
    workflowRunId: "wfr_test_0001",
    workflowCode: "t4-probe",
    eventType: "execution.started",
    occurredAt: "2026-12-14T12:00:00.000Z",
    attempt: 1,
    payload: {},
    ...overrides
  };
}

/** 按 29 号 §3.2 构造合法签名：HMAC-SHA256(secret, `${t}.${nonce}.${rawBody}`) */
function signRequest(body: unknown, options: { nonce?: string; timestampSeconds?: number; secret?: string } = {}) {
  const rawBody = Buffer.from(JSON.stringify(body), "utf8");
  const nonce = options.nonce ?? "nonce-abcdefghijklmnop";
  const timestamp = options.timestampSeconds ?? Math.floor(NOW_MS / 1000);
  const secret = options.secret ?? deriveN8nCallbackSecret(MASTER_KEY, "test-deployment");
  const signed = Buffer.concat([Buffer.from(`${timestamp}.${nonce}.`, "utf8"), rawBody]);
  const signature = createHmac("sha256", secret).update(signed).digest("hex");
  return { rawBody, nonce, signatureHeader: `t=${timestamp}, v1=${signature}` };
}

function depsWithLink(config = testConfig()) {
  const store = createMemoryN8nLinkStore();
  const audit: N8nCallbackAuditEvent[] = [];
  return {
    store,
    audit,
    deps: {
      config,
      store,
      nonceGuard: createMemoryNonceReplayGuard(),
      now: () => NOW_MS,
      audit: (event: N8nCallbackAuditEvent) => audit.push(event)
    }
  };
}

async function seedLink(store: ReturnType<typeof createMemoryN8nLinkStore>, overrides: Record<string, unknown> = {}) {
  return store.createLink({
    teamId: "team_1",
    workflowRunId: "wfr_test_0001",
    n8nWorkflowId: "wf_1",
    workflowCode: "t4-probe",
    missionRunId: "mission_1",
    agentTaskId: null,
    triggerActorId: "usr_1",
    dispatchStatus: "awaiting_execution_id",
    ...overrides
  });
}

// ── 签名校验（29 号 §3） ────────────────────────────────────────────────────

await check("签名：合法签名 + 已登记关联 → 200 受理，镜像写 running", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const signed = signRequest(envelope());
  const outcome = await processN8nCallback({ ...signed }, deps);
  assert.deepEqual(outcome, { status: 200, replayed: false });
  const link = await store.findByWorkflowRunId("wfr_test_0001");
  assert.equal(link?.observedN8nStatus, "running");
  assert.equal(link?.lastEventType, "execution.started");
});

await check("签名：签名不符 → 401，不产生任何业务副作用", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const signed = signRequest(envelope());
  const outcome = await processN8nCallback({ ...signed, signatureHeader: signed.signatureHeader.replace(/v1=./u, "v1=0") }, deps);
  assert.equal(outcome.status, 401);
  const link = await store.findByWorkflowRunId("wfr_test_0001");
  assert.equal(link?.observedN8nStatus, null, "签名失败不得写入镜像");
});

await check("签名：时间戳超窗 → 401", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const signed = signRequest(envelope(), { timestampSeconds: Math.floor(NOW_MS / 1000) - 3600 });
  const outcome = await processN8nCallback({ ...signed }, deps);
  assert.equal(outcome.status, 401);
});

await check("签名：nonce 格式非法 → 401", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const signed = signRequest(envelope(), { nonce: "short" });
  const outcome = await processN8nCallback({ ...signed }, deps);
  assert.equal(outcome.status, 401);
});

await check("签名：nonce 重放 → 401（验签通过后才登记，防伪造污染）", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const signed = signRequest(envelope());
  const first = await processN8nCallback({ ...signed }, deps);
  assert.equal(first.status, 200);
  const replay = await processN8nCallback({ ...signed }, deps);
  assert.equal(replay.status, 401, "同 nonce 第二次投递必须拒绝");
});

await check("签名：未配置签名密钥 → 503，不降级放行", async () => {
  const { store, deps } = depsWithLink(testConfig({ signingMasterKey: "" }));
  await seedLink(store);
  const signed = signRequest(envelope());
  const outcome = await processN8nCallback({ ...signed }, deps);
  assert.equal(outcome.status, 503);
});

// ── schema / 幂等 / 关联（29 号 §2） ────────────────────────────────────────

await check("schema：缺 eventId → 422", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const body = envelope();
  delete body.eventId;
  const outcome = await processN8nCallback(signRequest(body), deps);
  assert.equal(outcome.status, 422);
});

await check("schema：未知 eventType → 422", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const outcome = await processN8nCallback(signRequest(envelope({ eventType: "execution.exploded" })), deps);
  assert.equal(outcome.status, 422);
});

await check("幂等：同 eventId 重复投递（不同 nonce）→ 200 replayed，不重复写镜像", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const first = await processN8nCallback(signRequest(envelope()), deps);
  assert.deepEqual(first, { status: 200, replayed: false });
  const second = await processN8nCallback(
    signRequest(envelope({ eventType: "execution.succeeded" }), { nonce: "nonce-second-delivery-01" }),
    deps
  );
  assert.deepEqual(second, { status: 200, replayed: true });
  const link = await store.findByWorkflowRunId("wfr_test_0001");
  assert.equal(link?.observedN8nStatus, "running", "重放不得覆盖既有镜像");
});

await check("关联：孤儿回调（workflowRunId 未登记）→ 410，不自动建关联", async () => {
  const { store, deps } = depsWithLink();
  const outcome = await processN8nCallback(signRequest(envelope({ workflowRunId: "wfr_unknown" })), deps);
  assert.equal(outcome.status, 410);
  assert.equal(await store.findByWorkflowRunId("wfr_unknown"), null);
});

await check("幂等键：workflowRunId|eventId 派生定长 64", () => {
  const key = buildCallbackIdempotencyKey("wfr_test_0001", "evt_00000001");
  assert.equal(key.length, 64);
  assert.equal(key, buildCallbackIdempotencyKey("wfr_test_0001", "evt_00000001"));
  assert.notEqual(key, buildCallbackIdempotencyKey("wfr_test_0002", "evt_00000001"));
});

// ── 风险分级与对外发送过渡期（29 号 §6/§7） ─────────────────────────────────

await check("风险：outbound.request → 503 N8N_OUTBOUND_NOT_AVAILABLE，不登记幂等（允许重试）", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const outcome = await processN8nCallback(
    signRequest(envelope({ eventType: "outbound.request", payload: { to: "a@b.test" } })),
    deps
  );
  assert.deepEqual(outcome, { status: 503, errorCode: "N8N_OUTBOUND_NOT_AVAILABLE" });
  assert.equal(await store.hasEvent(buildCallbackIdempotencyKey("wfr_test_0001", "evt_00000001")), false);
});

await check("风险：信封自带 approval/confirmed 字段被忽略（防伪造）", () => {
  assert.equal(hasEnvelopeApprovalClaim({ approved: true }), true);
  assert.equal(hasEnvelopeApprovalClaim({ payload: { confirmed: true } }), true);
  assert.equal(hasEnvelopeApprovalClaim({ payload: { note: "ok" } }), false);
  const risk = assessCallbackRisk("execution.succeeded", true);
  assert.equal(risk.tier, "low_risk");
  assert.equal(risk.envelopeApprovalClaimIgnored, true);
  assert.equal(risk.approvalHook, null);
});

// ── 状态映射与冲突冻结（29 号 §5） ──────────────────────────────────────────

await check("状态映射：各事件类型映射正确，node.result/cost.usage 不改状态", () => {
  assert.deepEqual(mapEventToObservedStatus("execution.started"), { observedN8nStatus: "running", hint: "notify", terminal: false });
  assert.deepEqual(mapEventToObservedStatus("execution.succeeded"), { observedN8nStatus: "succeeded", hint: "result_ready", terminal: true });
  assert.equal(mapEventToObservedStatus("execution.crashed").observedN8nStatus, "failed");
  assert.equal(mapEventToObservedStatus("node.result").observedN8nStatus, null);
  assert.equal(mapEventToObservedStatus("cost.usage").observedN8nStatus, null);
});

await check("延迟回填：首个回调带 n8nExecutionId → link 回填并置 dispatched", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  const outcome = await processN8nCallback(signRequest(envelope({ n8nExecutionId: "exec_42" })), deps);
  assert.equal(outcome.status, 200);
  const link = await store.findByWorkflowRunId("wfr_test_0001");
  assert.equal(link?.n8nExecutionId, "exec_42");
  assert.equal(link?.dispatchStatus, "dispatched");
  assert.equal((await store.findByExecutionId("exec_42"))?.workflowRunId, "wfr_test_0001");
});

await check("终态：succeeded 到达 → 镜像 succeeded + dispatchStatus terminal", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  await processN8nCallback(signRequest(envelope({ n8nExecutionId: "exec_42" })), deps);
  const outcome = await processN8nCallback(
    signRequest(envelope({ eventId: "evt_00000002", eventType: "execution.succeeded", n8nExecutionId: "exec_42" }), {
      nonce: "nonce-second-event-0002"
    }),
    deps
  );
  assert.equal(outcome.status, 200);
  const link = await store.findByWorkflowRunId("wfr_test_0001");
  assert.equal(link?.observedN8nStatus, "succeeded");
  assert.equal(link?.dispatchStatus, "terminal");
});

await check("冲突：终态互斥（succeeded 后收到 failed）→ 镜像冻结、保留原值、写对账", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  await processN8nCallback(signRequest(envelope({ n8nExecutionId: "exec_42" })), deps);
  await processN8nCallback(
    signRequest(envelope({ eventId: "evt_00000002", eventType: "execution.succeeded", n8nExecutionId: "exec_42" }), {
      nonce: "nonce-second-event-0002"
    }),
    deps
  );
  const outcome = await processN8nCallback(
    signRequest(envelope({ eventId: "evt_00000003", eventType: "execution.failed", n8nExecutionId: "exec_42" }), {
      nonce: "nonce-third-event-00003"
    }),
    deps
  );
  assert.deepEqual(outcome, { status: 200, replayed: false });
  const link = await store.findByWorkflowRunId("wfr_test_0001");
  assert.equal(link?.observedN8nStatus, "succeeded", "冲突时不得覆盖原值");
  assert.equal(link?.mirrorFrozen, true);
  assert.match(link?.mirrorFrozenReason ?? "", /terminal_status_conflict/u);
});

await check("冲突：executionId 不一致 → 冻结 + 对账，不覆盖", async () => {
  const { store, deps } = depsWithLink();
  await seedLink(store);
  await processN8nCallback(signRequest(envelope({ n8nExecutionId: "exec_42" })), deps);
  const outcome = await processN8nCallback(
    signRequest(envelope({ eventId: "evt_00000009", n8nExecutionId: "exec_99" }), { nonce: "nonce-mismatch-000009" }),
    deps
  );
  assert.equal(outcome.status, 200);
  const link = await store.findByWorkflowRunId("wfr_test_0001");
  assert.equal(link?.n8nExecutionId, "exec_42");
  assert.equal(link?.mirrorFrozen, true);
});

await check("审计：每次处理都产出审计事件，含 payloadHash 与 outcome", async () => {
  const { store, deps, audit } = depsWithLink();
  await seedLink(store);
  await processN8nCallback(signRequest(envelope()), deps);
  assert.equal(audit.length, 1);
  assert.equal(audit[0].outcome, "accepted");
  assert.equal(audit[0].httpStatus, 200);
  assert.equal(audit[0].payloadHashHex.length, 64);
});

// ── API client（29 号 §1 + 37 号实测形态） ─────────────────────────────────

await check("client：错误分类符合 29 号 §1.4 重试策略", () => {
  assert.deepEqual(classifyN8nHttpStatus(401), { code: "N8N_AUTH_ERROR", retryable: false });
  assert.deepEqual(classifyN8nHttpStatus(404), { code: "N8N_NOT_FOUND", retryable: false });
  assert.deepEqual(classifyN8nHttpStatus(409), { code: "N8N_IDEMPOTENCY_CONFLICT", retryable: false });
  assert.deepEqual(classifyN8nHttpStatus(422), { code: "N8N_VALIDATION_ERROR", retryable: false });
  assert.deepEqual(classifyN8nHttpStatus(429), { code: "N8N_RATE_LIMITED", retryable: true });
  assert.deepEqual(classifyN8nHttpStatus(503), { code: "N8N_SERVER_ERROR", retryable: true });
});

await check("client：n8n API status → 本层状态映射（T4 实测 success/error）", () => {
  assert.equal(mapN8nApiExecutionStatus("success"), "succeeded");
  assert.equal(mapN8nApiExecutionStatus("error"), "failed");
  assert.equal(mapN8nApiExecutionStatus("waiting"), "waiting");
  assert.equal(mapN8nApiExecutionStatus("weird"), "unknown");
});

await check("client：getExecution 解析裸对象响应（无 data 包装）", async () => {
  const client = createN8nApiClient(testConfig(), {
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          id: "1",
          finished: true,
          mode: "webhook",
          retryOf: null,
          status: "success",
          startedAt: "2026-12-14T11:56:33.015Z",
          stoppedAt: "2026-12-14T11:56:33.145Z",
          workflowId: "lMuKy57xHMeu0enO"
        }),
        { status: 200 }
      ),
    now: () => NOW_MS
  });
  const snapshot = await client.getExecution("1");
  assert.equal(snapshot.n8nExecutionId, "1");
  assert.equal(snapshot.status, "succeeded");
  assert.equal(snapshot.startedAt, "2026-12-14T11:56:33.015Z");
  assert.equal(snapshot.workflowRunId, null);
  assert.equal(snapshot.fetchedAt, "2026-12-14T12:00:00.000Z");
});

await check("client：getExecution 401 → N8N_AUTH_ERROR 且不重试", async () => {
  const client = createN8nApiClient(testConfig(), {
    fetchImpl: async () => new Response(JSON.stringify({ message: "Unauthorized" }), { status: 401 })
  });
  await assert.rejects(
    () => client.getExecution("1"),
    (error: unknown) => error instanceof N8nAdapterError && error.code === "N8N_AUTH_ERROR" && error.retryable === false
  );
});

await check("client：cancelExecution 遇 409（非 running/waiting）→ cancelAccepted=false，不抛错", async () => {
  const client = createN8nApiClient(testConfig(), {
    fetchImpl: async () =>
      new Response(JSON.stringify({ message: "Only running or waiting executions can be stopped" }), { status: 409 })
  });
  const result = await client.cancelExecution("1", {
    workflowRunId: "wfr_test_0001",
    requestedBy: { kind: "manual", actorId: "usr_1" }
  });
  assert.equal(result.cancelAccepted, false);
});

await check("client：triggerWorkflow 同一 workflowRunId 进行中 → 幂等冲突，不发请求", async () => {
  const store = createMemoryN8nLinkStore();
  await seedLink(store);
  let called = 0;
  const client = createN8nApiClient(testConfig(), {
    store,
    fetchImpl: async () => {
      called += 1;
      return new Response("{}", { status: 200 });
    }
  });
  await assert.rejects(
    () =>
      client.triggerWorkflow({
        workflowCode: "t4-probe",
        workflowRunId: "wfr_test_0001",
        initiator: { kind: "mission", missionId: "mission_1" },
        payload: {},
        idempotencyKey: "wfr_test_0001"
      }),
    (error: unknown) => error instanceof N8nAdapterError && error.code === "N8N_IDEMPOTENCY_CONFLICT"
  );
  assert.equal(called, 0, "幂等冲突不得发出网络请求");
});

await check("client：triggerWorkflow 成功 → n8nExecutionId 为 null（webhook 形态不回传）", async () => {
  const store = createMemoryN8nLinkStore();
  const client = createN8nApiClient(testConfig(), {
    store,
    webhookPaths: { "t4-probe": "8cf547fd5f9312fad32374eb" },
    fetchImpl: async (url) => {
      assert.match(String(url), /\/webhook\/8cf547fd5f9312fad32374eb$/u);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
    now: () => NOW_MS
  });
  const result = await client.triggerWorkflow({
    workflowCode: "t4-probe",
    workflowRunId: "wfr_new_0002",
    initiator: { kind: "manual", actorId: "usr_1" },
    payload: { hello: "world" },
    idempotencyKey: "wfr_new_0002"
  });
  assert.equal(result.n8nExecutionId, null);
  assert.equal(result.acceptedAt, "2026-12-14T12:00:00.000Z");
});

await check("配置：默认关闭（N8N_ADAPTER_ENABLED 未置 true）", () => {
  const config = readN8nAdapterConfig({} as NodeJS.ProcessEnv);
  assert.equal(config.enabled, false);
  assert.equal(config.toleranceSeconds, 300);
});

console.log(`\n${passed} checks passed`);
