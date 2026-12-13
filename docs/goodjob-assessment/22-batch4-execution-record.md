# 批次 4 执行记录：通信与许可分项处置（4.1 WhatsApp / 4.2 Twilio / 4.3 Communication）

- **执行 Agent**：批次 4 执行 Agent（general-purpose-1）
- **执行日期**：2026-12-13
- **基线**：HEAD `1aeb80196b08fe6d05ab52d8101ab8a0d5494d29`（分支 master），回滚 tag `pre-governance-batch4`
- **批准依据**：评估报告 `docs/goodjob-assessment/21-batch4-assessment.md`（基线 1aeb801）；**项目负责人已于 2026-12-13 对 4.1 WhatsApp 整体移除、4.2 Twilio 停用归档、4.3 Communication 整体退出逐项批准**
- **硬约束遵守**：未触碰数据库（全部表保留，含 whatsapp_* / communication_* / training_*）；未修改任何许可文件（LICENSE / NOTICE / THIRD_PARTY_NOTICES.md / LICENSES/）；未 git commit / push（改动已暂存，主控统一提交）
- **变更规模**：166 个文件（1 新增、127 删除、38 修改），+388 / −49,054 行

---

## 4.1 WhatsApp 整体移除（GPL 链专项）

### 引用图谱执行核对（对照 21 号报告 §4.1.2）

执行前逐项 grep 复核，与评估报告一致，另发现报告未列出的 8 处引用（见"意外耦合与超评估引用"节），全部按同一批准范围处置。

### 删除清单（含理由）

| 文件/目录 | 行数/规模 | 理由 |
| --- | --- | --- |
| `whatsapp-plugin/` 整目录 | 118 个跟踪文件（含 GPL-3.0-only 的 package.json、GPLv3 LICENSE、LICENSES/libsignal-GPL-3.0.txt、baileys/libsignal 依赖链 lockfile） | GPL 链实体（libsignal 6.0.0），4.1 方案 A 整体移除。删除保护钩子未拦截 `git rm -r`，一次成功，未启用降级策略 |
| `backend/src/whatsapp-service.ts` | 241 | 全仓唯一 import whatsapp-web.js / twilio 的文件；随渠道移除 |
| `backend/src/whatsapp-followup-sync.ts` | 573 | 评估确认无 GPL import，但消费方只有 routes/communication.ts 与 todo whatsapp-insight 触发链，渠道退出后无存活消费方；4.1 批准范围明确含本文件 |
| `backend/src/whatsapp-followup-sync-test.ts` | — | 被删文件专属测试；backend test 链同步移除该项 |
| `frontend/src/modules/whatsapp.ts` | 487 | WhatsApp 视图/渠道模块。**渠道无关的联系方式辅助函数（whatsAppWebLink / whatsAppEntryHref / whatsAppEntryClass / whatsAppEntryAttrs）逐字迁入 `frontend/src/modules/customers.ts`**——它们只依赖 `customers.whatsapp` 联系方式字段（CRM 数据字段，保留），避免连带删除保留模块的联系方式功能 |

### 解耦清单（逐处 grep 验证后修改）

- `backend/src/server-core.ts`：删侧效 import（:41 whatsapp-followup-sync、:245-246 whatsapp-service/twilioManager）；删 communicationTarget/communicationProxy（http-proxy import 一并删除）、`/whatsapp-plugin/api` 反代挂载、COMMUNICATION_FRONTEND_DIST 静态直 serve、`/whatsapp-plugin/socket.io` ws 反代、TWILIO_* 初始化块（twilioWebhookUrl export 一并删除）、`synchronizeWhatsAppFollowup`（:267-283）
- `backend/src/routes/workspace.ts`：删 `synchronizeWhatsAppFollowup` import 与 3 处 todo 完成同步调用（whatsapp-insight:* 触发键不再产生）
- `frontend/index.html`：`#whatsapp` 视图区块（原 :30239-30268）**HTML 注释包裹**（带 `<!-- 批次4: WhatsApp 已移除(GPL合规), 恢复方式见22号执行记录 -->`），未物理删除
- `frontend/src/prototype-api.ts`：删 modules/whatsapp import、#waThreadSearch/#waNewChatButton/#waThreadNewButton/#waRefreshButton 接线、syncWhatsAppRefresh 调用（`is-whatsapp-view` toggle 保留恒 false，便于恢复）；state.whatsapp* 字段与 models.ts 类型保留（批次 5 表结构镜像）
- `frontend/src/modules/{ai-engine-settings,customer-detail,development-email,leads}.ts`：改从 customers.ts 导入联系方式辅助函数；`frontend/vite.config.ts` 删 /whatsapp-plugin/* 三个开发代理；`frontend/tests/crm.spec.ts` WhatsApp 视图用例改 test.skip、联系中心行断言去视图跳转（批次 2 注释风格）
- 依赖与配置：`backend/package.json` 移除 whatsapp-web.js ^1.34.7（npm install --package-lock-only 同步根 lockfile，twilio 一并见 4.2）；根 `package.json` dev:services / build / test 链移除 whatsapp-plugin 段；根 package-lock.json 移除 packages["whatsapp-plugin"] 与 node_modules/{whatsapp-web.js,node-webpmux,twilio} 子树；`.dockerignore`、`README.md` WhatsApp 集成节改写为"已移除"说明
- 部署层：compose.yml 删 communication/communication-migrate 服务定义、backend WHATSAPP_PLUGIN_* 环境变量、backend/gateway depends_on communication（required:false）、communication_session_key secret、communication_media 卷（加历史注释）；删 `Dockerfile.communication`；`Dockerfile.gateway`、`nginx.conf`、`build-package.sh`、`build-in-docker.sh`、`update-from-svn.sh`、`scripts/build-windows-portable.sh`、`scripts/windows/GoodJob.Runtime.psm1` 移除全部 whatsapp-plugin/Communication 引用

### 许可义务说明（原样记录，不得删改）

> **许可义务说明**：本批移除后 HEAD 不再聚合分发 GPL 代码；历史版本（tag pre-governance-batch4 之前）如曾对外分发需履行 GPL-3.0 源码提供义务。

补充留痕：根级 4 个法务文件（LICENSE、NOTICE、THIRD_PARTY_NOTICES.md、LICENSES/）**未做任何修改**——THIRD_PARTY_NOTICES.md 中关于 whatsapp-plugin/package-lock.json 的表述已随实体移除而过时，按"许可文件一律不修改"约束保留原文，在此标注差异；whatsapp-plugin 目录内的 GPLv3 LICENSE / LICENSES / THIRD_PARTY_NOTICES 随目录整体移除，属 21 号报告第 170 行预期的正常处置（git 历史 tag `pre-governance-batch4` 可完整恢复）。

---

## 4.2 Twilio 停用归档（独立认定）

- **许可核查**（引用 21 号报告 §4.2.1）：`twilio@6.0.2` 为标准 MIT（GitHub twilio/twilio-node LICENSE 原文核对），**无 Copyleft 传染**；与 4.1 的 GPL 链无任何许可关联，未合并认定。
- **实际用途核查**：唯一使用点为 `whatsapp-service.ts`（TwilioManager 类）与 routes/communication.ts 的 4 组消费端点；仅作 WhatsApp Business API 官方通道实现，非短信验证码/短信营销；金方砖未配置 TWILIO_* 凭据，零使用记录（批次 0 已停 communication 服务）。
- **执行动作**：`backend/package.json` 移除 `"twilio": "^6.0.2"`；根 package-lock.json 经 `npm install --package-lock-only` 同步；server-core.ts TWILIO_* 初始化与 twilioWebhookUrl export 删除；`.env.example` 移除 TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN / TWILIO_WEBHOOK_URL；swagger.ts 移除 twilioSignature 安全方案定义与 webhook 豁免行。
- **归档方式**：MIT 许可无传染、零凭据零使用、**git 历史即归档**（tag `pre-governance-batch4` 可整体恢复 whatsapp-service.ts 与相关端点；若未来恢复官方 WhatsApp 通道可低成本重新引入）。
- **残留说明**：`types.ts:969-972`（WhatsAppBinding.bindingMode "twilio-api" / twilioPhoneNumber）、`mysql-store.ts` whatsapp_bindings 表 twilio_phone_number 列、`frontend/src/modules/models.ts` 镜像类型——**属 store/类型层与表结构，批次 5 表清理范围，本批不动**（硬约束：不动数据库）。

---

## 4.3 Communication 模块整体退出（方案甲）

### 删除清单

| 文件 | 规模 | 理由 |
| --- | --- | --- |
| `backend/src/routes/communication.ts` | 1299 行，28 端点 | 模块本体：/api/wecom-command/*（5）、/api/wecom/commands/* 回调、全部 /api/whatsapp/*（会话/绑定/followup-sync/Twilio webhook）。甄别确认文件内**无可剥离的中立通用会话层**（载体全是渠道表），方案乙不成立（21 号报告 §4.3.3） |
| `backend/src/wecom-command-gateway.ts` | 160 | grep 复核：唯一非测试引用方为 routes/communication.ts:21（批次 2 意外耦合收尾） |
| `backend/src/wecom-command-gateway-test.ts`、`wecom-command-http-test.ts` | 2 个 | gateway 专属测试；均未列入 backend test 链（仅 whatsapp-followup-sync-test 在链中） |
| `server.ts` | — | 停注册 registerCommunicationRoutes（:15 import、:44 注册，注释标注批次 4） |

### 解耦清单（逐处 grep 验证）

- **server-core.ts 执行器链**：删 `communicationRequest`（:3811-3851，全部 6 处调用随之消失）、`sendWhatsApp` 执行器（:4589-4640）、`getCommunicationInbox` 执行器（:4727 起）、触达序列停判中的 Communication 未读探测块；`agentExecutionRuntime` 序列发送改为 email-only（`sequence.channel !== "email"` 抛出批次 4 退出说明）
- **ai-agent.ts**：删 `outreach.send_whatsapp`（TOOL_RISKS/TOOL_GUIDANCE/意图分支/审批前锁正文/执行器）与 `communication.get_inbox`（同上）两工具全链；`ui.open_communication` 保留（前端经 `openWhatsAppForContact` 打开官方网页版 WhatsApp，属联系方式字段功能）
- **agent-api-contracts.ts**：删 /api/whatsapp/* 契约 6 条、/api/wecom-command 与 /api/wecom 契约 3 条、路由前缀映射 whatsapp 条目；kb 三条合同文案去"推送 WhatsApp 插件"表述（标注批次 4）
- **agent-api-policy.ts、agent-triggers.ts、agent-goal/turn-decision/skills/knowledge**：**保留**——policy 拒绝规则与触发规则对已删除路由无副作用（事实源 store.whatsappBindings/whatsappMessages 属 store 层保留，恒空无害）；意图语料的 communication 域映射为纯文本分类，不引用已删文件
- **outreach 链**：`routes/outreach.ts` 与 `outreach-sequences.ts` 的 channel z.enum **保留 ["email","communication"]**（创建侧校验仍放行旧渠道入参），发送侧由 server-core email-only 守卫拦截并报批次 4 退出说明——避免扩大 outreach 保留模块的 schema 变更；历史 communication 渠道序列执行时得到明确错误
- **kb-training**（21 号报告范围内的推送分支处置）：`kb-knowledge-base-service.ts` saveEnabledKnowledgeBases 删 pushToPlugin 注入参数，pluginPushed 恒 false / pluginError 常量说明（响应结构兼容）；`routes/kb.ts` 删 pushKbEnabledToPlugin 与新建库推送；`kb-training-test.ts` 第 17/18/19 节用例改写为 CRM 侧断言
- **wecom-push.ts**：**保留**（被 inbound-mail-watcher.ts:15、routes/mail.ts:55、routes/notify.ts:20、routes/outreach.ts:19 引用）；在其 DEFAULT_WECOM_RULES 前加中文注释说明批次 2 leadAds 死开关与批次 4 处置脉络
- **保留链验证**：grep 确认 routes/notify.ts、inbound-mail-watcher.ts、routes/mail.ts、routes/outreach.ts 的 import 完整无损；mail-center-test、sent-folder-archive-test、outreach 系列测试全绿

### 意外耦合与超评估引用（21 号报告未列出，均在批准范围内处置）

| 引用点 | 处置 |
| --- | --- |
| `frontend/src/modules/customers.ts:690` whatsappPluginRequest（fetch /whatsapp-plugin/api）、:727 syncWhatsAppFrameTheme、:736/:750 即刻沟通状态函数；`development-email.ts` ensureInstantCommunicationLoaded（iframe 嵌插件前端） | **保留代码、运行期自然失效**：#whatsapp 视图注释后 qs("#whatsapp .whatsapp-plugin-frame") 返回 null，函数提前返回 no-op；whatsappPluginRequest 供 customer-detail 会话洞察用，插件移除后该请求失败且被 try/catch 吞掉（客户详情正常渲染）。属 CRM 联系方式侧残留死代码，批次 5 衔接点 |
| `frontend/src/modules/{customers,development-email,customer-detail,leads,ai-engine-settings}.ts` 对 modules/whatsapp.ts 辅助函数的依赖 | 辅助函数迁入 customers.ts（见 4.1），保证 `from "./whatsapp"` 残留 import 为 0 |
| `kb-training` 链：routes/kb.ts callPluginTrainingLibrary（候选发布/撤回/试问 /api/v1/training/library*） | 21 号报告仅列 :228-239 推送分支；发布/撤回/试问通道属保留的 kb-training 语料功能，**保留代码**（插件移除后运行期请求失败、用户可见错误），标注为批次 5 衔接评估项 |
| 部署脚本 8 处：Dockerfile.gateway COPY、nginx.conf 5 个 location、build-package.sh / build-in-docker.sh / update-from-svn.sh / build-windows-portable.sh / GoodJob.Runtime.psm1 | 全部移除/改写（见 4.1）；psm1 中 CommunicationPort/CommunicationDataRoot 防火墙与目录基础设施保留（死配置，批次 5 候选） |
| `agent-model-governance-test.ts`（经 agent-benchmark.ts "external-send-approval" 用例） | 原目标走 outreach.send_whatsapp；改用受控触达序列（outreach.create_sequence，external）验证同一"外部发送只确认一次"闭环（ send_development_email 单发在规划期降级为 draft，不满足 external 断言） |
| `agent-runtime-architecture-test.ts:158/163`、`ai-agent-test.ts:322-330` | 架构测试步骤改用 outreach.send_development_email；ai-agent-test 收件箱用例删除（工具已移除） |

---

## 12 清单第 6 节验收清单勾选

### 4.1 WhatsApp（GPL 链专项）
- [x] 核查 GPL 依赖及传递依赖：whatsapp-plugin/package.json = GPL-3.0-only；backend whatsapp-web.js ^1.34.7；libsignal 6.0.0 传递依赖（21 号报告 + 本批 lockfile 复核）
- [x] 查清核心代码直接引用与传递引用：whatsapp-service.ts、whatsapp-followup-sync.ts、routes/communication.ts、compose.yml（另发现前端/部署脚本 8 处超评估引用，逐处解耦记录）
- [x] 确定移除方案（方案 A 整体移除，已批准）并形成许可处置说明（本记录 4.1 节 + GPL 义务原样句）
- [x] 保留全部 LICENSE / NOTICE / 第三方声明（根级 4 文件零修改，git status 核验；whatsapp-plugin 内声明随目录移除属批准范围）
- [x] 不得仅靠关闭 Docker 服务认定风险消除（本批物理删除代码与服务定义，非 profile 隔离）

### 4.2 Twilio（独立核查）
- [x] 单独核查许可证：MIT（twilio-node LICENSE 原文核对，21 号报告 §4.2.1）
- [x] 单独核查实际用途与产品价值：仅 WhatsApp 官方通道实现，零凭据零使用
- [x] 形成独立结论；不与 WhatsApp GPL 风险合并认定

### 4.3 Communication 模块（功能评估）
- [x] 作为功能模块评估整体退出：routes/communication.ts 28 端点 + 相关服务 + compose 两服务定义
- [x] 先停部署（批次 0 legacy-comm profile 隔离）→ 本批物理删除路由/服务/服务定义
- [x] 合法外部数据整合能力不连带删除：notify.ts / wecom-push.ts / inbound-mail-watcher.ts / routes/mail.ts / routes/outreach.ts / cli-ai.ts / market-*/provider-* / CRM 核心 / IAM / 知识库全部保留并验证编译测试

### 批次 4 验收
- [x] 三项各有独立书面结论（21 号报告）与批准记录（2026-12-13 逐项批准）
- [x] 核心 Apache-2.0 分发不混入未审查 GPL 代码（whatsapp-plugin/ 整目录移除，grep 全仓无 libsignal/baileys 残留）
- [x] 许可与版权文件完整保留

---

## 构建与测试结果

| 项 | 命令（全部绕过失效代理） | 结果 |
| --- | --- | --- |
| backend 类型检查 | `npx tsc -p tsconfig.json --noEmit`（backend/） | exit 0 |
| backend 构建 | `npx tsc -p tsconfig.json`（backend/，含 emit） | exit 0 |
| integration-sdk / worker / runner | `npm run build --workspace @goodjob/integration-connector-sdk`、`integration-worker`、`@goodjob/local-runner` | exit 0 ×3 |
| frontend 类型检查 | `npx tsc -b`（frontend/） | exit 0 |
| frontend 构建 | `npx vite build --emptyOutDir false` | exit 0（仅既有 chunk 体积警告） |
| backend 全量测试链 | `npm run test --workspace backend`（self-test、authorization、access-control、integrations×5、ai-model-runtime、agent 系列 14 个、outreach 系列、mail-center、file 系列、order、email-tracking、deploy-config、ai-engine、resource-hub、kb-training×2、auth-plugin-token、lead-assignment、outreach-send-summary、development-email-sender 等） | **链内全部通过**；唯一失败 `ai-engine-cli-compat-test.ts`（Codex CLI 假二进制 spawn，Windows 环境问题）——该测试及其依赖 cli-ai.ts 与 tag pre-governance-batch4 **逐字节一致（git diff 为空）**，与批次 4 无关，属基线既有环境限制；链因该失败中断，其后 14 个测试已逐个补跑全部通过（customer-intake-parse / office-document-text / prospect-dedupe / tender-daily-dedupe / engine-output-contract / resource-hub / customer-activity-edit / customer-contact-visibility / kb-training×2 / auth-plugin-token / lead-assignment / outreach-send-summary / development-email-sender） |
| frontend 自测 | `npm run test --workspace frontend`（self-test + integrations/integration-api-test） | exit 0 |
| grep 复核 | whatsapp-web.js / twilio / whatsapp-service / routes/communication / wecom-command-gateway | 代码引用残留 **0**（残留仅为 store/types 层表结构与镜像类型、执行记录与许可文件提及、运行期死通道注释，均属批次 5 范围或有意保留）；`from "./whatsapp"` 前端残留 import **0** |

---

## 备份与回滚

- **备份路径 / 校验值**：无需数据库备份（未动表）；代码以 git 对象为备份。基线 commit `1aeb801`，变更统计 `git diff --cached --stat`：166 个文件，+388/−49,054 行（127 删、38 改、1 新增）。
- **回滚 tag / 脚本**：`pre-governance-batch4`。整批回滚：主控提交前 `git reset --hard pre-governance-batch4`；提交后用 `git revert`。
- **逐文件 revert**：删除的 127 个文件 `git checkout pre-governance-batch4 -- <path>` 恢复（含 whatsapp-plugin/ 整目录）；修改文件按上文各节清单逐个 `git checkout pre-governance-batch4 -- <path>`；注意 index.html 需保留批次 0 导航注释（整块 revert 后重放批次 0 注释）、package-lock.json 建议整块 revert 后重放依赖移除、crm.spec.ts 的批次 2 注释需保留。
- **回滚演练**：未执行整批回滚演练（表未动、无数据风险）。

---

## 批次 5 衔接点（表清理候选，须另行批准，本批未动任何表）

- **backend 私有表**：`whatsapp_bindings`、`whatsapp_messages`、`wecom_messages`、`wecom_command_endpoints`、`wecom_member_bindings`、`wecom_command_receipts`（mysql-store.ts 建表/装载/持久化代码与 types.ts 类型、data.ts 种子、update-db.mjs 迁移块本批全部保留）
- **whatsapp-plugin 侧共享 MySQL 约 30 张插件私有表**（conversations、messages、contacts、channel_accounts、meta_*、automation_*、conversation_*、followup_sync_*、training_kb_subscriptions、training_library_entries、training_profiles、auto_chat_*、ai_provider_profiles、routing_rules、media_retention_settings、integration_preferences、provider_session_keys、communication_*_migrations 等）——**须与知识库 training 表严格区分**（backend 知识治理表不在其列）
- **代码层衔接**：① customer-detail 会话洞察的 whatsappPluginRequest 死调用；② kb-training 候选发布/撤回/试问对插件的运行期死通道（callPluginTrainingLibrary）；③ store/types 层 WhatsAppBinding/WecomMessage/WecomCommand* 类型与集合；④ psm1 的 CommunicationPort/CommunicationDataRoot 死配置；⑤ postgres 服务与 postgres_password/postgres_data（原为插件 legacy 数据保留）；⑥ THIRD_PARTY_NOTICES.md 过时表述（按许可文件冻结约束未改）

---

## 结论

批次 4 三项处置（4.1 WhatsApp 整体移除、4.2 Twilio 停用归档、4.3 Communication 整体退出）已按项目负责人逐项批准执行完毕：GPL-3.0 链实体（whatsapp-plugin/ 118 文件）与全部通信渠道代码物理移除，核心 Apache-2.0 分发不再含 GPL 代码；保留链（notify / wecom-push / inbound-mail-watcher / mail / outreach / cli-ai / market-* / provider-* / CRM / IAM / 知识库 / 许可文件）零损伤；构建全绿、测试除 1 项基线既有 Windows 环境限制外全绿；数据库零改动。批次 5 表清理候选清单已列明，待另行批准。

## 更新记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-13 | 首版：批次 4 三项执行记录（基线 1aeb801，回滚 tag pre-governance-batch4），待主控统一提交并补登 SHA |
