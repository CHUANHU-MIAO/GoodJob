# 32 · T16 第一阶段：真实 Provider usage 采集（采集地基）

| 项目 | 内容 |
| --- | --- |
| 文档编号 | 32 |
| 日期 | 2026-12-14 |
| 状态 | 已实施（T16 第一步；完整 Cost Ledger 未实施） |
| 依据 | 24 号 §6/§6.1（A-9、约束 3、约束 8）、17 号 A-5/M-4、V0.5 §5.6 与 11 清单 #13（真实 Provider usage 采集缺失） |
| 仓库 HEAD（实施时） | `5f0b8ec`（未 commit，改动保留在工作区） |
| 范围声明 | 本阶段只做「真实 usage 采集 + 归因字段 + 接口位预留」；金额换算、账本聚合、n8n 回传归 Cost Ledger 完整实现（后续任务）。未修改 `ai-agent.ts` 执行内核、未修改 `server.ts`、未建表/DDL、未 commit/push、无网络请求。 |

---

## 1. 采集点位置（精确到文件/函数）

| # | 采集点 | 层级 | 说明 |
| --- | --- | --- | --- |
| 1 | `backend/src/ai-model-runtime.ts` → `callAiModel`（anthropic 分支，`onUsage?.(anthropicUsage(data))`） | provider 响应处理层 | Anthropic Messages API 响应解析后透传 usage |
| 2 | `backend/src/ai-model-runtime.ts` → `callAiModel`（gemini 分支，`onUsage?.(geminiUsage(data))`） | 同上 | Gemini generateContent 响应解析后透传 |
| 3 | `backend/src/ai-model-runtime.ts` → `callAiModel`（openai-compatible 分支末尾 `onUsage?.(openAiCompatibleUsage(data))`，覆盖兼容重试/修复重试后的最终响应） | 同上 | OpenAI Chat Completions 及全部兼容网关 |
| 4 | `backend/src/ai-model-runtime.ts` → `callAiModelWithWebSearch`（`onUsage?.(openAiCompatibleUsage(data))`） | 同上 | OpenAI Responses API（`/responses` + web_search） |
| 5 | `backend/src/agent-model-governance.ts` → `callGovernedAgentModel`（成功路径写入 `store.agentModelCalls`，失败路径登记估算口径） | 治理记录层 | 消费回调透传的 usage，落库 `AgentModelCallRecord` |

实现方式：`callAiModel` / `callAiModelWithWebSearch` 仅新增**可选尾参** `onUsage?: AiProviderUsageHandler` 与三/一处只读透传调用；不改变既有返回值、不改变执行逻辑、不影响任何既有调用点（全部旧调用按缺省参数编译与运行）。归一化提取器：`openAiCompatibleUsage` / `anthropicUsage` / `geminiUsage`（均导出，供 Cost Ledger 复用）。

## 2. 各 provider usage 字段映射表

| Provider/协议 | 响应字段位置 | 归一化到 `AiProviderUsage` |
| --- | --- | --- |
| OpenAI Chat Completions 及兼容网关 | `data.usage.prompt_tokens` / `completion_tokens` / `total_tokens` | `promptTokens` / `completionTokens` / `totalTokens`（`total_tokens` 缺失时求和） |
| OpenAI Responses API（含 web search） | `data.usage.input_tokens` / `output_tokens` / `total_tokens` | 同上（`input/output_tokens` 作为 prompt/completion 的等价回退） |
| Anthropic Messages API | `data.usage.input_tokens` / `output_tokens` | `promptTokens` / `completionTokens`；`totalTokens` = 两者之和（`cache_read_input_tokens` 等细分本阶段不拆，见 §6） |
| Gemini generateContent | `data.usageMetadata.promptTokenCount` / `candidatesTokenCount` / `totalTokenCount` | 同上，`totalTokenCount` 缺失时求和 |

降级规则：响应不含可解析 usage（全部为 0/缺失）时，`usageSource = "estimated"`，沿用原 `estimatedTokens`（字符数/3.2）估算；成功且取到 usage 时 `usageSource = "provider"`，`inputTokens/outputTokens` 直接采用真实值（估算口径仍保留在 `estimatedCostUsd` 换算输入，金额换算按任务边界不做）。

## 3. 归因维度覆盖情况（24 号 §6.1 约束 3 五维度逐项对照）

| 约束 3 维度 | 字段 | 覆盖状态 |
| --- | --- | --- |
| 哪个 Agent 发起 | `agentId?: string`（`AgentModelCallRecord` / `callGovernedAgentModel` 输入） | **空位已留、暂为空串**：当前调用链由 `ai-agent.ts` 以用户 actor 发起（`ownerId`/`teamId` 记录发起人），Agent Registry（T10）关联就绪后由调用方透传；本任务未触碰 `ai-agent.ts` |
| 哪个 Mission 使用 | `missionId?: string`（预留）+ 既有 `runId` | **部分覆盖**：`runId` 在 Mission 执行/评估路径即 `run.id`（Mission Run ID）；`turn_*` 轮次判定等非 Mission 调用只有 runId。`missionId` 显式字段已预留，默认空串 |
| 哪个模型/Provider | 既有 `configId` / `provider` / `model` / `routeIndex` | **已覆盖**（既有字段，本阶段未改语义） |
| 实际 Token usage | `usageSource`（`"provider"`/`"estimated"`）+ `totalTokens`（新增），真实值直接写入既有 `inputTokens`/`outputTokens` | **已覆盖**；`usageSource` 区分真实与估算，防止估算口径冒充 provider 口径 |
| 一次业务任务累计成本 / 成本与产出对应 | `agentUsageLedgerFeed()`（只读归一化流水，按 actor/runId/时间过滤） | **接口位预留**：聚合与金额换算归 Cost Ledger（`backend/src/opc/cost-ledger.ts`，约束 8 路径）；n8n 侧模型调用回传统一账本依赖 T13，本阶段不涉及 |

时间戳：既有 `createdAt`（ISO）逐条记录，未新增字段。

## 4. 为 Cost Ledger 预留的接口位

1. `agent-model-governance.ts` → `agentUsageLedgerFeed(store, actor, { runId?, sinceIso? })`：只读输出归一化 usage 行（`recordId/createdAt/agentId/missionId/runId/purpose/provider/model/configId/usageSource/promptTokens/completionTokens/totalTokens/estimatedCostUsd/success`）。Cost Ledger 可直接以此作为 GoodJob 侧输入流，本函数不做换算与聚合。
2. `ai-model-runtime.ts` → 导出 `AiProviderUsage`、`AiProviderUsageHandler`、`openAiCompatibleUsage` / `anthropicUsage` / `geminiUsage`：Cost Ledger 若需覆盖治理层之外的模型调用点（如 `prospect-super-search.ts`、`server-core.ts` 直调 `callAiModel` 的路径），可复用同一套提取器，无需二次实现映射。
3. `AgentModelCallRecord` 新增可选字段 `usageSource/totalTokens/agentId/missionId`（`types.ts:174-203` 附近）：Cost Ledger 建表时按下表草案转列。

## 5. MySQL 持久化字段草案（未执行 DDL，按 24 号纪律待评审）

现有 `agent_model_calls` 表列不含新字段；`mysql-store.ts` 写入路径本阶段未改（新字段仅 memory store 落库，MySQL `replaceRows` 会忽略）。Cost Ledger 建表评审时建议对 `agent_model_calls` 增列：

```
usage_source   VARCHAR(16)  NOT NULL DEFAULT 'estimated'  -- provider | estimated
total_tokens   INT UNSIGNED NOT NULL DEFAULT 0
agent_id       VARCHAR(64)  NOT NULL DEFAULT ''           -- Agent Registry 关联
mission_id     VARCHAR(64)  NOT NULL DEFAULT ''           -- Mission 归因（run_id 之外的显式维度）
```

## 6. Open questions

1. **MySQL 列缺失窗口**：在上述增列评审通过前，MySQL 模式下重启后 `usageSource/totalTokens/agentId/missionId` 会随 `replaceRows` 重写丢失；期间账本只能拿到估算口径。是否在 Cost Ledger 任务内一次性完成增列，还是先接受 memory-only 窗口，待负责人裁定。
2. **Anthropic cache 细分**：`cache_read_input_tokens`/`cache_creation_input_tokens` 价格通常低于普通 input；本阶段合并计入口径，Cost Ledger 换算时是否拆列，留待其设计。
3. **直调 `callAiModel` 的旁路调用点**：`prospect-super-search.ts`、`server-core.ts`、`routes/*` 等约 10 处直接调用 `callAiModel`/`callAiModelWithWebSearch`，不经过 `callGovernedAgentModel`，本阶段未采集其 usage（未触碰这些调用点）；Cost Ledger 统一口径时需决定是否纳入及如何归因。
4. **n8n 侧模型调用回传**（约束 3 明文要求覆盖两侧）：格式与回传通道依赖 T13 适配层，`agentUsageLedgerFeed` 的行结构可作为 n8n 回传记录的对齐目标。
5. **Agent Registry 归因接线**：`agentId` 透传需 T10 Registry 的 Agent 身份进入执行链；本阶段留空位，接线时仅改 `ai-agent.ts` 调用点传参（透传，非内核改动）。
