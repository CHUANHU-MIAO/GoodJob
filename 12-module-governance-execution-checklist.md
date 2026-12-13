# 12 模块治理执行清单（供开发 Agent 按批次执行）

> **适用对象：** WorkBuddy、Codex、Claude Code、dsh 及后续所有参与 GoodJob 改造的开发 Agent。
>
> **文件性质：** 可执行治理清单，不是讨论稿。执行前必须读取本文件与 `11-module-retention-execution-list.md`，并遵守版本基线。
>
> **版本基线：**
> - 开发总计划：`docs/plans/金方砖_AI_OPC_开发总计划_V0.4.md`（审阅冻结版）
> - 模块清单：`docs/goodjob-assessment/11-module-retention-execution-list.md`（审阅修订版 · 冻结）
> - 代码基线：GoodJob 3.6.1，提交 `23b744551c52625e1dbc9e71b782f94de8c199eb`
> - 尽调副本：`goodjob-assessment-work/GoodJob`
>
> **当前状态：批次 0 尚未开始。本清单发布时不执行任何删除、不改数据库、不做实际裁剪。**

---

## 0. 最高优先级硬约束（任何 Agent 不得违反）

### 0.1 不得自行扩大删除范围

> **清单里明确保留的模块，即使首期不用，也不能为了简化代码而擅自删除；明确排除的模块，也必须按依赖检查和回滚流程处理。**

- [ ] 我不删除 A1 / A2 / A3 中任何明确保留或保留并扩展的模块、代码、表、依赖声明。
- [ ] 我不以“简化”“清理”“无用”“构建报错”“暂时不用”为由绕过清单直接删除。
- [ ] 我不因为 A2 模块构建失败就删模块——应修复构建或替换底层实现。
- [ ] 我不因为某模块名含“training”就删——必须区分知识/Agent 训练与销售考试/蒸馏。
- [ ] 我不因为社交入口排除就连带删除合法的数据整合、邮件读取、CRM 接入、数据清洗分析能力。
- [ ] 我不因为 WhatsApp 有 GPL 风险就直接认定 Twilio/Twilio SDK 同样有 GPL 问题（通信三项分开判断）。
- [ ] 任何超出清单的删除建议，先提交项目负责人审批，不自行执行。

### 0.2 保留清单速查（删除前必须先对照）

**绝对保留 — 不得删除：**

| 类别 | 模块 |
| --- | --- |
| 核心 | `backend/src/server.ts`、`server-core.ts`、`store.ts`、认证/IAM/审批/审计 |
| 业务 | CRM 客户/线索/商机、待办/提醒/日报/报表、产品资料、文件、市场研究 |
| 获客 | `prospect-*`、`provider-*`、清洗、去重、ICP 评分、Worker、Scheduler |
| Agent | `ai-agent.ts`、`routes/agent.ts`、`agent-jobs.ts`、`agent-triggers.ts`、Skills、Knowledge |
| 集成 | `integration-sdk/`、`integration-worker/` 核心、凭据加密、网络白名单、回执 |
| 明确保留（V0.4 修订） | 物流/包装/集装箱/订单业务模块、Globe/地球可视化、企业知识库、Agent Knowledge、知识治理、Agent 训练 |
| 法务 | `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`、`LICENSES/` |
| 数据 | `opc_*` 候选表（设计评审前不建，也不删除已有业务表） |

**绝对保留的业务边界声明（写入任何相关提交说明）：**

> 物流能力是面向外贸企业的业务管理、包装方案、装箱计算、运输信息整合和订单数据分析能力；金方砖平台自身不承担货代、海外仓、物流配送或实际履约责任。

### 0.3 执行前置条件（每批都要检查）

- [ ] 当前处于干净 Git 状态，已有可回滚的 tag/branch。
- [ ] 已确认代码基线提交与清单一致。
- [ ] 已备份数据库与配置（路径与校验值记录在执行日志）。
- [ ] 已阅读本批次的目标、动作、验收、回滚。
- [ ] 已获项目负责人对本批次的明确批准（批次 3 的处置决定必须逐项批准）。

---

## 1. 批次总览

| 批次 | 名称 | 是否删代码 | 是否动数据库 | 是否需审批 |
| --- | --- | --- | --- | --- |
| 0 | 基线冻结与启用范围降级 | 否 | 否 | 否（记录即可） |
| 1 | 工程基线修复 + 保留模块质量验证 | 否（仅修依赖/构建） | 否 | 否 |
| 2 | 移除 SaaS/租户专属与社交运营入口 | 是 | 否（表暂留） | 是 |
| 3 | 专项评估模块处置 | 视处置决定 | 否（本批不动） | **是，逐项批准** |
| 4 | 通信与许可分项审查处置 | 是（按分项结论） | 否 | **是，逐项批准** |
| 5 | 数据库清理 | 否（只删表） | **是（最后）** | **是，需备份与回滚验证** |

---

## 2. 批次 0：基线冻结与启用范围降级

**目标：** 不删除任何代码或表，只降低部署与界面启用范围，形成可复现基线。

### 动作

- [ ] 记录当前 Git commit、分支、tag；创建回滚 tag，如 `pre-governance-batch0`。
- [ ] 锁定许可证文件，确认 `LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`、`LICENSES/` 未被改动。
- [ ] `deploy/docker-compose/compose.yml`：不启动 `communication` / `communication-migrate`；确认 `postgres` legacy profile 不启用。
- [ ] 前端隐藏以下导航入口（仅隐藏，不删代码）：`exam`、`commission`、`whatsapp`、`wecom`、`lead-ads`、社交/广告相关入口。
- [ ] 配置关闭：外部自动发送、自动网站探测、Runner。
- [ ] 保留：物流/包装/集装箱/订单入口、Globe/global-map、知识库/kb-training 入口（这些是保留模块，只做质量验证）。

### 验收

- [ ] 构建通过（四个核心工作区）。
- [ ] 登录通过、核心 CRM 可用。
- [ ] `git diff` 只含配置/导航启用范围变更，无源码删除。

### 回滚

恢复 compose profile 与导航配置即可。

---

## 3. 批次 1：工程基线修复 + 保留模块质量验证

**目标：** 让项目可构建、可测试，并对明确保留模块完成质量验证。**本批不删除任何模块。**

### 动作

- [ ] 修复前端生产构建依赖缺口：显式声明 `three`、`@types/geojson`、`@types/topojson-specification`（Globe 依赖链）。若 3D 方案维护成本过高，制定替换底层实现方案，但不删除 Globe 产品能力。
- [ ] 统一 npm / pnpm workspace 方案（根目录补 `pnpm-workspace.yaml` 或统一 npm；二选一并记录）。
- [ ] 复现并分级构建、测试、跨平台、Docker/数据库迁移问题；区分代码缺陷与环境阻断。
- [ ] 对 A2 四组逐项做质量验证并留记录：
  - [ ] 物流/包装/集装箱/订单：代码完整性、构建、测试、可部署性；确认无真实履约承诺。
  - [ ] Globe：生产构建修复、数据来源、展示指标、部署资源；确定修复/替换方案。
  - [ ] 企业知识库/Agent Knowledge/知识治理：导入、权限隔离、检索引用、版本管理；与考试路由解耦可行性。
  - [ ] 训练能力：确认与销售考试/蒸馏的边界，未被误删。
- [ ] 运行已可执行的测试，记录通过/失败/环境阻断清单。

### 验收

- [ ] `integration-sdk`、`backend`、`integration-worker`、`goodjob-runner` 构建通过。
- [ ] 前端 `tsc -b` 与 `vite build` 通过，或有明确、已批准的修复任务。
- [ ] A2 四组各有书面验证记录。
- [ ] 无模块、代码、表被删除。

### 回滚

保留修复前提交/分支；依赖声明变更可逐条 revert。

---

## 4. 批次 2：移除 SaaS/租户专属与社交运营入口

**目标：** 落实“不做 SaaS、不做社交运营平台”，但保留合法数据整合与分析能力。

### 动作

**先解耦：**

- [ ] `iam/platform-operations-service.ts`（入度：`mysql-store.ts`、`store.ts`）— 先移除 `store.ts`/`mysql-store.ts` 中的接口引用。
- [ ] `iam/platform-mfa.ts`（入度：`store.ts`、`iam-foundation.ts`）— 保留单企业 MFA 能力，只移除平台级租户 MFA 分支。
- [ ] `iam/iam-business-tenant-migration.ts`（入度：`mysql-store.ts`）— 先移除迁移引用。

**再移除：**

- [ ] 平台运营后台、租户注册/计费、跨客户共享相关路由与页面。
- [ ] 社交运营/企微/广告入口：`routes/social.ts`、`routes/lead-ads.ts`、`wecom-*`、`frontend/modules/social.ts`、`wecom.ts`、`lead-ads.ts`；停路由注册与导航。
- [ ] 确认无外部账号依赖残留。

**必须保留（不得连带删除）：**

- [ ] `inbound-mail-watcher.ts`（邮件数据读取）。
- [ ] `customer-intelligence.ts`、Provider 数据整合链、`market-*.ts`（市场数据整合分析）。
- [ ] CRM 数据接入与清洗能力。
- [ ] 单企业用户/角色/权限/审批/审计能力。

### 依赖检查

执行第 6 节完整检查清单；每项勾选后才能动手。

### 验收

- [ ] 单企业登录、权限、审批正常。
- [ ] 无跨租户逻辑残留。
- [ ] 合法数据整合链可运行。
- [ ] 表仍在（本批不删表）。
- [ ] 每项有影响记录与回滚方式。

### 回滚

恢复解耦提交即可；表未动，无需数据库回滚。

---

## 5. 批次 3：专项评估模块处置

**目标：** 对在线考试、提成对账、销售训练/蒸馏、Odoo deprecated 逐项形成处置决定并执行。

### 必须逐字遵循的执行流程

> **评估 → 形成处置决定 → 解耦 → 停路由/导航 → 验证影响 → 备份 → 经批准后决定归档或删除代码 → 数据库最后处理。**

禁止跳步。原口径“评估 → 解耦 → 停路由/导航 → 保留代码与数据”已废止。

### 逐项执行卡

#### 3.1 在线考试

- [ ] 评估：`routes/knowledge-exams.ts`、`exam_*`、`exam-system-test.ts`、`frontend/modules/exams.ts`、`data-view="exam"` 的功能与使用记录。
- [ ] 形成处置决定：书面记录“保留/归档/删除”及理由。
- [ ] 解耦：`knowledge-governance.ts`、`resource-hub.ts` 被该路由引用，先解耦；**不得连带删除知识治理能力**。
- [ ] 停路由/导航：移除 `server.ts` 注册与 `data-view="exam"` 入口。
- [ ] 验证影响：知识库、Agent 知识、检索引用、版本管理仍可用；构建与核心测试通过。
- [ ] 备份：记录备份路径与校验值。
- [ ] 批准后归档或删除代码：经批准后执行；未批准则仅归档分支。
- [ ] 数据库最后处理：仅在批次 5 且批准后进行。

#### 3.2 提成对账

- [ ] 评估：`routes/commission.ts`、`commission_*`、`monthly_sales_records`、`sales_record_audits`、`frontend/modules/commission.ts`。
- [ ] 形成处置决定：书面记录。
- [ ] 解耦：前端被 `dashboard.ts`、`deals.ts`、`workspace.ts` 引用，先解除引用。
- [ ] 停路由/导航：移除路由与入口。
- [ ] 验证影响：CRM 商机、工作台、报表仍可用。
- [ ] 备份。
- [ ] 批准后归档或删除代码。
- [ ] 数据库最后处理。

#### 3.3 销售训练 / 蒸馏 / 销售考试

- [ ] 评估：`sales-distillation.ts`、`sales-training.ts`、`customer-maintenance.ts`、`frontend/modules/sales-training.ts`、`sales-skill-center.ts`。
- [ ] 形成处置决定：书面记录。
- [ ] 解耦：入度含 `ai-agent.ts`、`routes/agent.ts`、`server-core.ts`；先从 Agent 能力清单解耦。
- [ ] **严格区分**：知识/Agent 训练（保留）与销售蒸馏/考试（本项可处置）。
- [ ] 停路由/导航。
- [ ] 验证影响：Agent 执行内核、Skills、Knowledge 不受影响。
- [ ] 备份。
- [ ] 批准后归档或删除代码。
- [ ] 数据库最后处理。

#### 3.4 Odoo deprecated 连接器

- [ ] 核实实际使用与依赖：`connector-catalog.ts` 中 `status: "deprecated"`。
- [ ] 形成处置决定。
- [ ] 从生产目录状态中移除，保留历史记录。
- [ ] 验证影响：其他连接器不受影响。

### 批次 3 验收

- [ ] 每项都有书面处置决定与批准记录。
- [ ] 每项都有依赖检查记录、影响验证记录、备份记录、回滚方式。
- [ ] 明确保留的知识库与 Agent 训练能力全部可用。
- [ ] 构建、核心测试、冒烟测试通过。

---

## 6. 批次 4：通信与许可分项审查处置

**目标：** WhatsApp、Twilio、Communication 三项分别核查、分别结论，不合并认定。

### 4.1 WhatsApp（GPL 链专项）

- [ ] 核查 GPL 依赖及传递依赖：`whatsapp-plugin/package.json` = `GPL-3.0-only`；`backend/package.json` 的 `whatsapp-web.js ^1.34.7`；libsignal 传递依赖。
- [ ] 查清核心代码直接引用与传递引用：`backend/whatsapp-service.ts`、`whatsapp-followup-sync.ts`、`routes/communication.ts`、`compose.yml`。
- [ ] 确定移除或隔离方案，形成可交付许可处置说明。
- [ ] 保留全部 LICENSE / NOTICE / 第三方声明。
- [ ] 不得仅靠关闭 Docker 服务认定风险消除。

### 4.2 Twilio（独立核查）

- [ ] 单独核查许可证：`twilio ^6.0.2` 的许可条款。
- [ ] 单独核查实际用途与产品价值。
- [ ] 形成独立结论；**不与 WhatsApp 的 GPL 风险合并认定**。

### 4.3 Communication 模块（功能评估）

- [ ] 作为功能模块评估是否整体退出：`routes/communication.ts` 及相关服务、`compose.yml` 的 `communication`/`communication-migrate` 服务。
- [ ] 先停部署，再按依赖检查决定归档或移除。
- [ ] 若含合法外部数据整合能力，按 §0.1 与批次 2 保留原则处理，不连带删除。

### 批次 4 验收

- [ ] 三项各有独立书面结论与批准记录。
- [ ] 核心 Apache-2.0 分发不混入未审查 GPL 代码。
- [ ] 许可与版权文件完整保留。

---

## 7. 批次 5：数据库清理（最后）

**目标：** 仅对前序批次已稳定且批准处置的表做物理清理。

### 前置条件（全部满足才可开始）

- [ ] 批次 2–4 全部稳定运行并通过验收。
- [ ] 每个待处置表都有书面批准决定。
- [ ] 已生成迁移脚本与备份恢复记录。
- [ ] 已完成备份恢复演练，回滚脚本可执行。

### 执行顺序

> 先停 UI → 停路由 → 停服务 → 停测试/构建 → 备份 → 迁移脚本 → 验证回滚 → 最后删表。

- [ ] 待处置表范围：考试表、提成表、WhatsApp/WeCom 表、销售训练/蒸馏表（以批准决定为准）。
- [ ] 不在范围：物流/包装/集装箱/订单表、知识库与知识治理表、`opc_*` 候选表、CRM/获客/Agent/集成/单据核心表。
- [ ] 生成迁移脚本与回滚脚本，记录校验值。

### 验收

- [ ] 备份恢复演练通过。
- [ ] 回滚脚本可执行。
- [ ] 无未批准表被删除。

---

## 8. 每批执行前的依赖检查清单（逐项勾选）

- [ ] `backend/src/server.ts` 是否注册该路由；
- [ ] `backend/src/server-core.ts` 是否直接 import（已核验：`knowledge-governance`、`resource-hub`、`sales-distillation`、`sales-training`、`customs-export` 均被引用）；
- [ ] `backend/src/store.ts` / `mysql-store.ts` 是否引用其接口或表（SaaS 专属三个文件均被引用）；
- [ ] `backend/src/types.ts` 是否定义其类型；
- [ ] 是否有 BullMQ job、定时任务或 Agent Trigger 引用；
- [ ] `frontend/index.html` 是否有 `data-view`（已核验存在 `exam`、`commission`、`whatsapp`、`wecom`、`lead-ads`、`packaging-plans`、`shipments`、`global-map`、`kb-training`、`sales-distillation` 等）；
- [ ] `prototype-api.ts` 是否 import 该模块，是否存在其他前端反向引用；
- [ ] `.env.example` 是否有专属配置；
- [ ] `package.json` 是否有专属测试/构建脚本；
- [ ] Playwright specs 是否覆盖该页面；
- [ ] `compose.yml` 是否有专属服务；
- [ ] 是否涉及 GPL / LGPL 依赖链（WhatsApp 链路单独核查）；
- [ ] 是否有数据库表和存量数据；
- [ ] 是否已备份并验证恢复；
- [ ] 是否有回滚分支或提交记录；
- [ ] 是否属于明确保留的物流 / Globe / 知识库 / 训练能力（若是，停止处置，改走质量验证）；
- [ ] 是否属于合法外部数据整合能力（若是，保留）；
- [ ] 处置决定是否已形成并获批准（批次 3、4、5 必需）。

---

## 9. 执行记录模板（每批一份）

```markdown
## 批次 N 执行记录

- 执行 Agent：
- 执行日期：
- 基线 commit：
- 回滚 tag：
- 批准人 / 批准记录：

### 本批目标

（来自批次定义）

### 依赖检查结果

（逐项列出第 6 节检查项结果）

### 实际变更

（文件、路由、前端视图、配置、服务；逐项列出）

### 明确未变更（保留项）

（列出本批碰过但决定保留的模块，说明原因）

### 验证结果

- 构建：
- 单元测试：
- 集成测试：
- 启动 / 冒烟：
- 业务功能：

### 备份与回滚

- 备份路径 / 校验值：
- 回滚 tag / 脚本：
- 回滚演练结果：

### 结论

- [ ] 通过，可进入下一批
- [ ] 未通过，需修复后重验
```

---

## 10. 禁止行为清单（开发 Agent 自检）

- [ ] 我没有删除明确保留的物流、Globe、知识库、训练能力。
- [ ] 我没有以“构建失败”为由删除 A2 模块，而是修复或替换底层实现。
- [ ] 我没有把知识库/Agent 训练误判成培训考试系统。
- [ ] 我没有把 WhatsApp 的 GPL 风险套用到 Twilio。
- [ ] 我没有把社交运营入口排除扩大为禁止所有外部数据整合。
- [ ] 我没有跳过批次 3 的任何流程环节。
- [ ] 我没有在未批准、未备份、未验证回滚前删除代码或表。
- [ ] 我没有删除任何 LICENSE / NOTICE / 版权声明。
- [ ] 我没有猜测 HandanMart / HandanMart 之外的任何平台接口。
- [ ] 我没有把估算 Token 成本写成真实账单。
- [ ] 我没有让 Agent 未经审批对外发送信息、承诺价格/交期/认证或创建真实订单。

---

## 11. 当前状态与停止点

**本清单发布时不执行任何批次。**

- 批次 0 尚未开始。
- 阶段 0（需求和工程基线冻结）已完成。
- 下一项实际工作是阶段 1 的工程基线修复，从批次 0 开始。
- 不再开展新一轮大范围模块盘点；GoodJob 功能保留范围的讨论到此结束。
- 所有处置决定需项目负责人批准；开发 Agent 不得自行扩大删除范围。

**执行前请重新读取：** `docs/plans/金方砖_AI_OPC_开发总计划_V0.4.md` 与 `docs/goodjob-assessment/11-module-retention-execution-list.md`。
