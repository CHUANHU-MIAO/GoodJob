# 批次 0 执行记录：基线冻结与启用范围降级

- **执行 Agent**：WorkBuddy（主控）+ batch0-config（配置降级）+ build-fix（构建基线）+ a2-verify（A2 只读验证）
- **执行日期**：2026-12-13
- **基线 commit**：`8bc1ab0`（GoodJob 3.6.1 `23b7445` + 治理文档）
- **回滚 tag**：`pre-governance-batch0`
- **批准记录**：项目负责人 2026-12-13 指示"看下开发计划，然后开始进行"（批次 0/1 属清单内无需逐项审批批次）

## 本批目标

不删除任何代码或表，只降低部署与界面启用范围，形成可复现基线；同步完成批次 1 的 A 类工程基线修复与 B 类 A2 模块质量验证（两类任务与批次 0 同日执行，见 13/14 号报告）。

## 依赖检查结果

- [x] 干净 Git 状态，回滚 tag 已建
- [x] 代码基线与清单一致（23b7445 + 文档提交 8bc1ab0）
- [x] 数据库与配置：本批未触碰数据库，无需备份动作（批次 5 前置时另行执行）
- [x] 许可证文件锁定：`LICENSE`、`NOTICE`、`THIRD_PARTY_NOTICES.md`、`LICENSES/`（Apache-2.0/GPL-3.0-only/LGPL-3.0-or-later/MIT）核对无改动
- [x] 本批无需逐项审批（清单批次 0/1 均为"否"）

## 实际变更（30 行插入，0 行删除）

| 文件 | 变更 | 说明 |
| --- | --- | --- |
| `deploy/docker-compose/compose.yml` | +9 | `communication` 与 `communication-migrate` 隔离到 `legacy-comm` profile（默认不启动）；`backend`/`gateway` 的 depends_on.communication 加 `required: false`（需 Docker Compose v2.20+）；各处加批次 0 注释 |
| `frontend/index.html` | +11 | HTML 注释包裹 5 个导航入口：whatsapp、lead-ads、commission、exam、wecom；节点源码保留，`sales-distillation` 留给批次 3 专项评估，未动 |
| `.env.example` | +4 | 仅新增批次 0 注释提示（自动发信/调度/探测的关闭变量），配置默认值未改 |
| `frontend/package.json` | +3 | 显式补齐 Globe 依赖链：`three@^0.185.1`（dependencies）、`@types/geojson@^7946.0.16`、`@types/topojson-specification@^1.0.5`（devDependencies），版本取自 lockfile 零漂移 |
| `package-lock.json` | +3 | 依赖声明同步 |
| `docs/goodjob-assessment/13-a2-retention-quality-verification.md` | 新增 | A2 四组只读质量验证报告 |
| `docs/goodjob-assessment/14-build-baseline-report-2026-12-13.md` | 新增 | 构建基线与测试分级报告 |

## 配置关闭记录（批次 0 要求，均未改代码默认值）

| 能力 | 开关变量 | 关闭方式 |
| --- | --- | --- |
| 自动发信 Worker | `PROSPECT_WORKER_ENABLED` (server-core.ts:6857) | 运行环境注入 `false` |
| 搜客调度器 | `PROSPECT_SCHEDULER_ENABLED` (server-core.ts:6882) | 运行环境注入 `false` |
| 网站探测 | `WEBSITE_PROBE_ENABLED` (website-probe.ts:66) | 运行环境注入 `false` |
| 探测自动补全 | `WEBSITE_PROBE_AUTO_ENRICH` (prospect-worker.ts:476) | 运行环境注入 `false` |
| 网站发现 | `PROSPECT_WEBSITE_DISCOVERY` (prospect-worker.ts:399) | 运行环境注入 `false` |
| 发送总结自动回发 | `outreach.summary.settings:<teamId>` 存储键 | 团队设置写 `{"autoSend":false}` |
| 发信批次/方案/触达序列 Runner | 无环境开关（server-core.ts:7136/7151/6924 无条件启动） | 无仓库内配置可关，仅记录；后续批次处理 |
| goodjob-runner | 手动 CLI，配对码机制 | 无需关闭 |

生产环境变量走 `crm_runtime_env` secret，`deploy.env.example` 未含上述开关，故全部只写记录。

## workspace 统一方案记录

仓库确认为纯 **npm workspaces**（backend、frontend、integration-worker、integration-sdk、goodjob-runner），无 pnpm-workspace.yaml / pnpm-lock.yaml / .npmrc 残留。**结论：统一采用 npm，不做迁移。**

## 明确未变更（保留项）

- 全部 A1/A2/A3 保留模块（含物流/包装/集装箱/订单、Globe、企业知识库、Agent Knowledge、知识治理、训练能力）——零改动
- `sales-distillation`、销售技能中心等批次 3 专项评估对象——导航未隐藏，留给批次 3
- 邮件中心（mail-center）等合法数据整合入口——保留
- 数据库——完全未触碰

## 验证结果

- **构建（批次 0 验收项）**：
  - 四个核心 workspace 全部通过（integration-sdk 2.5s / backend 19.5s / integration-worker 3.8s / local-runner 2.9s）
  - 前端 `tsc -b + vite build` 通过；全部改动合并后复跑前端构建二次确认通过（15.5s，仅 chunk 体积告警）
- **测试（批次 1 记录项）**：integration-connector-sdk 通过；integration-worker 12/12 通过；local-runner 环境阻断（Windows `NODE_ENV=` 前缀 + spawn EFTYPE）；frontend self-test 代码缺陷（self-test.ts:2078 正则漂移）；backend 68 用例链第 20 个失败（agent-api-contracts-test.ts:37，excel-imports 缺 Agent 操作契约）。分级详见 14 号报告
- **A2 质量验证**：四组均完成核验，物流组无真实履约承诺代码；知识库与考试为单向耦合；发现批次 3 解耦点 `agent-knowledge.ts:183`（详见 13 号报告）
- **启动/冒烟/真实部署**：本机无 Docker，未执行；compose 变更为 YAML 人工核对（`required: false` 需 Compose v2.20+），实机验证留待阶段 2
- **git diff 核查**：30 行全部为插入，0 删除，符合"无源码删除"验收要求

## 备份与回滚

- 回滚 tag：`pre-governance-batch0`（commit 8bc1ab0）
- 单文件回滚：`git checkout pre-governance-batch0 -- <file>`
- 恢复 communication 服务：`docker compose --profile legacy-comm up -d`
- 导航恢复：删除 index.html 中对应注释对即可
- 数据库：本批未触碰，无需回滚

## 结论

- [x] **通过，可进入批次 1 收尾**（本批已同步完成批次 1 的 A 类修复与 B 类验证）
- 批次 2（移除 SaaS/租户专属与社交运营入口）需项目负责人批准后执行
