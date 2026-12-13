# 批次 2 执行记录：移除 SaaS/租户专属与社交运营入口

- **执行 Agent**：批次 2 执行 Agent（general-purpose-3）
- **执行日期**：2026-12-13
- **基线 commit**：`88ad08c`（分支 master，工作区干净）
- **回滚 tag**：`pre-governance-batch2`
- **批准人 / 批准记录**：项目负责人已于 2026-12-13 明确批准批次 2 执行（12 清单第 4 节）

## 本批目标

（来自 12 清单第 4 节）落实"不做 SaaS、不做社交运营平台"，但保留合法数据整合与分析能力。数据库不动（表全部保留）；不删除 LICENSE/NOTICE/许可文件。

## 依赖检查结果（12 清单第 8 节逐项）

| 检查项 | 结果 |
| --- | --- |
| `server.ts` 是否注册该路由 | 是：`registerLeadAdsRoutes`（server.ts:27/57）、`registerSocialRoutes`（server.ts:43/59）；`routes/wecom.ts` 不存在；平台运营路由在 routes/iam.ts 内注册（`/api/platform/v1/*`） |
| `server-core.ts` 是否直接 import | 侧效引用：`import "./wecom-command-gateway.js"`（server-core.ts:159，保留）；`/api/social/meta/webhook/` 原始体捕获（server-core.ts:368，本批移除）；无 social/lead-ads 服务 import |
| `store.ts` / `mysql-store.ts` 引用 | `platformOperations`（store.ts:196/434、mysql-store.ts:78/1748）已解除；`iam-business-tenant-migration`（mysql-store.ts:80/664/2343）已解除；`platformMfa` **保留**（单企业 super_admin MFA） |
| `types.ts` 是否定义其类型 | 无平台运营专属类型需删除；store 层 `WecomMessage`/`WecomCommand*` 类型属批次 4 通信模块，保留 |
| BullMQ job / 定时任务 / Agent Trigger 引用 | 无（grep 核验：`agent-api-policy.ts:31` 仅有 Agent 拒绝规则、`agent-api-contracts.ts:395-403` 仅有合同定义，均已随路由移除） |
| `frontend/index.html` data-view | `lead-ads`（视图 28227-28378）、`wecom`（视图 32672-32693）、`platform-operations`（视图 34538-34553）三个区块本批注释隐藏；导航按钮批次 0 已注释 |
| `prototype-api.ts` 及前端反向引用 | `modules/lead-ads`（import :95 + 视图接线 4464-4466）、`modules/wecom`（import :140 + #wecom 按钮绑定 :3312 + `state.wecomMessages`）已解除；`modules/social` 无任何 importer（死模块直接删）；`platform-approvals.ts` 的 `refreshPlatformOperations`（prototype-api.ts:82/4567、dashboard.ts:33/60-63）已解除 |
| `.env.example` 专属配置 | `PLATFORM_MFA_ENCRYPTION_KEY` 保留（platform-mfa 单企业能力保留）；无 lead-ads/social/平台运营专属配置项 |
| `package.json` 专属脚本 | backend：删除 `test:social-wecom`；`test` 链移除 `lead-ads-ingress-test.ts`、`social-wecom-test.ts` 两项 |
| Playwright specs | `frontend/tests/crm.spec.ts` "wecom sync..." 用例的 4 行视图断言已注释（批次 2 注明）；`integration-wecom.spec.ts` 属集成中心 wecom-commands（通信域，保留）；E2E 本身 Windows 环境不可实跑（见 14 号报告） |
| `compose.yml` 专属服务 | 无（grep 核验无 wecom/lead-ads/social 服务） |
| GPL/LGPL 依赖链 | 本批不涉及（WhatsApp 链属批次 4，未触碰） |
| 数据库表和存量数据 | **本批未动任何表**。`platform_operators`、`platform_mfa_*`、`wecom_*` 等表全部保留，批次 5 统一处理 |
| 备份与恢复 | 代码回滚靠 tag（见下），无数据库备份需求 |
| 回滚分支/提交记录 | tag `pre-governance-batch2`（指向 88ad08c）；逐文件 revert 方式见下 |
| 是否属于保留的物流/Globe/知识库/训练能力 | 否；知识资产辅助函数从 wecom.ts 迁入 knowledge.ts（逐字迁移），未损失知识库能力 |
| 是否属于合法外部数据整合能力 | `inbound-mail-watcher.ts`、`customer-intelligence.ts`、`market-*.ts`、provider 链全部未触碰 |
| 处置决定是否已批准 | 是（批次 2 已获批） |

## 实际变更

### 阶段一：解耦（只删引用）

| 文件 | 变更 | 依据（grep 记录） |
| --- | --- | --- |
| `backend/src/store.ts` | 删除 `PlatformOperationsService` import 与 `platformOperations?` 接口字段 | 引用点：store.ts:196/434；唯一消费者 routes/iam.ts:61（平台路由） |
| `backend/src/mysql-store.ts` | 删除 `createPlatformOperationsService` import 与装配（原 :78/:1748）；删除 `ensureIamBusinessTenantProjection` import 及两处调用（原 :80/:664/:2343） | 引用点仅 mysql-store 自身；租户投影属 SaaS 多租户迁移逻辑 |
| `backend/src/routes/iam.ts` | 删除 `platformServiceOrFail`/`platformMutationContext`/`sendPlatformAction` 三个 helper 与全部 `/api/platform/v1/*` 平台运营端点（平台租户 CRUD/bootstrap-admin/suspend/restore、平台人员、支持访问申请/会话/资源读取、平台健康、平台审计，共 14 个端点），留批次 2 注释 | helper 仅被平台路由使用（grep 核验） |
| `backend/src/auth.ts` | 删除平台级租户 MFA 强制分支（原 :224-231，`iamSource === "platform"` + `PLATFORM_MFA_ENFORCED`）。**保留单企业 MFA**：routes/auth.ts 的 `/api/auth/mfa/*`（super_admin）与 `store.platformMfa` 装配、`ensurePlatformMfaTables`、`platform-mfa.ts` 本体全部未动 | platform-mfa.ts 全部逻辑围绕 `platform_operator_mfa` 表但由单企业 super_admin MFA 流程复用 |
| `backend/src/server-core.ts` | 删除 `/api/social/meta/webhook/` 原始请求体捕获（原 :367-370） | 路由删除后该捕获成死代码 |
| `backend/src/agent-api-policy.ts` | 删除 `/api/lead-ads` 与 `/api/social/meta/*` 两条 Agent 拒绝规则 | 对应路由已删 |
| `backend/src/agent-api-contracts.ts` | 删除 `/api/social/meta/*` 5 条 Agent 合同定义（app 配置、oauth/start、连接刷新/删除、leadgen 订阅、表单回填） | 对应路由已删；保留 notify/wecom 合同（推送中心保留） |
| `backend/package.json` | 删除 `test:social-wecom` 脚本；`test` 链移除 2 个已删测试 | 测试文件已删 |

### 阶段二：移除（停注册 → 删文件）

**删除的文件（12 个，`git rm`）：**

| 文件 | 理由 |
| --- | --- |
| `backend/src/iam/platform-operations-service.ts`（470 行） | SaaS 平台运营后台服务，引用已全部解除 |
| `backend/src/iam/iam-business-tenant-migration.ts`（34 行） | SaaS 租户业务投影迁移，引用已全部解除 |
| `backend/src/routes/social.ts`（667 行） | Meta 社交集成 OAuth/主页/表单/回填路由；server.ts 已停注册 |
| `backend/src/routes/lead-ads.ts`（256 行） | Facebook Lead Ads webhook 路由；server.ts 已停注册 |
| `backend/src/lead-ads-ingress.ts`（265 行） | 仅被 routes/lead-ads.ts、routes/social.ts 引用（grep 核验） |
| `backend/src/lead-ads-ingress-settings.ts` | 仅被上述文件与 configure 脚本引用 |
| `backend/src/configure-lead-ads-ingress.ts` | lead-ads 配置 CLI，随功能删除 |
| `backend/src/lead-ads-ingress-test.ts` | 被测对象已删 |
| `backend/src/social-wecom-test.ts`（273 行） | routes/social.ts 端到端测试 + 企微推送去重测试；social 部分随路由删除（企微推送行为仍由 mail-center 等路径覆盖） |
| `frontend/src/modules/social.ts`（625 行） | 无任何 importer（grep 核验 0 引用），死模块 |
| `frontend/src/modules/lead-ads.ts`（305 行） | 仅 prototype-api.ts 引用，已解除 |
| `frontend/src/modules/wecom.ts`（76 行） | 企微会话视图模块；其中 5 个知识资产辅助函数（knowledgeAssetTypeText 等，逐字迁移）先迁入 `modules/knowledge.ts`，`modules/orders.ts` 改为从 `./knowledge` 导入，再删除 |

**server.ts 停注册**：移除 `registerLeadAdsRoutes`、`registerSocialRoutes` 的 import 与调用（带批次 2 注释）。

**前端其余修改：**

| 文件 | 变更 |
| --- | --- |
| `frontend/src/prototype-api.ts` | 删除 lead-ads/wecom 模块 import、`state.wecomMessages`、`#wecom` 按钮绑定、`view === "lead-ads"` 接线、`refreshPlatformOperations` import 与 `view === "platform-operations"` 加载分支（均带批次 2 注释） |
| `frontend/src/modules/dashboard.ts` | 删除 `renderWecom`/`WecomMessage` 引用、`/api/wecom/messages` 拉取与赋值、`refreshPlatformOperations` 调用及平台身份分支（平台身份回落普通工作台渲染） |
| `frontend/src/modules/platform-approvals.ts`（657→~140 行） | 移除平台运维层（平台状态、renderPlatform* 六个渲染函数、refreshPlatformOperations、平台租户/支持会话操作弹窗与事件绑定）；**保留** `loadIamCapabilities` 与审批中心（refreshApprovalCenter/refreshApprovalWorkflows/setupApprovalEvents，单企业能力） |
| `frontend/src/modules/models.ts` | 删除 `PlatformTenant`/`PlatformSupportRequest`/`PlatformOperator`/`PlatformAuditEvent`/`WecomMessage` 五个前端类型 |
| `frontend/src/modules/shared.ts` | 删除 `wecomMessages` 状态字段、`WecomMessage`/`PlatformTab` 类型、视图标题与权限映射中的 `wecom`/`lead-ads` 条目 |
| `frontend/src/modules/auth.ts` | 删除视图权限映射中 `wecom`/`lead-ads` 条目；**保留** `isPlatformOperator` 与 `platform-operations` 权限路由守卫（self-test 断言依赖的身份防护逻辑，行为上平台身份现回落 dashboard） |
| `frontend/src/modules/navigation.ts` | 删除「企业微信」导航搜索关键词 2 条 |
| `frontend/src/modules/knowledge.ts` | 迁入原 wecom.ts 的 5 个知识资产辅助函数（逐字迁移，导出名不变） |
| `frontend/src/modules/orders.ts` | import 改自 `./knowledge` |
| `frontend/index.html` | **注释隐藏**三个视图区块（保留代码不物理删除，与批次 0 同风格）：`#lead-ads`（28227-28378）、`#wecom`（32672-32693）、`#platform-operations`（34538-34553），各加"批次2"注释标记；净增 9 行 |
| `frontend/tests/crm.spec.ts` | wecom 视图 4 行断言注释（批次 2 注明），账号管理部分保留 |

**索引更新（12 清单阶段三要求）：**
- `docs/repo-index/01-repo-structure.md`：routes 目录 30→28、iam 目录条目、邮件/沟通与前端模块清单修订，末尾追加"更新记录"表。
- `docs/repo-index/02-code-relations.md`：路由注册表 #13（lead-ads）、#15（social）标注批次2移除、#9（iam.ts）修订、#14（notify）标注保留理由；§4.3 对外写清单、§6 前端模块清单与批次 0 导航降级说明补批次 2 处置；末尾追加"更新记录"表。

## 明确未变更（保留项）

| 项 | 原因 |
| --- | --- |
| `backend/src/iam/platform-mfa.ts` + `platform-mfa-test.ts`、`store.platformMfa`、mysql-store 装配、iam-foundation `ensurePlatformMfaTables`、routes/auth.ts MFA 端点、`.env.example` 的 `PLATFORM_MFA_ENCRYPTION_KEY` | **单企业 MFA 能力保留**（本批只移除 `auth.ts` 的平台级租户 MFA 分支） |
| `backend/src/wecom-command-gateway.ts`（+2 个测试）、server-core.ts:159 侧效 import | **意外耦合**：唯一非测试引用方是 `routes/communication.ts`（企微回调/指令绑定），通信模块属批次 4 专项处置、本批不碰 → 无法解除引用，保留至批次 4 |
| `backend/src/wecom-push.ts`、`routes/notify.ts`（/api/notify/wecom）、`frontend/src/modules/notify-wecom.ts`、auto-flow.ts 企微通知提示 | 意外耦合：`wecom-push.ts` 被**保留文件**引用——`inbound-mail-watcher.ts`（绝对保留，用 `outboundLogCompany`）、`routes/mail.ts`、`routes/outreach.ts`、`routes/notify.ts`；且 notify 推送中心属消息通知能力而非社交运营入口，不在批次 2 枚举删除清单内。其 `leadAds` 推送规则成为死开关（lead.ads 事件不再产生），保留无害 |
| `routes/communication.ts` 及 WhatsApp/Twilio 文件、store/types 层 `wecom_*`/`Wecom*` 集合与类型、`/api/wecom/messages` 端点、integration-center 的 wecom-commands 页签、connector-catalog 的 wecom 连接器 | 批次 4 专项处置范围，本批不碰 |
| 全部 `provider-*`、`market-*.ts`、`customer-intelligence.ts`、CRM 数据接入与清洗、知识库/考试/提成 | 绝对保留 / 批次 3 范围 |
| 数据库全部表（含 `platform_*`、`wecom_*`） | 硬约束：批次 2 不动数据库 |
| `LICENSE`/`NOTICE`/`THIRD_PARTY_NOTICES.md`/`LICENSES/` | 未触碰（git status 核验无改动） |
| auth.ts / navigation.ts / prototype-api.ts 中 `isPlatformOperator`、`platform-operations` 路由守卫代码 | 身份防护逻辑被前端 self-test 断言覆盖；平台身份现回落普通工作台，无功能入口 |

## 验证结果

- **构建**（均绕过代理执行）：
  - `integration-sdk` / `integration-worker` / `goodjob-runner`：`npm run build` 通过。
  - `backend`：首次后台构建在 dist 清理步骤被沙箱拦截（用户拒绝删除 backend/dist，未重试）；改用 `npx tsc -p tsconfig.json` 直跑，**exit 0**，类型完整性等同验证。
  - `frontend`：`tsc -b` **exit 0**（`vite build` 的 emptyOutDir 删除 frontend/dist/assets 同样被沙箱拦截，属环境限制而非代码问题；类型与模块引用完整性已由 tsc -b 覆盖）。
- **单元/集成测试**（NODE_ENV=test）：
  - 通过：`test:iam`、`test:iam-capabilities`、`test:iam-custom-role`、`test:approval`、`test:platform-mfa`、`authorization-test`、`access-control-overview-test`、`agent-api-policy-test`、backend `self-test.ts`（含登录/账号/权限冒烟）、`security-test.ts`（JSON_BODY_LIMIT=256kb 完整 env）。
  - **既存失败（与批次 2 无关，已在基线复现）**：`agent-api-contracts-test.ts`（`POST /api/lead-finder/excel-imports 缺少严格 Agent 操作契约`）、frontend `self-test.ts`（"终态失败的 Lfind 任务必须清掉任务号"断言）。两者均在 `pre-governance-batch2` 基线（临时 worktree 实跑）出现**完全相同**的失败。
- **启动/冒烟**：backend self-test 内含 app 装配 + HTTP 请求冒烟，通过。
- **grep 复核**：`platform-operations`/`platformOperations` 在 backend/src 残留 **0**；`lead-ads`/`leadAds` 残留仅剩企微推送规则字段（notify/wecom-push/notify-wecom，保留项）；`social` 残留仅 `/api/leads/:id/social-touch`（leads 路由的社媒触达记录，保留）；`wecom` 残留集中于批次 4 通信域与保留的推送中心（逐项见上表）。`wecomBound` 等 CRM 字段属客户绑定数据字段，保留。
- **业务功能**：单企业登录、权限、审批（approval 三个测试 + security-test）通过；邮件/获客/知识链路引用未动；数据整合链（inbound-mail-watcher 等）编译通过且未修改。

## 备份与回滚

- **备份路径 / 校验值**：无需数据库备份（未动表）；代码以 git 对象为备份。基线 commit `88ad08c`，修改文件 diff 统计 `git diff --stat`：22 个文件，+115/-457 行，另有 12 个文件整文件删除（git rm）。
- **回滚 tag / 脚本**：`pre-governance-batch2`。整批回滚：`git reset --hard pre-governance-batch2`（主控统一提交后改用 `git revert`）。
- **逐文件 revert 方式**：删除的 12 个文件 `git checkout pre-governance-batch2 -- <path>` 恢复；修改文件按上表逐个 `git checkout pre-governance-batch2 -- <path>`（注意 index.html 的批次 0 注释需保留，建议整块 revert 后重放批次 0 导航注释）；backend/package.json 需同时还原 test 链。
- **回滚演练结果**：未执行整批回滚演练（表未动、无数据风险）；基线可运行性已由 worktree 实跑测试间接验证。

## 结论

- [x] 通过，可进入下一批（批次 3：专项评估模块处置，需项目负责人逐项批准）
- [ ] 未通过，需修复后重验

备注：① 两个既存测试失败（agent-api-contracts-test、frontend self-test Lfind 断言）建议在批次 3 前单独修复（基线即失败，非本批引入）；② backend/dist、frontend/dist 的构建产物清理被沙箱拒绝，如需完整 vite 产物验证请在非沙箱环境重跑 `npm run build --workspace frontend`；③ 4 个经脚本重写的文件（backend/package.json、docs/repo-index/01、02、platform-approvals.ts）工作副本行尾为 LF，git 提交时自动归一化，不影响内容。
