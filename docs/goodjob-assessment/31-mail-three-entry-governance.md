# 31 · 邮件三入口治理（受控邮件出口网关）实施报告

> 任务依据：24 号边界决策记录 §6.1 **约束 4（正式条款，冻结 2026-12-14）**——n8n 对外邮件/通知必须经 GoodJob 唯一受控出口；必须先治理现有三个邮件发送入口（统一审批、限额、回执、审计、成本归集），再开放适配层调用。**三入口治理完成前，"对外发送归 GoodJob 唯一出口"属目标态而非现状。**
>
> 本报告对应产出：`backend/src/opc/outbound-mail-gateway.ts`（网关实现）、`backend/src/opc/outbound-mail-gateway-test.ts`（单元测试）、`backend/src/server-core.ts`（三入口内部委托网关的挂点）。**未**修改 server.ts、ai-agent.ts；**未**建表/DDL；未 commit。

---

## 1. 三入口现状清单（治理前精确调用链，行号为治理实施时实测值）

### 1.1 入口一：`sendOutboundEmail`（server-core.ts:908，直发 SMTP）

签名：`(user, payload, options?) => Promise<info & { messageId }>`。职责：校验 SMTP 配置 → nodemailer 直发（测试环境 streamTransport）→ 归档「已发送」→ 回 messageId。**本身无台账、无幂等**，台账由调用方选择性补记。

直接调用方（单封低风险直发路径）：

| 调用点 | 路由/场景 |
| --- | --- |
| routes/mail.ts:597 | `/api/profile/test-email`（个人发件配置测试信） |
| routes/mail.ts:685 | `/api/sender-mailboxes/:id/test`（发件邮箱池测试信） |
| routes/mail.ts:959 | `/api/mail-center/send`（邮件中心手工写信） |
| server-core.ts:~7150（outreach summary） | 发信批次总结邮件（发给自己，带附件） |
| server-core.ts:1264（dispatchOutboundEmail 内部委托） | 见入口二 |

### 1.2 入口二：`dispatchOutboundEmail`（server-core.ts:1177，幂等派发通道）

签名：`(store, user, input) => { log, replayed }`。职责：配置校验 → requestId 幂等去重（payloadHash 冲突/不确定态拦截）→ 可选 DNS 认证 → 既有风险保护 `assertOutboundEmailRiskPolicy`（每日限额/同域名窗口/退信率，基于 outboundEmailLogs）→ 落 pending 台账 → 内部委托入口一发送 → 终态写回（sent/uncertain）。

调用方：

| 调用点 | 路由/场景 | input.source |
| --- | --- | --- |
| routes/mail.ts:1668 | `/api/profile/send-development-email` | `profile_send` |
| routes/mail.ts:2054 | `/api/development-email/send`（冻结载荷人工确认后单发） | `development_email_send` |
| routes/leads.ts:600 | `/api/leads/:id/send-email` | `lead_send` |
| routes/prospect-list.ts:282 | 候选单发 | `prospect_send` |
| routes/outreach.ts:539 | `/api/outreach-journey/send`（交互旅程单发） | `journey_stage_send` |
| server-core.ts:4483 | Agent `sendDevelopmentEmail`（T 系 Agent 能力） | `agent_send` |
| server-core.ts:6731 | 发信批次 runtime（lead 目标） | `lead_batch_send` |
| server-core.ts:6763 | 发信批次 runtime（customer 目标） | `development_email_send` |
| server-core.ts:1341（sendProspectBatchEmail 内部委托） | 见入口三 | `prospect_batch_send` |

### 1.3 入口三：`sendProspectBatchEmail`（server-core.ts:1330，候选单发）

签名：`(store, owner, candidate, recipient, subject, body, requestId)`。职责：候选发信资格复核（`assertProspectEmailOutreachEligible`）→ 委托入口二（source=`prospect_batch_send`）→ 更新 owner/candidate 开发信字段 → 登记触点 → 持久化候选。

调用方：

| 调用点 | 路由/场景 |
| --- | --- |
| routes/outreach.ts:529 | 候选手动单发（方案手动名单） |
| server-core.ts:6794 | 发信批次 runtime（candidate 目标） |

**现状结论**：三入口底层路径差异大（直发/幂等派发/资格复核+派发），且无统一审批、无网关级限额（仅入口二有基于台账的既有风险保护）、回执与审计分散在 outboundEmailLogs、无成本归集。**不符合约束 4 的"唯一受控出口"，本任务以策略管道方式收敛。**

---

## 2. 治理方案：策略管道（不强行合并底层）

新建统一网关模块 `backend/src/opc/outbound-mail-gateway.ts`（路径遵守约束 8），提供：

- **pre-send 检查链** `outboundMailGatewayPreSend(ctx)`：审批闸门 → 限额；拒绝抛 `发信保护：…` 错误（该前缀在 `outboundEmailError` 透传白名单内，路由层零改动即可把原因返回前端）。
- **post-send 记录链** `outboundMailGatewayRecordQueued(ctx, messageId)` + `outboundMailGatewayPostSend(ctx, outcome)`：回执 + 审计 + 成本计数。
- **审批挂点** `recordOutboundMailApprovalDecision({ approvalId, decision, approverId, reason })`。
- **观测接口** `getOutboundMailGatewaySnapshot()` / `getOutboundMailCostSnapshot()`。

三入口委托方式（server-core.ts 挂点）：

| 入口 | pre-send | post-send | 备注 |
| --- | --- | --- | --- |
| `sendOutboundEmail` | 函数体内直接挂（校验配置后） | sent/failed | 新增可选参数 `options?: { skipOutboundMailGateway?: boolean }`，外部签名兼容 |
| `dispatchOutboundEmail` | 幂等去重后挂（早于 DNS 认证与既有风险保护） | queued（台账落 pending 后）→ sent/failed | input 新增可选 `entry?` 字段用于入口审计归因；委托入口一时传 `skipOutboundMailGateway: true` 防止双重计数 |
| `sendProspectBatchEmail` | 经入口二委托（其 dispatch 调用传入 `entry: "sendProspectBatchEmail"`） | 经入口二委托 | 资格复核仍在前，网关在派发层统一拦截 |

防双重计数：入口二委托入口一时跳过入口一的网关检查，由入口二代表整条派发链路记账一次。

## 3. 五项能力落地方式

| 能力 | 落地方式（一句话） |
| --- | --- |
| **审批闸门** | 治理开启后，批量/高风险发送（entry=候选批次，或 source 命中 `OUTBOUND_MAIL_GATEWAY_HIGH_RISK_SOURCES` 名单，默认 `prospect_batch_send,lead_batch_send,development_email_send,agent_send`）必须先有审批单放行，否则生成 pending 审批单并拦截；**单封低风险直发路径不受审批影响，保持现状行为**；审批单当前为 memory 实现，接口形状与既有 IAM 三层审批流（iam/approval-service.ts）对接预留 |
| **限额** | 按 发件箱（senderEmail）/ 租户（teamId）/ 时间窗（`OUTBOUND_MAIL_GATEWAY_WINDOW_MINUTES`，默认 60 分钟）的已发送滑动窗口计数（`OUTBOUND_MAIL_GATEWAY_MAILBOX_HOURLY_LIMIT` 默认 200、`OUTBOUND_MAIL_GATEWAY_TENANT_HOURLY_LIMIT` 默认 2000），超限拒绝并在审计留痕；与入口二既有日限额/同域名窗口/退信率保护叠加而非替代 |
| **回执** | 发送结果统一记录三种终态 `sent/failed/queued`（queued=派发通道台账落 pending 阶段），含 messageId、入口、来源、收发件人、时间、错误信息，memory 环形上限 5000 条 |
| **审计** | 每次发送全过程落账：谁（ownerId/teamId）、通过哪个入口（entry+source）、发给谁（senderEmail→to）、什么时间（at）、结果（presend_pass/presend_rejected/approval_pending/queued/sent/failed），memory 环形上限 5000 条 |
| **成本归集** | `getOutboundMailCostSnapshot()` 提供 T16 Cost Ledger 接口位：totalSent + 按入口（sent/failed/queued）+ 按发件箱的发信量计数，**金额换算与模型调用成本归并完全留给 T16** |

配置开关（全部调用时读环境变量，生产行为由配置决定）：

- `OUTBOUND_MAIL_GATEWAY_ENABLED`（默认 `false` = 完全旁路，三入口外部签名与行为不变）
- `OUTBOUND_MAIL_GATEWAY_HIGH_RISK_SOURCES`、`OUTBOUND_MAIL_GATEWAY_MAILBOX_HOURLY_LIMIT`、`OUTBOUND_MAIL_GATEWAY_TENANT_HOURLY_LIMIT`、`OUTBOUND_MAIL_GATEWAY_WINDOW_MINUTES`
- 测试开关 `setOutboundMailGatewayForTest(bool)` / `resetOutboundMailGatewayForTest()`（仅 NODE_ENV=test）

存储约束遵守：回执/审计/审批单/成本计数全部为**模块内 memory store**，无建表/DDL。若评审后需要持久化，字段草案见 §6。

## 4. 与约束 4 的对照表

| 约束 4 要求 | 现状（本任务后） | 状态 |
| --- | --- | --- |
| 必须先治理三个邮件发送入口 | 三入口已全部挂接统一网关（策略管道），五项能力共享 | ✅ 治理完成 |
| 统一审批 | 批量/高风险发送走网关审批闸门（memory 审批单），单封低风险直发保持现状 | ✅（挂点已接，IAM 流对接见 open questions） |
| 统一限额 | 网关级 发件箱/租户/时间窗 限额 + 既有风险保护叠加 | ✅ |
| 统一回执 | 三入口终态统一入网关回执（sent/failed/queued） | ✅ |
| 统一审计 | 谁/入口/收发件人/时间/结果统一落账 | ✅ |
| 成本归集 | T16 接口位已就位（发信量计数） | ✅（金额归 T16） |
| n8n 对外邮件经唯一受控出口 | 网关已具备承载能力，但**适配层 outbound.request 仍按 29 号 §7 返回 503**，开放调用待适配层任务落地 | ⏳ 目标态（前置条件已满足，开放时机归适配层任务） |
| 不得把现状描述为已有统一出口 | 本报告 §1 明确记录治理前现状；对外口径：治理完成即本次产出，开放出口仍待适配层 | ✅ |

## 5. 行为保持与验证结果

- 默认（治理关闭）：三入口外部签名与行为不变——`sendOutboundEmail` 仅追加可选第三参数、`dispatchOutboundEmail` input 仅追加可选 `entry` 字段；网关旁路无任何副作用。
- 单元测试：`backend/src/opc/outbound-mail-gateway-test.ts` 11 项断言全过（覆盖治理关闭旁路、审批闸门 4 项、限额 2 项、回执、审计、成本归集）。
- 回归（`NODE_ENV=test npx tsx` 单跑）：mail-center-test（69 项）、development-email-sender-test、development-email-skill-test（52 项）、sent-folder-archive-test、outreach-email-sequencer-test（105 项）全部通过。
- `npx tsc -p backend/tsconfig.json --noEmit` 通过；`node scripts/repo-index-cli.mjs check` 退出码 0（一致）。
- 未改动：server.ts（无路由挂载）、ai-agent.ts、既有 `assertOutboundEmailRiskPolicy`、outboundEmailLogs 结构。

## 6. open questions

1. **审批单持久化与 IAM 对接**：当前审批单为 memory 实现（重启即失）。若需持久化，建议复用既有 `approval_instances` 表的 business_type 扩展（新增枚举值 `outbound_mail_send`）而非建新表；或建 `opc_outbound_mail_approval` 新表，字段草案：`id/tenant_id/payload_key/entry/source/owner_id/team_id/sender_email/to/subject/request_id/status/decided_at/approver_id/reason/created_at`。**待评审，未建表。**
2. **回执/审计持久化**：网关回执与 outboundEmailLogs 存在信息重叠，是否合并入 outboundEmailLogs（需加 gateway entry/审计事件字段）或独立 memory→MySQL，待 T16/评审裁定。
3. **`development_email_send` 来源复用歧义**：该 source 同时被批次 runtime（server-core.ts:6763，批量高风险）与单封人工确认发送（mail.ts:2054，低风险）使用；默认高风险名单包含它，治理开启后会把单封人工发送一并纳入审批。建议后续拆分 source（如 `development_email_batch_send`）或按 entry+context 细化分类。
4. **测试链注册**：`opc/outbound-mail-gateway-test.ts` 未注册进 backend/package.json test 链（与 T10 的 `opc/agent-registry-test.ts` 同一约定），是否随 opc 模块集成统一注册，待定。
5. **租户维度**：当前单租户，租户限额按 teamId 计数即全局口径；多租户开启后需确认 teamId 粒度是否符合限额预期。
6. **成本金额换算**：T16 Cost Ledger 接入时确认计价口径（按入口? 按发件箱? 失败重试是否计费）。
