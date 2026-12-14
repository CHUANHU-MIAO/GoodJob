import assert from "node:assert/strict";
import {
  getOutboundMailCostSnapshot,
  getOutboundMailGatewaySnapshot,
  outboundMailGatewayPostSend,
  outboundMailGatewayPreSend,
  outboundMailGatewayRecordQueued,
  outboundMailGatewaySettings,
  recordOutboundMailApprovalDecision,
  resetOutboundMailGatewayForTest,
  setOutboundMailGatewayForTest,
  type OutboundMailGatewayContext
} from "./outbound-mail-gateway.js";

// ---------------------------------------------------------------------------
// 受控邮件出口网关单元测试（24 号 §6.1 约束 4 · 邮件三入口治理）
//
// 覆盖：治理关闭旁路（行为保持）、审批闸门、限额（发件箱/租户/时间窗）、
// 回执（成功/失败/队列中）、审计、成本归集接口位。
// 网关是独立 memory 模块，不依赖 CrmStore / 数据库。
// ---------------------------------------------------------------------------

let passed = 0;
async function check(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed += 1;
  console.log(`ok ${passed} - ${name}`);
}

function context(overrides: Partial<OutboundMailGatewayContext> = {}): OutboundMailGatewayContext {
  return {
    entry: "sendOutboundEmail",
    source: "",
    ownerId: "usr_1",
    teamId: "team_1",
    senderEmail: "sales@goodjob.example.test",
    recipient: "buyer@acme.test",
    subject: "合作洽谈",
    requestId: "",
    ...overrides
  };
}

function withGatewayEnabled(fn: () => void | Promise<void>) {
  process.env.NODE_ENV = "test";
  setOutboundMailGatewayForTest(true);
  return Promise.resolve().then(fn).finally(() => {
    resetOutboundMailGatewayForTest();
  });
}

// ── 行为保持：治理关闭时完全旁路 ───────────────────────────────────────────

await check("治理关闭：pre-send 不抛错、不留痕（默认生产/测试行为不变）", async () => {
  resetOutboundMailGatewayForTest();
  assert.equal(outboundMailGatewaySettings().enabled, false);
  await outboundMailGatewayPreSend(context());
  outboundMailGatewayPostSend(context(), { status: "sent", messageId: "<m@x>" });
  outboundMailGatewayRecordQueued(context(), "<m@x>");
  const snapshot = getOutboundMailGatewaySnapshot();
  assert.equal(snapshot.receipts.length, 0);
  assert.equal(snapshot.audit.length, 0);
  assert.equal(snapshot.cost.totalSent, 0);
});

await check("治理关闭：批量/高风险来源也不拦截（三入口外部行为完全不变）", async () => {
  resetOutboundMailGatewayForTest();
  await outboundMailGatewayPreSend(context({ entry: "sendProspectBatchEmail", source: "prospect_batch_send" }));
  assert.equal(getOutboundMailGatewaySnapshot().audit.length, 0);
});

// ── 审批闸门 ───────────────────────────────────────────────────────────────

await check("审批闸门：治理开启后，单封低风险直发不受审批影响（保持现状行为）", async () => {
  await withGatewayEnabled(async () => {
    await outboundMailGatewayPreSend(context());
    const audit = getOutboundMailGatewaySnapshot().audit;
    assert.equal(audit.length, 1);
    assert.equal(audit[0].event, "presend_pass");
  });
});

await check("审批闸门：批量/高风险发送无审批单时被拦截并生成待审批单", async () => {
  await withGatewayEnabled(async () => {
    const ctx = context({ entry: "sendProspectBatchEmail", source: "prospect_batch_send", requestId: "req_1" });
    await assert.rejects(() => outboundMailGatewayPreSend(ctx), /发信保护：.*审批/);
    const snapshot = getOutboundMailGatewaySnapshot();
    assert.equal(snapshot.approvals.length, 1);
    assert.equal(snapshot.approvals[0].status, "pending");
    assert.equal(snapshot.approvals[0].entry, "sendProspectBatchEmail");
    assert.equal(snapshot.audit[0].event, "approval_pending");
  });
});

await check("审批闸门：审批放行后同内容重试通过；驳回后重试仍被拦截", async () => {
  await withGatewayEnabled(async () => {
    const ctx = context({ entry: "sendProspectBatchEmail", source: "prospect_batch_send", requestId: "req_2" });
    await assert.rejects(() => outboundMailGatewayPreSend(ctx));
    const approvalId = getOutboundMailGatewaySnapshot().approvals[0].id;
    // 重试（未处理）仍然被拦截，且命中同一张审批单不重复建单
    await assert.rejects(() => outboundMailGatewayPreSend(ctx));
    assert.equal(getOutboundMailGatewaySnapshot().approvals.length, 1);
    recordOutboundMailApprovalDecision({ approvalId, decision: "approved", approverId: "usr_admin", reason: "批次放行" });
    await outboundMailGatewayPreSend(ctx);
    // 另一封被驳回
    const ctx2 = context({ entry: "sendProspectBatchEmail", source: "prospect_batch_send", requestId: "req_3", recipient: "other@acme.test" });
    await assert.rejects(() => outboundMailGatewayPreSend(ctx2));
    const rejectionId = getOutboundMailGatewaySnapshot().approvals.find((item) => item.requestId === "req_3")!.id;
    recordOutboundMailApprovalDecision({ approvalId: rejectionId, decision: "rejected", approverId: "usr_admin", reason: "名单待复核" });
    await assert.rejects(() => outboundMailGatewayPreSend(ctx2), /已被驳回/);
  });
});

await check("审批闸门：高风险按 source 名单识别（lead_batch_send 等 dispatch 来源）", async () => {
  await withGatewayEnabled(async () => {
    await assert.rejects(() => outboundMailGatewayPreSend(context({ source: "lead_batch_send", requestId: "req_4" })));
    await assert.rejects(() => outboundMailGatewayPreSend(context({ source: "agent_send", requestId: "req_5" })));
  });
});

// ── 限额：发件箱 / 租户 / 时间窗 ───────────────────────────────────────────

await check("限额：发件箱窗口限额超限拒绝并留痕，换发件箱不受影响", async () => {
  await withGatewayEnabled(async () => {
    process.env.OUTBOUND_MAIL_GATEWAY_MAILBOX_HOURLY_LIMIT = "2";
    process.env.OUTBOUND_MAIL_GATEWAY_WINDOW_MINUTES = "60";
    try {
      const ctx = context();
      outboundMailGatewayPostSend(ctx, { status: "sent", messageId: "<a@x>" });
      outboundMailGatewayPostSend(ctx, { status: "sent", messageId: "<b@x>" });
      await assert.rejects(() => outboundMailGatewayPreSend(ctx), /发件邮箱 sales@goodjob.example.test 在 60 分钟窗口内已达 2 封/);
    } finally {
      delete process.env.OUTBOUND_MAIL_GATEWAY_MAILBOX_HOURLY_LIMIT;
      delete process.env.OUTBOUND_MAIL_GATEWAY_WINDOW_MINUTES;
    }
    const audit = getOutboundMailGatewaySnapshot().audit;
    assert.equal(audit[0].event, "presend_rejected");
    // 换发件箱可继续发送
    await outboundMailGatewayPreSend(context({ senderEmail: "sales-b@goodjob.example.test" }));
  });
});

await check("限额：租户窗口限额独立计数，失败发送不计入已发送量", async () => {
  await withGatewayEnabled(async () => {
    process.env.OUTBOUND_MAIL_GATEWAY_TENANT_HOURLY_LIMIT = "3";
    try {
      const ctx = context();
      outboundMailGatewayPostSend(ctx, { status: "failed", messageId: "<f@x>", error: "SMTP down" });
      outboundMailGatewayPostSend(ctx, { status: "sent", messageId: "<c@x>" });
      outboundMailGatewayPostSend(ctx, { status: "sent", messageId: "<d@x>" });
      outboundMailGatewayPostSend(context({ senderEmail: "other@goodjob.example.test" }), { status: "sent", messageId: "<e@x>" });
      await assert.rejects(() => outboundMailGatewayPreSend(ctx), /当前租户在 60 分钟窗口内已达 3 封/);
    } finally {
      delete process.env.OUTBOUND_MAIL_GATEWAY_TENANT_HOURLY_LIMIT;
    }
    const audit = getOutboundMailGatewaySnapshot().audit;
    assert.equal(audit[0].event, "presend_rejected");
    assert.match(audit[0].detail, /租户 team_1/);
  });
});

// ── 回执 ───────────────────────────────────────────────────────────────────

await check("回执：成功/失败/队列中三种终态统一记录，字段完整", async () => {
  await withGatewayEnabled(async () => {
    const ctx = context({ entry: "dispatchOutboundEmail", source: "mail_center", requestId: "req_9" });
    outboundMailGatewayRecordQueued(ctx, "<q@x>");
    outboundMailGatewayPostSend(ctx, { status: "sent", messageId: "<q@x>" });
    outboundMailGatewayPostSend(context({ requestId: "req_10" }), { status: "failed", messageId: "<x@x>", error: "SMTP认证失败" });
    const receipts = getOutboundMailGatewaySnapshot().receipts;
    assert.equal(receipts.length, 3);
    const queued = receipts.find((item) => item.status === "queued")!;
    assert.equal(queued.messageId, "<q@x>");
    assert.equal(queued.entry, "dispatchOutboundEmail");
    assert.equal(queued.source, "mail_center");
    assert.equal(queued.to, "buyer@acme.test");
    assert.ok(queued.at);
    const failed = receipts.find((item) => item.status === "failed")!;
    assert.equal(failed.error, "SMTP认证失败");
    assert.ok(receipts.every((item) => ["sent", "failed", "queued"].includes(item.status)));
  });
});

// ── 审计 ───────────────────────────────────────────────────────────────────

await check("审计：谁、通过哪个入口、发给谁、什么时间、结果全部落账", async () => {
  await withGatewayEnabled(async () => {
    const ctx = context({ entry: "sendProspectBatchEmail", source: "prospect_batch_send", requestId: "req_11" });
    await assert.rejects(() => outboundMailGatewayPreSend(ctx));
    const approvalId = getOutboundMailGatewaySnapshot().approvals[0].id;
    recordOutboundMailApprovalDecision({ approvalId, decision: "approved", approverId: "usr_admin" });
    outboundMailGatewayRecordQueued(ctx, "<s@x>");
    outboundMailGatewayPostSend(ctx, { status: "sent", messageId: "<s@x>" });
    const audit = getOutboundMailGatewaySnapshot().audit;
    assert.equal(audit.length, 4); // approval_pending → presend_pass → queued → sent
    for (const record of audit) {
      assert.equal(record.ownerId, "usr_1");
      assert.equal(record.teamId, "team_1");
      assert.equal(record.entry, "sendProspectBatchEmail");
      assert.equal(record.to, "buyer@acme.test");
      assert.equal(record.senderEmail, "sales@goodjob.example.test");
      assert.equal(record.requestId, "req_11");
      assert.ok(record.at);
    }
    assert.deepEqual(audit.map((item) => item.event), ["sent", "queued", "presend_pass", "approval_pending"]);
    assert.equal(audit.find((item) => item.event === "approval_pending")!.approvalId, approvalId);
  });
});

// ── 成本归集（T16 Cost Ledger 接口位） ─────────────────────────────────────

await check("成本归集：按入口/发件箱计发信量，只计成功，金额换算留给 T16", async () => {
  await withGatewayEnabled(async () => {
    const batch = context({ entry: "sendProspectBatchEmail", source: "prospect_batch_send" });
    outboundMailGatewayPostSend(batch, { status: "sent", messageId: "<1@x>" });
    outboundMailGatewayPostSend(batch, { status: "failed", messageId: "<2@x>", error: "boom" });
    outboundMailGatewayPostSend(context({ senderEmail: "other@goodjob.example.test" }), { status: "sent", messageId: "<3@x>" });
    const cost = getOutboundMailCostSnapshot();
    assert.equal(cost.totalSent, 2);
    assert.deepEqual(cost.byEntry.sendProspectBatchEmail, { sent: 1, failed: 1, queued: 0 });
    assert.equal(cost.bySender["sales@goodjob.example.test"], 1);
    assert.equal(cost.bySender["other@goodjob.example.test"], 1);
    assert.match(cost.note, /T16/);
  });
});

console.log(`\n${passed} checks passed`);
