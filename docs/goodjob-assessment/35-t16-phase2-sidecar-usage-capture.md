# 35 · T16 二期执行记录：直调模型调用旁路 usage 采集收口（双引擎账本闭合）

- **文档编号**: 35
- **日期**: 2026-12-14
- **性质**: 执行记录（T16 一期后续，32 号 Open Question 3 的处置落地）
- **批准记录**: 项目负责人 2026-12-14 批准开工（"按建议批准，开工"，含 D-1~D-12 建表决策按建议批准，见 34 号 v1.1）
- **基线**: HEAD `c534da6`，工作区干净后开工

---

## 1. 任务目标

关闭 V0.5 §3.3 禁止的"平台看不到的模型调用"双账本缺口：此前 routes/*、server-core、prospect-super-search、kb-training、website-contact-ai、prospect-worker、`aiGenerateLeads` 等直调 `callAiModel` / `callAiModelWithWebSearch`，用量完全不经 `store.agentModelCalls` 账本。32 号 OQ-3 明确该批调用点"本阶段未采集，Cost Ledger 统一口径时需决定是否纳入及如何归因"。

**归因决策（本批落定，登记待复核）**：旁路调用归因以 `AiModelConfig` 自带的 `ownerId/teamId` 为准（每个直调点都持有 config，无需层层透传）；`purpose` 新增 `"business"`；`runId` 由已持有任务上下文的调用点可选透传，`agentId/missionId` 暂为空串（与一期一致，待 T10 Registry 接线）。

## 2. 设计（新增 2 + 修改 14 文件，无删除）

| 文件 | 变更 |
| --- | --- |
| `backend/src/opc/model-usage-record.ts`（新增） | 落账底层 `recordTrackedModelCall` + 估算辅助。刻意只依赖 node:crypto 与类型导入，不 import ai-model-runtime，因此 runtime 内部与外层包装器可共用同一口径而不成环 |
| `backend/src/opc/model-usage-tracker.ts`（新增） | `callTrackedModel` / `callTrackedModelWithWebSearch` 包装器：语义与直调完全一致（原样返回/抛错），仅旁挂记账 |
| `backend/src/types.ts` | `AgentModelCallPurpose` 增列 `"business"` |
| `backend/src/ai-model-runtime.ts` | `aiGenerateLeads` 增可选尾参 `usageStore?`，内部 3 处调用（2 web search + 1 普通）经本地 tracked helper 记账；不传时与旧版逐字节等价 |
| `backend/src/ai-search-provider.ts` | `createAiSearchProvider(config, usageStore?)` 透传至 `aiGenerateLeads` |
| `backend/src/prospect-worker-service.ts` | AI 官网发现 web search 记账（`runId` 透传）；`createAiSearchProvider(config, this.store)` |
| `backend/src/prospect-super-search.ts` | AI 轮次扩词记账（`runId=mission.id`） |
| `backend/src/kb-training/kb-training-service.ts` | `KbTrainingDeps` 增可选 `usageStore?`；`runAi` 有 store 时走记账通道，无 store/测试注入路径保持旧语义 |
| `backend/src/routes/kb.ts` | deps 传入 `getStore()` |
| `backend/src/website-contact-ai.ts` | `extractWebsitePublicContactsWithAi` 增可选 `usageStore?`，有则记账、无则旧直调 |
| `backend/src/server-core.ts` | 7 处直调全部改走 tracked 包装器（背调 3、开发信 2、联系方式深挖 2，全部 `getStore()`），websiteContactAiExtractor 传入 store；**仅替换调用表达式，未重构任何函数结构**（遵守 §3.4） |
| `backend/src/routes/customers.ts` | 会议纪要 AI 记账 |
| `backend/src/routes/lead-finder.ts` | 意图解析记账 + AI 搜索 provider 传入 `getStore()` |
| `backend/src/routes/mail.ts` | 开发信 AI 写作记账 |
| `backend/src/routes/tools.ts` | `testAiConfig` 增 store 参数：连接测试（普通 + Web Search）也纳入账本 |
| `backend/package.json` | test 链注册 `opc/model-usage-tracker-test.ts` |

**记账口径**（与 `callGovernedAgentModel` 逐字段对齐）：成功且拿到 provider usage → `usageSource="provider"`、真实 token、估算费用；无 usage → `estimated` 回退；失败 → 估算口径、费用 0、error 前 500 字符，**先落账再原样抛错**。persist 为 fire-and-forget（失败仅 console.error），不改变业务路径延迟语义。

## 3. 收口验证

收口后全仓（除测试、ai-model-runtime 内部实现、治理层、tracker/record 本体）直调点仅剩两处**刻意的无 store 旧语义降级分支**：`kb-training-service.ts:366`（deps 未传 usageStore）与 `website-contact-ai.ts:180`（可选参数缺省）。两条路径均在实际生产调用链中传入 store，生产路径已全部记账。

## 4. 测试结果（全部通过）

- `npx tsc --noEmit`（backend 全量）：通过
- 新增 `opc/model-usage-tracker-test.ts`：6 组断言（provider 口径/估算回退/失败落账+抛错透传/purpose+runId/web search 成败/persist 失败不阻断）通过
- 回归：agent-model-governance、ai-model-runtime、kb-training、prospect-super-search、lead-finder-launch、agent-api-contracts、mail-center（69 项）、customer-activity-edit（31 项）、development-email-sender、prospect-worker-idle-backoff 全绿
- `repo-index-cli check`：一致（端点 585、注册 25 等基线无漂移）
- 未跑：全量 `npm test`（ai-engine-cli-compat 既有环境问题与本批无关，沿一期口径）；Windows 浏览器 e2e（既有环境阻断）

## 5. 范围外登记与残余项

1. **MySQL 列缺失窗口**（32 号 OQ-1 沿用）：`usageSource/totalTokens/agentId/missionId` 4 列增列属 D-11，DDL 随批次 5/建表批次执行；窗口期内 MySQL 模式重启后本批旁路记录同样丢新列（memory 模式无影响）。
2. **估算公式双处维护**：`model-usage-record.ts` 与 `agent-model-governance.ts` 各持一份相同估算公式（刻意不跨模块复用以避免依赖环），调整时必须两处同步——已在两处注释互指。
3. **前端 purpose 展示**：`"business"` 为新枚举值，前端账本视图若按 purpose 硬编码标签可能显示原值；未改前端（本批不动前端，待 UI 迭代统一处理）。
4. **归因接线**：`agentId/missionId` 仍为空串，待 T10 Registry 身份进入执行链后透传（32 号 OQ-5 同源待办）。
5. **预算闸未覆盖旁路**：旁路调用不设预算闸（刻意，不改变既有行为）；若需对 business 用途设预算，属新决策待批。

## 6. 风险与回滚

- 风险：低。所有变更均为"直调 → 等价包装器"替换 + 可选参数，无业务语义变化、无 DDL、无删除。
- 回滚：整体 revert 本批 commit 即可，无数据迁移；旁路产生的 `agentModelCalls` 记录为增量数据，不回滚数据。

## 7. 更新记录

| 版本 | 日期 | 作者 | 变更 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-14 | WorkBuddy（T16 二期执行） | 初版：旁路收口 21 处调用表达式（callAiModel 12 + callAiModelWithWebSearch 9 含 aiGenerateLeads 内部 3 处与 worker/provider 链）；新增 record/tracker 双模块；purpose 增 "business"；测试与索引 check 全绿。 |
