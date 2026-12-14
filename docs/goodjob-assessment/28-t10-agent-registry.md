# 28 · T10 Agent Registry 设计与实现说明（M-1）

- **任务编号**: T10（17 号 §3 排序；24 号 §7.1 路线第 1 顺位先行）
- **日期**: 2026-12-14
- **状态**: 实现完成，待评审
- **依据**: 24 号边界决策记录 R3（批准项 A-4：Agent 岗位与能力注册归 GoodJob 自建）及 §6.1 约束 8（路径统一 `backend/src/opc/`）、17 号架构映射报告 M-1（全量缺口）、V0.5 §3.8/§7（Agent Registry：登记岗位、职责、工具权限和输入输出）、24 号 §7.1（T10 先行，依赖 17号-A7 IAM 与 17号-A4 skills/knowledge 既有设施）
- **产物**: `backend/src/opc/agent-registry.ts`（实现 + 类型）、`backend/src/opc/agent-registry-test.ts`（单元测试）、本说明
- **纪律声明**: 本任务未修改 `server.ts`（不挂载路由，挂载随 Supervisor T14 集成统一进行并同步索引）；未触碰 `ai-agent.ts` 执行内核；未新增任何轮询循环；未执行任何 SQL/DDL、未创建任何数据库表；未执行 git commit/push。

---

## 1. 范围界定（R3 / 24 号 §6.1 约束 1 对齐）

Agent Registry 注册的是**「Agent 岗位」抽象**，不是运行时实例：

| 块 | 内容 | 说明 |
| --- | --- | --- |
| 岗位定义 | code/name/description/teamId/ownerId | 团队内编码唯一；状态机 draft → active ⇄ paused → archived（终态） |
| 能力声明 | modelRefs / toolRefs / skillRefs / knowledgeRefs / permissionCodes | 声明式引用（ref），激活与派单前强制校验可解析性 |
| 状态 | draft/active/paused/archived | active 前置校验（技能在架、知识可解析、权限码合法）；仅草稿可删除，在岗须先归档 |
| 配置版本 | config + 不可变版本链 | goalTemplate、maxConcurrentMissions、requireApprovalForExternalWrite、escalationUserId、notes；每次变更发布新版本、旧版本 retired（审计留痕） |

**明确不做**：Mission 派单执行、运行时实例管理、跨 Agent 编排、流程画布/DAG（归 n8n）、任务队列（归 Supervisor T14 包装 17号-A3 内核）。

## 2. 存储设计（CrmStore 式双实现；不建表）

- 本模块自持 `OpcAgentRegistryStore` 接口（`mode: "memory" | "mysql"`），**未改动** `store.ts` / `mysql-store.ts` 的 `CrmStore` 主接口（15,666 行单文件，按 17 号 §1.3.2 建议留待 opc_* 表评审时统一评估）。
- `createMemoryOpcAgentRegistryStore()`：内存数组实现（positions / configVersions / knowledgeDocuments 三集合），当前唯一可用实现。
- `createMysqlOpcAgentRegistryStore()`：**接口层预留**，全部方法抛 `OPC_AGENT_REGISTRY_MYSQL_NOT_IMPLEMENTED`（说明性错误，指向建表硬约束）；`resolveOpcAgentRegistryStore()` 按 `CRM_STORE` 解析。
- 硬约束遵守：`opc_*` 表一行未建（11 清单"不提前建表"；24 号 A-14 语义补充），字段设计草案见 §4，仅供 T17 表设计评审引用。

## 3. 数据模型要点

### 3.1 核心类型（均带 `OpcAgent` 前缀，避免与既有 `Agent*` 类型混淆）

- `OpcAgentPositionRecord`：岗位主记录；`capabilities`/`config` 字段为当前版本快照（冗余，读取免 join），历史权威在 config versions。
- `OpcAgentPositionCapabilities`：`modelRefs: {ref, purpose: planning|execution|evaluation}[]` + `toolRefs[]` + `skillRefs[]` + `knowledgeRefs[]` + `permissionCodes[]`。全部为**声明式引用**：模型 ref 指向 `AGENT_MODEL_ROUTE_*`/`aiModelConfigs` 标识（T16 真实 usage 采集时绑定）；skillRef 指向 `agent-skills` 目录 skill id；knowledgeRef 指向知识文档 id 或 module（含系统知识）；permissionCode 必须已在 IAM 目录登记。
- `OpcAgentPositionConfigVersion`：`{positionId, version, revision: "<code>@<v>", capabilities, config, status: current|retired, publishedBy, publishedAt}`，不可变。
- 状态机：`setOpcAgentPositionStatus` 强制 draft→active 需重新校验能力引用（技能可能下架、知识可能撤回发布）；archived 终态不可复活；草稿不可直接归档（直接删记录）。

### 3.2 能力解析与派单计划（Supervisor/Monitor 接口预留）

- `resolveOpcAgentPositionCapabilities(registry, actor, id)`：返回有效能力包（skills 实体 + knowledge 文档 + model/tool refs + 与操作者 IAM 求交后的 permissionCodes）。强制点：岗位 active + 操作者有 `agent.use` + **岗位声明的每个 IAM 权限码必须已授予操作者**（延续"Agent 只能使用当前用户权限"既有安全契约，权限审批不得被绕过）。
- `planOpcAgentDispatch(registry, actor, id, request)`：T14 Supervisor 派单计划预留——仅组装目标串（goalTemplate + goal）与审批/熔断参数（requireApprovalForExternalWrite / maxConcurrentMissions / escalationUserId），**不创建 Mission、不触发执行**。

## 4. `opc_agent_registry` / `opc_agent_config_version` 字段设计草案（不执行）

完整草案已以数据结构形式内置于实现（`OPC_AGENT_REGISTRY_MYSQL_FIELD_DESIGN_DRAFT`，含逐字段类型与注释，供 T17 评审程序化引用），要点：

- **opc_agent_registry**（主表，一行一岗位）：`id`（opcap_ 前缀）、`code`+`team_id` 唯一、`name`/`description`、`owner_id`、`status`（draft/active/paused/archived）、`current_version`、`capabilities_json`（当前能力快照 JSON）、`config_json`、`created_at`/`updated_at`。
- **opc_agent_config_version**（版本表，不可变快照）：`id`、`position_id`（FK）、`version`（`UNIQUE(position_id, version)`）、`revision`、`capabilities_json`/`config_json`、`status`（current/retired）、`published_by`、`published_at`。
- 评审待定项：JSON 列 vs 拆平（如 permissionCodes 拆关联表）；是否需要 `opc_agent_position_event` 审计事件表（对齐 approval_* 模式）；团队/租户键沿用 `team_id` 的最终确认。

## 5. 复用点清单（具体到文件与函数，不重复建设）

| 复用设施 | 文件 | 函数/常量 | 用途 |
| --- | --- | --- | --- |
| 17号-A4 技能检索 | `backend/src/agent-skills.ts` | `getAgentSkill`（引用校验）、`listAgentSkills`（解析 active 技能实体） | skillRefs 校验与能力包解析 |
| 17号-A4 知识检索 | `backend/src/agent-knowledge.ts` | `listAgentKnowledgeDocuments`（发布态知识可见性/排序/过滤逻辑整体复用） | knowledgeRefs 校验与解析；内存实现通过 CrmStore 形状适配（仅提供 `agentKnowledgeDocuments` 集合），MySQL 接入后传真实 CrmStore |
| 17号-A7 IAM 权限校验 | `backend/src/auth.ts` | `hasIamPermission` | 管理闸（`agent.manage`）、查看闸（`agent.use`）、派单权限求交强制点 |
| 17号-A7 IAM 权限目录 | `backend/src/iam/iam-foundation.ts` | `IAM_PERMISSION_CATALOG` | 岗位声明的 permissionCodes 合法性校验（`validateOpcCapabilityPermissionCodes`） |
| 代码风格/校验模式 | `backend/src/agent-skills.ts`、`agent-triggers.ts` | zod schema + `*-test.ts` 独立断言脚本模式 | 输入校验与测试组织方式对齐 |

**明确不复用**：`integration-worker/src/drivers/connector-driver-registry.ts`（集成连接器注册，01 号索引 §8 明确区分，非 V0.5 Agent Registry）。

## 6. 与 Supervisor（T14）/Monitor（T15）的接口预留

| 预留接口 | 消费方 | 约定 |
| --- | --- | --- |
| `resolveOpcAgentPositionCapabilities` | T14 Supervisor | 派单前调用；能力包 + 权限求交结果即派单闸门输入 |
| `planOpcAgentDispatch` → `OpcAgentDispatchPlan` | T14 Supervisor | 返回派单计划（goal/currentVersion/审批与熔断参数），Mission 创建与执行编排由 Supervisor 包装 17号-A3 内核完成 |
| `OpcAgentPositionRecord.status` / `currentVersion` | T15 Monitor | 岗位在岗状态与配置版本可直接汇总展示；运行时实例状态归 Supervisor/Monitor，不在 Registry 维护 |
| `OpcAgentPositionCapabilities.modelRefs` | T16 Cost Ledger | 模型 ref 是成本归集的岗位维度键（T16 扩 `agent-model-governance.ts` 真实 usage 时对齐） |
| 路由挂载 | T14 集成时 | Registry 的 REST 挂载随 Supervisor 集成统一进行，并同步 01/02 号索引 |

## 7. 验证结果

| 项 | 命令 | 结果 |
| --- | --- | --- |
| tsc 编译 | `npx tsc -p tsconfig.json --noEmit`（backend） | ✅ 通过（0 错误；未执行完整 build，避免触发 dist 清理保护钩子） |
| 测试文件类型检查 | `npx tsc --noEmit --strict --module NodeNext ... src/opc/agent-registry-test.ts` | ✅ 通过（tsconfig 默认排除 `*-test.ts`，另行校验） |
| 新增测试 | `run-with-env.mjs NODE_ENV=test tsx src/opc/agent-registry-test.ts` | ✅ 通过（14 组断言：IAM 闸/编码唯一/版本链/状态机/权限求交/派单计划/MySQL 预留抛错/字段草案） |
| 既有测试回归 | `agent-skills-test` / `agent-knowledge-test` / `agent-workflow-test` / `agent-memory-test` | ✅ 全部通过（本任务零改动既有文件，抽查无回归） |
| 索引一致性 | `node scripts/repo-index-cli.mjs check` | ✅ 结论"一致"（exit 0，HEAD `9c3c662`） |

## 8. Open Questions

1. **opc_* 表评审时机与拆平粒度**：capabilities/config 用 JSON 列还是拆关联表（permission_codes/skill_refs 是否需要独立行以便 SQL 级审计）；是否补 `opc_agent_position_event` 审计事件表——随 T17（T10/T14/T16 字段确定后）统一评审。
2. **CrmStore 主接口是否并入**：`OpcAgentRegistryStore` 目前自持接口；opc_* 表落地时需决定并入 `CrmStore`/`mysql-store.ts`（延续双实现模式）还是独立 MySQL repository（对齐 `integrations/integration-repository.ts` 模式）。
3. **modelRefs 绑定校验深度**：当前仅格式校验（不校验 ref 是否存在于 `aiModelConfigs`/`AGENT_MODEL_ROUTE_*`），避免与模型治理模块硬耦合；是否在 T16 真实 usage 采集时引入强校验，待 T14/T16 设计对齐。
4. **岗位与既有 Mission 体系的字段衔接**：`planOpcAgentDispatch` 的 goal 拼装是否最终走 `compileAgentGoalSpec`（agent-goal.ts）目标域解析，由 T14 Supervisor 设计决定。
5. **跨团队岗位共享**：当前岗位严格 team 隔离（对齐单企业边界）；比赛场景若需"全局岗位模板"（如 7 个比赛岗位统一预置），预置机制（种子数据 vs 系统级岗位）待 T9 比赛岗位 Skills 建设时一并定。
6. **MySQL 实现的持久化语义**：memory 实现无 `persist()`；并入 CrmStore 后需补齐持久化/事务语义，随 open question 2 一起定。

## 9. 更新记录

| 版本 | 日期 | 作者 | 变更 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-14 | T10 Agent Registry 执行 Agent | 初版：实现 `backend/src/opc/agent-registry.ts` + 单元测试 + 本设计说明；未建表、未挂路由、未动 server.ts / ai-agent.ts / store.ts，无 git 操作。 |
