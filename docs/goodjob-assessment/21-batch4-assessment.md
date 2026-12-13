# 批次 4 评估报告：通信与许可分项审查（4.1 WhatsApp / 4.2 Twilio / 4.3 Communication）

- **评估 Agent**：批次 4 评估 Agent（general-purpose-1，只读评估，未修改任何代码）
- **评估日期**：2026-12-13
- **基线 commit**：`1aeb80196b08fe6d05ab52d8101ab8a0d5494d29`（`git rev-parse HEAD` 复核一致，工作区干净）
- **评估方法**：grep/文件阅读（引用图谱）、package-lock.json 许可字段核查、npmjs.com / GitHub raw LICENSE 元数据核对（WebFetch）；未运行构建、未安装依赖、未提交
- **性质**：本报告仅供项目负责人**逐项**批准（4.1/4.2/4.3 三项**分别核查、分别结论，不合并认定**，对应 12 清单第 0 节硬约束与第 6 节）
- **客观现状（批次 0 已确认）**：`deploy/docker-compose/compose.yml` 已将 `communication`（:222，profile `legacy-comm`）与 `communication-migrate`（:147，profiles 含 `legacy-comm`）隔离到 legacy-comm profile，默认不启动；backend/gateway 对其 `depends_on` 均带 `required: false`（:207、:266）。但 12 清单 §4.1 明确：**不得仅靠关闭 Docker 服务认定风险消除**，故本报告仍做全链核查。

---

## 4.1 WhatsApp（GPL 链专项）

### 4.1.1 许可链事实清单

| 层级 | 组件 | 版本 | 许可证 | 证据 |
| --- | --- | --- | --- | --- |
| 插件本体 | `whatsapp-crm-plugin`（whatsapp-plugin/） | 0.1.0 | **GPL-3.0-only**（package.json:5） | `whatsapp-plugin/package.json:5`；目录内 `LICENSE` 为 GPLv3 全文 |
| 插件许可配套 | LICENSES/、THIRD_PARTY_NOTICES.md | — | Baileys-MIT.txt、libsignal-GPL-3.0.txt；TPN 明确"本服务自身使用 GPL-3.0-only，原因是运行时依赖链包含 GPL-3.0 的 libsignal" | `whatsapp-plugin/THIRD_PARTY_NOTICES.md` |
| 插件依赖 | `@whiskeysockets/baileys` | 7.0.0-rc13 | **MIT**（lockfile 无 license 字段 → 已查 npm 元数据确认：npm 页面 License 节载明 "Copyright (c) 2025 Rajeh Taher/WhiskeySockets. Licensed under the MIT License: …"） | `whatsapp-plugin/package-lock.json`（node_modules/@whiskeysockets/baileys，license 字段缺失）+ npmjs.com/package/@whiskeysockets/baileys/v/7.0.0-rc13 |
| 插件依赖 | **`libsignal`** | 6.0.0 | **GPL-3.0**（lockfile 明确记录） | `whatsapp-plugin/package-lock.json`（node_modules/libsignal，license: GPL-3.0）；`whatsapp-plugin/LICENSES/libsignal-GPL-3.0.txt` |
| 插件依赖 | `whatsapp-rust-bridge` | 0.5.4 | lockfile 无 license 字段；TPN 记录 MIT —— **建议发布前以 npm 元数据复核**（本次未另行确认，标注留痕） | `whatsapp-plugin/package-lock.json` + TPN 表 |
| CRM 后端依赖 | `whatsapp-web.js` | ^1.34.7（实际 1.34.7） | **Apache-2.0**（lockfile 记录） | `backend/package.json:149`；根 `package-lock.json`（node_modules/whatsapp-web.js，license: Apache-2.0） |
| 后端传递依赖 | `node-webpmux` | 3.2.1 | **LGPL-3.0-or-later**（lockfile 记录；whatsapp-web.js 的媒体传递依赖） | 根 `package-lock.json` |
| 后端依赖 | `twilio` | 6.0.2 | MIT（见 4.2，独立认定） | 根 `package-lock.json`；GitHub twilio/twilio-node LICENSE |

未发现 `@privacyresearch/` 系列 libsignal 变体；GPL 链唯一入口是 `libsignal@6.0.0`（经 `@whiskeysockets/baileys` 引入），**仅存在于 whatsapp-plugin 子目录内**。

### 4.1.2 引用图谱（路径:行号）

**核心 Apache-2.0 代码（backend/）对 whatsapp-web.js / twilio 的静态 import：**

- `backend/src/whatsapp-service.ts:1-2`（`import whatsappWeb from "whatsapp-web.js"`）、`:4`（`import twilio from "twilio"`）——**全仓唯一** import 这两个包的文件
- `backend/src/routes/communication.ts:25`（import `twilioManager, whatsappWebManager`）、`:15`（import `../whatsapp-followup-sync.js`）
- `backend/src/server-core.ts:41`（侧效 import whatsapp-followup-sync）、`:245-246`（侧效 import whatsapp-service + `twilioManager`）、`:349-353`（`/whatsapp-plugin/api` → communicationProxy HTTP 反代）、`:7060-7076`（`COMMUNICATION_FRONTEND_DIST` 存在时由 backend 直接 serve 插件前端静态产物）、`:7095-7099`（socket.io ws 反代）、`:3685-3691`（TWILIO_* 环境变量初始化）、`:267-283`（`synchronizeWhatsAppFollowup`，todo triggerKey `whatsapp-insight:*`）
- `backend/src/server.ts:15,44`（注册 `registerCommunicationRoutes`）
- `whatsapp-followup-sync.ts:1-6`：**不 import 任何 GPL/whatsapp-web.js/twilio 包**（仅 zod/crypto/ai-model-runtime/cli-ai/store），是 CRM 侧纯业务逻辑
- Agent 层：`agent-api-contracts.ts:677-680,696,1195`（whatsapp 端点合同与路由前缀）、`agent-api-policy.ts:28-29,50`、`ai-agent.ts:52,157,200,367,2363-2366`（`outreach.send_whatsapp` 工具）、`server-core.ts:4589-4615,6801`（runtime.sendWhatsApp 执行器）、`agent-triggers.ts:71-82`（读 `store.whatsappBindings/whatsappMessages` 产生未读/回复触发事实）、`agent-goal.ts:126,202`、`agent-turn-decision.ts:72,101`、`agent-skills.ts:111`、`agent-knowledge.ts:302,318`（意图语料/域映射）
- workspace：`routes/workspace.ts:25,822,855,943`（todo 完成时调 `synchronizeWhatsAppFollowup`）
- 知识库联动：`kb-training/kb-knowledge-base-service.ts:228-239`（语料 HTTP 推送到 WhatsApp 插件）、`agent-api-contracts.ts:1159-1175`（kb-training 三条合同文案提及插件）
- 其他：`auth.ts:22`（插件专用令牌 1 个月）、`routes/auth.ts:40`（plugin 登录类型）、`resource-hub.ts:10`、`cli-ai.ts:15-19`（注释称源自 whatsapp-plugin cli-engine 移植，**但 cli-ai 同时被 `kb-training-service.ts:2`、`routes/mail.ts:20` 引用，不能随 WhatsApp 移除**）、`swagger.ts:418,2855-2859`
- store/types 层：`types.ts:969-972`（WhatsAppBinding 含 bindingMode/twilioPhoneNumber）、`mysql-store.ts:135`（类型 import）、`:1946-1947,2096-2097`（装载）、`:6227-6256`（建表 whatsapp_bindings/whatsapp_messages）、`:12456-12487`（loadWhatsAppBindings/Messages）、`:12793-12794`（persist）；`data.ts:142,147`（种子数据）
- **whoami 层**：backend/src 无 whoami 文件；`store.ts`/`mysql-store.ts` 对 whatsapp 会话/消息表的引用即上列 mysql-store 各点（建表/装载/持久化），无其他模块直接写这两张表

**compose/部署层：**

- `deploy/docker-compose/compose.yml:147`（communication-migrate）、`:222-250`（communication 服务，image `goodjobcrm-communication`，expose 3100，profile legacy-comm）、`:102-103`（backend 环境 `WHATSAPP_PLUGIN_INTERNAL_URL=http://communication:3100`、`WHATSAPP_PLUGIN_PORT=3100`）
- `deploy/docker-compose/Dockerfile.communication:1-20`：**以 whatsapp-plugin/package.json + dist-server 构建镜像**——compose 的 `communication` 服务实质就是 whatsapp-plugin 的生产形态
- 根 `package.json:10,19,20`：`dev:services`/`build`/`test` 链以 `npm --prefix whatsapp-plugin` 串联（**不在 npm workspaces 内**，workspaces 仅 5 个核心包）

**前端现状：**

- 导航按钮已批次 0 注释隐藏（`frontend/index.html:26377-26384`，"批次0: 导航降级（即刻沟通/WhatsApp）"）
- 视图区块 `#whatsapp` **仍在且未注释**（`frontend/index.html:30239` 起，含"非官方 Baileys 协议库"风险提示条）
- `frontend/src/modules/whatsapp.ts`（487 行）仍存在，被 `prototype-api.ts:69` import，`prototype-api.ts:214-217`（whatsappThreads/Messages/Binding/Modes 状态）、`:4363,4523`（视图接线）仍在
- 批次 2 已删 `modules/social.ts`，与 whatsapp 无关；批次 2 后 frontend 其余 whatsapp 引用多为 `customer.whatsapp` **联系方式字段**（customers/customer-detail/leads 等），属 CRM 数据字段而非渠道功能

### 4.1.3 分层结论

| 层级 | 判定 | 说明 |
| --- | --- | --- |
| (a) 核心 Apache-2.0 代码对 GPL 代码的静态 import 依赖 | **不存在** | backend 核心（Apache-2.0）静态 import 的只有 whatsapp-web.js（Apache-2.0）、twilio（MIT）；GPL 链（libsignal）仅出现在 whatsapp-plugin 内部，核心代码对其零 import。唯一注意点：whatsapp-web.js 的传递依赖 node-webpmux 为 **LGPL-3.0-or-later**（npm 依赖形态，非 GPL 传染，保留许可声明即可） |
| (b) 运行时/网络边界交互 | **存在，风险较低** | 进程分离（独立容器、独立 Node 进程）；交互仅 HTTP 反代 + socket.io/ws + 插件推 CRM 的 followup-sync HTTP 端点；另共享同一 MySQL 库（数据交换，非代码链接）。有两个弱化"纯网络边界"的点：① backend 可直接 serve 插件前端静态产物（server-core.ts:7060，受 `COMMUNICATION_FRONTEND_DIST` 环境变量控制）；② 同一仓库、同一 compose 项目、同一构建链聚合发布 |
| (c) 独立插件仓库性质 | **构成"独立程序"聚合体的依据较强，但非天然合规豁免** | whatsapp-plugin 有独立 package.json/lockfile/LICENSE（GPLv3 全文）/THIRD_PARTY_NOTICES，不在 npm workspaces，独立构建产物（dist-server）。若以独立仓库+制品分发，属典型"独立程序各自授权"格局；当前单仓聚合发布时，整体仓库分发须对 whatsapp-plugin 目录履行 GPL-3.0 义务（提供对应源码、保留声明——现状已保留 LICENSE/LICENSES/TPN）。另有与许可正交的**业务合规风险**：Baileys 为非官方协议库，npm 页面自述不隶属 WhatsApp、违反其 ToS 有封号风险（前端风险条也已自述） |

### 4.1.4 候选处置方案对比

| | 方案 A：整体移除（推荐） | 方案 B：隔离（独立仓库 + 独立进程 + 进程间仅网络接口） |
| --- | --- | --- |
| 做法 | 删除 whatsapp-plugin 目录及核心侧全部 whatsapp 通道代码（路由随 4.3 一并处置）；4.3 批次内执行 | whatsapp-plugin 迁出为独立 GPL 仓库、独立制品；核心侧保留/收紧为纯 HTTP 反代调用，关闭静态产物直 serve；默认不部署 |
| 许可效果 | Apache-2.0 分发彻底不含 GPL/LGPL 代码，唯一彻底消除方式 | 合规可行：独立程序 + 网络边界；但须长期维护"聚合分发仍需附 GPL 源码获取方式"的纪律，且 Baileys 非官方通道的 ToS/封号风险仍在 |
| 需改动/删除文件（核心侧） | `whatsapp-plugin/`（整目录）；`backend/src/whatsapp-service.ts`（241 行）；`backend/src/routes/communication.ts`（随 4.3）；`server-core.ts:41,245-246,349-353,3685-3691,4589-4615,6801,7060-7099`；`server.ts:15,44`；`agent-api-contracts.ts` whatsapp 条目、`agent-api-policy.ts:28-29,50`；`ai-agent.ts` outreach.send_whatsapp 及意图语料；`agent-triggers.ts:71-82`（communication_unread 触发源）；`workspace.ts` synchronizeWhatsAppFollowup 三处调用；`kb-knowledge-base-service.ts` 插件推送分支；`frontend/src/modules/whatsapp.ts`、`prototype-api.ts` whatsapp 接线、`index.html` #whatsapp 视图区块；`backend/package.json:149`（whatsapp-web.js）；`compose.yml` communication 两服务 + Dockerfile.communication + entrypoint；根 `package.json:10,19,20`；`update-db.mjs` whatsapp_bindings 迁移块；`.env.example`（WHATSAPP_PLUGIN_*、TWILIO_*） | 上述"核心侧"仅做：`server-core.ts:7060-7099` 静态直 serve 关闭（改由插件容器自持）、whatsapp-plugin 迁出目录、根 package.json 去 prefix 引用；其余反代与数据链保留 |
| 表依赖 | `whatsapp_bindings`、`whatsapp_messages`（backend，mysql-store.ts:6227/6245）→ 批次 5 候选；插件侧约 30 张表（见 7 节清单）→ 批次 5 候选 | 表结构不动 |
| 风险等级 | 执行风险低（引用面已摸清，无静态 GPL import 需要解链）；业务上放弃 WhatsApp 渠道 | 长期合规纪律风险中等；执行改动小 |

**4.1 独立结论（建议）：方案 A 整体移除**（若项目负责人希望保留 WhatsApp 官方通道能力，可选 B 但须同步把通道限定为 Meta 官方 Cloud API、剥离 Baileys/libsignal——该变体工作量接近 A，需另行评估）。本结论**不涉及** Twilio 与 Communication 中立能力的认定。

---

## 4.2 Twilio（独立核查，不与 GPL 合并认定）

### 4.2.1 许可事实

- `backend/package.json:148`：`"twilio": "^6.0.2"`；根 `package-lock.json`：`node_modules/twilio | 6.0.2 | license: MIT`
- GitHub twilio/twilio-node LICENSE（raw.githubusercontent.com，main 分支）原文：**"MIT License Copyright (C) 2023, Twilio, Inc. Permission is hereby granted, free of charge…"**（标准 MIT 全文，无附加条款）
- 结论：**MIT，无 Copyleft 传染**。Twilio 本身是外部 SaaS（Twilio 云服务，按账号 SID/AuthToken 凭据接入、按消息/号码计费），SDK 许可与 SaaS 服务条款相互独立，服务条款属商务范畴非本仓许可风险。

### 4.2.2 实际用途

- **唯一使用点**：`backend/src/whatsapp-service.ts:4`（`import twilio from "twilio"`）+ `TwilioManager` 类（:154-241：sendMessage/sendTemplateMessage/validateWebhook/getOrCreateWebhook）
- 路由消费：全部在 `routes/communication.ts`——`:822`（binding-modes 探测）、`:722-725`（twilio-api 模式出站发送）、`:983-1034`（`/api/whatsapp/binding/twilio/start` 绑定）、`:1223-1280`（`/api/whatsapp/webhook/twilio` 收件 webhook + TwiML 应答）
- 初始化：`server-core.ts:3685-3691`（读 `TWILIO_ACCOUNT_SID/TWILIO_AUTH_TOKEN/TWILIO_WEBHOOK_URL`）；凭据配置 `.env.example:120-122`
- 用途定性：Twilio 在本仓仅作为 **WhatsApp Business API 官方通道**的发送/收件实现（收发对象是 `whatsapp:+号码`），**不是短信验证码、不是短信营销、无 SMS OTP 场景**；会产生真实对外发送行为（受 `assertCrmOutreachEligible` 等外发闸约束，仅限已绑定的企业号码）；未配置凭据时 `isInitialized()` 为 false、端点返回"Twilio 未配置"，默认惰性
- 金方砖目标场景价值：外贸客户即时沟通的**合规官方通道**候选，与 Baileys 非官方通道互补；但当前金方砖未配置该凭据、无生产使用记录（批次 0 已停 communication 服务）

### 4.2.3 独立结论（建议）

**归档/停用（随 4.3 的 communication.ts 处置一并落地），不因许可原因保留或删除。** twilio 库 MIT 无传染，即使暂时留在 package.json 也无许可风险；从依赖最小化角度可在路由退出时同步移除 `backend/package.json:148` 依赖与 `server-core.ts:3685-3691` 初始化。若未来恢复官方 WhatsApp 通道，可低成本重新引入。**本项与 4.1 的 GPL 风险无任何许可关联，不合并认定。** 风险等级：低。

---

## 4.3 Communication 模块（功能评估）

### 4.3.1 范围与端点清单

`backend/src/routes/communication.ts`（1299 行，注释自述"企业微信指令、企业微信、WhatsApp路由"，server.ts:44 注册，**28 个端点**）：

| 组 | 端点 | 行号 |
| --- | --- | --- |
| 企微指令绑定 | GET/POST `/api/wecom-command/endpoints`、POST `.../endpoints/:id/disable`、GET/POST `/api/wecom-command/bindings`、DELETE `.../bindings/:id` | 336-495 |
| 企微回调 | POST/GET `/api/wecom/commands/:callbackPublicId`（加解密回调） | 496-586 |
| WhatsApp 会话/消息 | GET `/api/whatsapp/threads`、GET/POST `/api/whatsapp/customers/:customerId/messages`、POST `.../binding`、POST `.../read`、POST `/api/whatsapp/messages/:id/translate`、DELETE `/api/whatsapp/messages/:id` | 587-818 |
| WhatsApp 绑定模式 | GET `/api/whatsapp/binding-modes`、POST `.../web-scan/start`、GET `.../web-scan/qr/:clientId`、GET `.../web-scan/status/:clientId`、POST `.../web-scan/disconnect`、POST `.../binding/twilio/start` | 819-1042 |
| 跟进同步（CRM 侧大脑） | POST `/api/whatsapp/followup-sync/preview`、POST `/api/whatsapp/followup-sync`、GET `/api/whatsapp/followup-transcript/:activityId` | 1043-1222 |
| Twilio webhook | POST `/api/whatsapp/webhook/twilio` | 1223-1281 |
| 企微消息 | GET `/api/wecom/messages`、POST `/api/wecom/messages/:id/archive` | 1282-1299 |

import（:14-26）：auth、ai-model-runtime、whatsapp-followup-sync、ai-agent、exchange/integration 仓库、凭据加密、**wecom-command-gateway**、store、customer-public-pool、外发闸、**whatsapp-service（twilio/whatsapp-web.js）**、server-core helpers。前端 `data-view="whatsapp"` 现状：导航按钮批次 0 注释（index.html:26377-26384），视图区块 #whatsapp 未注释仍在（:30239 起），`modules/whatsapp.ts`（487 行）仍接线。

**注意**：`routes/notify.ts`（/api/notify/wecom，144 行）是**独立文件、独立路由**，不在 communication.ts 内；它是消息通知（wecom-push 推送中心）而非社交入口，批次 2 已明确保留。compose 的 `communication`/`communication-migrate` 服务 = whatsapp-plugin 镜像（见 4.1.2），已隔离 legacy-comm profile。

### 4.3.2 内容甄别

| 类别 | 内容 | 判定依据 |
| --- | --- | --- |
| (a) WhatsApp/Twilio 渠道特定功能 | 全部 `/api/whatsapp/*` 端点（会话、消息、扫码绑定、Twilio 绑定、webhook、translate、followup-sync）；`whatsapp-service.ts`；`whatsapp-followup-sync.ts`；前端 whatsapp 模块与视图 | 直接依赖 4.1/4.2 结论 |
| (b) 企微回调/指令域 | `/api/wecom-command/*` 5 端点、`/api/wecom/commands/*` 回调、`/api/wecom/messages` 2 端点；`wecom-command-gateway.ts`（160 行，**唯一非测试引用方是本文件**，批次 2 意外耦合记录）；store 层 `WecomMessage/WecomCommand*` 类型与 `wecom_*` 4 张表 | 社交运营入口批次 2 已删路由/前端，此处是遗留回调域，属批次 4 范围 |
| (c) 中立/必须保留 | ① 文件内**无可剥离的渠道无关通用会话层**——所谓"消息会话管理"均以 whatsappBindings/whatsappMessages 表为载体，随渠道走；② **`routes/notify.ts`、`wecom-push.ts`、`inbound-mail-watcher.ts`、`routes/mail.ts`、`routes/outreach.ts` 不在本文件内**，是合法外部数据整合/通知能力，批次 2 已保留，本批不得连带删除；③ `customer.whatsapp`/`wecom_bound` 等 CRM 联系方式字段属数据字段，保留；④ `cli-ai.ts` 同时服务 kb-training 与 mail（:2、routes/mail.ts:20），**必须保留**（其注释"只服务 WhatsApp 跟进 AI 补全"已过时） | §0.1 合法外部数据整合保留原则 |

### 4.3.3 整体退出评估（两方案）

**方案甲：整体退出（停路由 + 归档，推荐）**

影响面清单：
- 删/归档：`routes/communication.ts`、`whatsapp-service.ts`、`whatsapp-followup-sync.ts`、`wecom-command-gateway.ts`（+2 个测试，解除后无引用方）；`server-core.ts` 侧效 import（:41、:156、:245-246）、反代与静态直 serve（:349-353、:7060-7099）、twilio 初始化（:3685-3691）、`synchronizeWhatsAppFollowup`（:267-283）与 runtime.sendWhatsApp（:4589-4615、:6801）
- Agent 侧：`agent-api-contracts.ts` whatsapp/wecom 条目、`agent-api-policy.ts:28-29,50`、`ai-agent.ts` outreach.send_whatsapp/communication 域语料、`agent-triggers.ts:71-82`（communication_unread 事实源随之失效，触发规则保留、事实恒空无害）
- `routes/workspace.ts:25,822,855,943` 三处 todo 同步调用解除（todo triggerKey whatsapp-insight 不再产生）
- kb-training 插件推送分支（`kb-knowledge-base-service.ts:228-239`）置为常量 false/移除；`auth.ts:22`/`routes/auth.ts:40` plugin 令牌分支按需保留（无消费者即死分支，可留注释）
- swagger.ts:418,2855-2859；`.env.example` TWILIO_*/WHATSAPP_PLUGIN_*；`backend/package.json` 移除 twilio、whatsapp-web.js 依赖与相关测试脚本；compose 两服务 + Dockerfile.communication + entrypoint；根 package.json:10,19,20
- 前端：`modules/whatsapp.ts`、prototype-api whatsapp 接线（:69,214-217,4363,4523）、index.html #whatsapp 视图区块物理删除或注释（建议与批次 3 处置删除同风格）
- **wecom-push.ts 的命运（单独兜底）**：**保留**——被 `inbound-mail-watcher.ts`（绝对保留）、`routes/mail.ts`、`routes/outreach.ts`、`routes/notify.ts` 引用，与 communication.ts 无耦合；其 leadAds 推送规则已是死开关，保留无害（批次 2 结论沿用）
- 表：`whatsapp_bindings`、`whatsapp_messages`、`wecom_messages`、`wecom_command_endpoints`、`wecom_member_bindings`、`wecom_command_receipts` → 批次 5 候选（本批不动）
- 方案乙所需保留项：无（communication.ts 内不存在值得单独保留的中立通用代码；notify/wecom-push/mail 链本来就在文件外）

**方案乙：保留中立部分仅退渠道**——经甄别，communication.ts 的会话管理载体全部是渠道表，**无可独立成活的"中立会话层"**；若强行保留 `/api/whatsapp/threads` 等只读端点而无任何渠道接入，属死接口。因此方案乙实际收敛为：删全部渠道端点、保留文件骨架意义不大，不推荐。

**wecom-command-gateway.ts 处置建议**（批次 2 意外耦合收尾）：随本模块归档/删除；其唯一引用方 communication.ts 退出后引用自然解除，`server-core.ts:156` 侧效 import 一并删除，2 个测试文件同步移除。

**4.3 独立结论（建议）：整体退出**（方案甲），执行时与 4.1 的 whatsapp 文件清单、4.2 的 twilio 依赖清理合并为一次批次 4 执行（但三项批准仍逐项独立记录）。风险等级：中（引用面广但均为已摸清的静态引用，无数据库动作）。

---

## 三项独立结论汇总表

| 项 | 建议 | 风险等级 | 与另两项的关系声明 |
| --- | --- | --- | --- |
| 4.1 WhatsApp | **整体移除**（方案 A；备选 B 独立仓库隔离） | 中高（GPL-3.0 聚合分发义务 + Baileys 非官方协议 ToS/封号风险） | 独立认定：仅针对 whatsapp-plugin 的 GPL-3.0 链（libsignal 6.0.0）与非官方通道业务风险；**不推导 Twilio 许可、不推导 Communication 全模块去留** |
| 4.2 Twilio | **归档/停用**（随 4.3 执行；许可无负担） | 低（MIT；SaaS 凭据计费未启用） | 独立认定：**不与 WhatsApp GPL 风险合并**；twilio SDK MIT 与 GPL 链无任何关联 |
| 4.3 Communication | **整体退出**（停路由+归档；保留 wecom-push/notify/mail/inbound-mail-watcher 等 0.1 保护对象） | 中 | 独立认定：按功能模块评估；其内部 whatsapp 子块依赖 4.1 结论、wecom-callback 域随本项退出，**但 4.1/4.2 的批准与否不改变本项对通知/邮件保留链的结论** |

---

## 批准后执行顺序建议与批次 5 衔接

1. 先解耦：server-core.ts 侧效 import 与反代/静态直 serve → workspace.ts 三处调用 → agent-triggers/contracts/policy/ai-agent → kb-knowledge-base-service 推送分支 → frontend prototype-api/modules。
2. 停注册：server.ts:44；删文件：communication.ts、whatsapp-service.ts、whatsapp-followup-sync.ts、wecom-command-gateway.ts(+测试)、frontend/modules/whatsapp.ts、whatsapp-plugin/（按 4.1 批准范围）。
3. 依赖与配置：backend/package.json（twilio、whatsapp-web.js、测试脚本）、根 package.json、.env.example、compose.yml（communication/communication-migrate/Dockerfile.communication）、swagger.ts。
4. 全量 grep 复核残留（whatsapp/twilio/wecom-command），构建 + self-test（本轮评估未运行构建，执行批须补）。
5. **批次 5 表清理候选清单**（仅候选，须另行批准）：`whatsapp_bindings`、`whatsapp_messages`、`wecom_messages`、`wecom_command_endpoints`、`wecom_member_bindings`、`wecom_command_receipts`；whatsapp-plugin 侧共享 MySQL 约 30 张（`conversations`、`messages`、`contacts`、`channel_accounts`、`meta_app_configs`、`meta_account_credentials`、`meta_webhook_events`、`automation_*`、`conversation_*`、`followup_sync_*`、`training_kb_subscriptions`、`training_library_entries`、`training_profiles`、`auto_chat_*`、`ai_provider_profiles`、`routing_rules`、`media_retention_settings`、`integration_preferences`、`provider_session_keys`、`communication_*_migrations` 等）——须与知识库 training 表严格区分（`training_*` 在插件库内属插件私有，backend 知识治理表不在其列，删除前逐一核对）。
6. 保留不动：`customers.whatsapp`/`wecom_bound` 字段、`wecom-push.ts`、`routes/notify.ts`、`inbound-mail-watcher.ts`、`cli-ai.ts`、LICENSE/NOTICE/THIRD_PARTY_NOTICES/LICENSES（含 whatsapp-plugin 目录若随 4.1 删除，其内 GPL 声明文件一并随目录移除属正常处置；根级 4 个法务文件不动）。

## 更新记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-13 | 首版：批次 4 三项独立评估（基线 1aeb801），供项目负责人逐项批准 |
