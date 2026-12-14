# 34 · opc_* 表设计评审材料（汇总 T10/T13/T14/T15/T16 字段草案）

- **文档编号**: 34
- **日期**: 2026-12-14
- **性质**: **评审输入材料，非批准记录**。本材料仅汇总既有字段草案供项目负责人一次性评审；**未执行任何 SQL/DDL，未建任何表，未修改任何代码文件与既有报告**。
- **批准状态（v1.1，2026-12-14）**: D-1~D-11 已获项目负责人逐项批准（yes）；D-12 按默认建议裁定：**并入批次 5（治理收尾）；C-1 按 `mission_run_id VARCHAR(80)` 统一；C-6 维持 `VARCHAR(64)`**。批准仅落定设计决策，**DDL 执行仍属批次 5 / 建表批次，须独立审批并先完成备份恢复验证后实施**。批准记录见 §7。
- **硬约束依据**: 24 号边界决策记录 A-14 语义补充（opc_* 表建表需另行设计评审，不得自动批准）；11 清单"不提前建表"；24 号 §6.1 约束 8（opc 路径统一 `backend/src/opc/`）。
- **输入来源**: 28 号（T10 Agent Registry）、29 号（T13 n8n 适配层接口设计）、30 号（T14 Supervisor）、32 号（T16 usage 采集）、33 号（T15 Monitor）、既有 schema 风格参照（`backend/src/mysql-store.ts`）。
- **汇总时仓库状态**: HEAD `8882a2c`，工作区干净。

---

## 1. 评审范围声明

1. 本材料仅为**评审输入**，不构成任何批准或执行记录。批准后建表属**独立批次**，可并入批次 5（治理收尾）或单列建表批次——由项目负责人在决策项 D-12 裁定。
2. 汇总范围：10 张 opc_* 新建表 + 1 项既有表增列（`agent_model_calls` 4 列）。**无删表、无既有表结构改动的其他项**。
3. 本材料**不裁决** 28/30/33 号各自 Open Questions 中与字段设计无关的事项（如路由挂载、内核接线、存储通道并入 CrmStore 还是独立 repository）——仅在依赖建议中标注关联。
4. 输入材料勘误（不影响草案内容）：任务输入提及"backend/src/database.ts 的 schemaMysqlCreateTables（132 张表）"——实际仓库中 schema 全部位于 `backend/src/mysql-store.ts`（`CREATE TABLE IF NOT EXISTS` 共 131 处，字符集 `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`，迁移入口 `migrateMysqlSchema()`；01 号索引 database 计数口径以索引为准）。本材料的风味参照以 `mysql-store.ts` 实测为准。

### 风格基线（与既有 schema 一致性要求）

| 风格项 | 既有惯例（mysql-store.ts 实测） | 本材料草案采用 |
| --- | --- | --- |
| 建表语句 | `CREATE TABLE IF NOT EXISTS <表名>`，集中于 `migrateMysqlSchema()` | 同 |
| 主键 | `id VARCHAR(100) PRIMARY KEY`（行内声明，如 agent_model_calls:4816） | 草案为 `VARCHAR(64)`，见交叉检查 C-6 |
| 时间戳 | `DATETIME(3)`（毫秒精度） | 同 |
| 布尔 | `TINYINT(1)` | 同 |
| 索引命名 | `INDEX idx_<域>_<语义>(列...)`（如 idx_agent_model_owner / idx_agent_model_run） | 统一 `idx_opc_<表语义>` |
| 表选项 | `ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci` | 同 |
| 外键 | 既有 schema 以逻辑关联为主（不写 FOREIGN KEY 约束） | 同：全部逻辑关联，不建物理 FK |

---

## 2. 逐表清单（10 张新建表 + 1 项增列）

### 2.1 opc_agent_registry（新建；来源 28 号 §4）

- **用途**: Agent 岗位登记主表（一行一岗位；能力/配置快照随当前版本冗余）。状态机 draft→active⇄paused→archived（终态）。
- **主键**: `id`（opcap_ 前缀）
- **索引**: `UNIQUE(code, team_id)`；建议补 `idx_opc_registry_team(team_id, status)`
- **逻辑关联**: `team_id` → 既有 tenants/users 体系；`owner_id` → user id

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键，opcap_ 前缀 |
| code | VARCHAR(64) | 否 | — | 岗位编码，UNIQUE(code, team_id) |
| name | VARCHAR(120) | 否 | — | 岗位名称 |
| description | VARCHAR(500) | 是 | '' | 岗位描述 |
| team_id | VARCHAR(64) | 否 | — | 归属团队 |
| owner_id | VARCHAR(64) | 否 | — | 创建人 user id |
| status | VARCHAR(16) | 否 | 'draft' | draft/active/paused/archived |
| current_version | INT | 否 | 0 | 当前配置版本号 |
| capabilities_json | JSON | 否 | — | 当前能力声明快照（model/tool/skill/knowledge refs + permissionCodes） |
| config_json | JSON | 否 | — | 当前运行配置快照 |
| created_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |
| updated_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |

### 2.2 opc_agent_config_version（新建；来源 28 号 §4）

- **用途**: 岗位配置版本表（不可变快照，审计留痕；旧版本 retired）。
- **主键**: `id`
- **索引**: `UNIQUE(position_id, version)`
- **逻辑关联**: `position_id` → opc_agent_registry.id

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键 |
| position_id | VARCHAR(64) | 否 | — | FK→opc_agent_registry.id（逻辑外键） |
| version | INT | 否 | — | UNIQUE(position_id, version) |
| revision | VARCHAR(96) | 否 | — | `<code>@<version>` |
| capabilities_json | JSON | 否 | — | 版本能力声明快照 |
| config_json | JSON | 否 | — | 版本运行配置快照 |
| status | VARCHAR(16) | 否 | 'current' | current/retired |
| published_by | VARCHAR(64) | 否 | — | 发布人 |
| published_at | DATETIME(3) | 否 | — | 发布时间 |

### 2.3 opc_agent_dispatch（新建；来源 30 号 §8）

- **用途**: Agent 级分派记录（一行一次分派；Mission 状态权威仍归内核 agent_runs，本表只做分派协调态）。状态机 dispatched⇄retrying→escalated→resolved。
- **主键**: `id`（opcd_ 前缀）
- **索引**: `UNIQUE(team_id, task_key)`（幂等）；`idx_opc_dispatch_status(team_id, status)`
- **逻辑关联**: `position_id` → opc_agent_registry.id；`mission_run_id` → 内核 agent_runs（agr_ 前缀）

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键，opcd_ 前缀 |
| task_key | VARCHAR(96) | 否 | — | 团队内幂等键，UNIQUE(team_id, task_key) |
| team_id | VARCHAR(64) | 否 | — | |
| requested_by | VARCHAR(64) | 否 | — | 派单人 user id |
| position_id | VARCHAR(64) | 否 | — | FK→opc_agent_registry.id |
| position_code | VARCHAR(64) | 否 | '' | 冗余展示用 |
| goal | TEXT | 否 | — | 派单目标（planOpcAgentDispatch 组装） |
| mission_run_id | VARCHAR(80) | 是 | NULL | 内核 Mission id（agr_）；可空见 C-1 |
| conversation_id | VARCHAR(96) | 是 | '' | `agc_supervisor_<id>` 关联通道（29 号 §4 对接点） |
| status | VARCHAR(16) | 否 | 'dispatched' | dispatched/retrying/escalated/resolved |
| attempt_count | INT | 否 | 0 | |
| max_attempts | INT | 否 | 2 | 1-5 |
| capability_basis_json | JSON | 是 | NULL | 能力匹配依据（审计） |
| created_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |
| updated_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |

### 2.4 opc_agent_dispatch_audit（新建；来源 30 号 §8）

- **用途**: 分派决策审计事件（谁派给谁、为什么、依据什么能力），追加式只写不改。
- **主键**: `id`（opca_ 前缀）
- **索引**: `idx_opc_audit_team(team_id, at)`；`idx_opc_audit_dispatch(dispatch_id)`
- **逻辑关联**: `dispatch_id` → opc_agent_dispatch.id

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键 |
| at | DATETIME(3) | 否 | — | 事件时间，索引 |
| team_id | VARCHAR(64) | 否 | — | 索引 |
| actor_id | VARCHAR(64) | 否 | — | 操作者 |
| task_key | VARCHAR(96) | 否 | '' | 索引 |
| dispatch_id | VARCHAR(64) | 否 | — | 索引 |
| position_id | VARCHAR(64) | 是 | '' | |
| decision | VARCHAR(40) | 否 | — | dispatched/retry_*/escalated/rejected_* |
| reason | TEXT | 是 | NULL | |
| capability_basis_json | JSON | 是 | NULL | |

### 2.5 opc_agent_escalation（新建；来源 30 号 §8）

- **用途**: 失败转人工队列/标记（R5）。状态机 open→resolved。
- **主键**: `id`（opcs_ 前缀）
- **索引**: `idx_opc_esc_status(team_id, status)`；`idx_opc_esc_dispatch(dispatch_id)`
- **逻辑关联**: `dispatch_id` → opc_agent_dispatch.id

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键 |
| dispatch_id | VARCHAR(64) | 否 | — | FK→opc_agent_dispatch.id，索引 |
| task_key | VARCHAR(96) | 否 | '' | |
| team_id | VARCHAR(64) | 否 | — | 索引 |
| position_id | VARCHAR(64) | 是 | '' | |
| mission_run_id | VARCHAR(80) | 是 | '' | 宽度统一说明见 C-1 |
| escalation_user_id | VARCHAR(64) | 是 | NULL | 空=仅标记未指定处置人 |
| reason | TEXT | 否 | — | |
| status | VARCHAR(16) | 否 | 'open' | open/resolved |
| resolved_by | VARCHAR(64) | 是 | '' | |
| resolved_at | DATETIME(3) | 是 | NULL | |
| resolution_note | VARCHAR(500) | 是 | '' | |
| created_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |
| updated_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |

### 2.6 opc_n8n_engine_link（新建；来源 29 号 §4.2）

- **用途**: GoodJob ↔ n8n 双向关联锚点（workflowRunId 端到端贯穿；n8n 侧只做关联不做状态权威）。全部 observed_/dispatch_status 字段为镜像，不得当业务终态（29 号 §5.2）。
- **主键**: `id`
- **索引**: `UNIQUE(workflow_run_id)`；`UNIQUE(n8n_execution_id)`（可空唯一，回填后生效）；`idx_opc_link_mission(team_id, mission_id)`；`idx_opc_link_agent_task(team_id, agent_task_id)`
- **逻辑关联**: `mission_id` → 内核 agent_runs；`agent_task_id` → M-9 opc_agent_task（预留，当前可空）；`cost_usage_ref` → T16 成本事件
- **依赖**: `n8n_execution_id` 延迟回填语义、`workflow_run_id` 生成方（Q4 待定，默认建议 GoodJob 生成 `wfr_`+UUID）依赖 T4/T11 结论（见 §4）

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键 |
| team_id | VARCHAR(64) | 否 | — | 29 号草案未列，本材料补充，见 C-4 |
| workflow_run_id | VARCHAR(130) | 否 | — | UNIQUE；GoodJob 生成（Q4 待定） |
| n8n_execution_id | VARCHAR(130) | 是 | NULL | UNIQUE 可空；首个回调/查询回填（延迟回填语义，T4 后定） |
| n8n_workflow_id | VARCHAR(130) | 否 | '' | n8n 侧工作流 id（配置映射） |
| workflow_code | VARCHAR(160) | 否 | '' | 金方砖工作流注册名 |
| mission_id | VARCHAR(80) | 是 | NULL | 双向查询键 A；命名与宽度见 C-1 |
| agent_task_id | VARCHAR(80) | 是 | NULL | 双向查询键 B（M-9 预留） |
| trigger_actor_id | VARCHAR(64) | 否 | '' | 发起者（用户/Agent/Scheduler 语境） |
| observed_n8n_status | VARCHAR(24) | 是 | NULL | n8n 状态观测镜像（非权威） |
| observed_at | DATETIME(3) | 是 | NULL | |
| last_event_type | VARCHAR(40) | 是 | '' | 最近回调摘要 |
| last_event_at | DATETIME(3) | 是 | NULL | |
| dispatch_status | VARCHAR(24) | 是 | '' | goodjob→n8n 派发镜像（29 号 §1.4） |
| cost_usage_ref | VARCHAR(64) | 是 | NULL | 指向成本事件（T16，约束 3） |
| created_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |
| updated_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |

### 2.7 opc_n8n_observed_mirror（新建；来源 33 号 §3）

- **用途**: n8n 侧观测镜像（约束 2：只镜像不裁决；全部 observed_* 字段不得被当作业务终态）。冲突时 `frozen=1` 冻结镜像原值。
- **主键**: `id`（opcm_ 前缀）
- **索引**: `UNIQUE(workflow_run_id)`；`idx_opc_mirror_mission(team_id, mission_id)`；`idx_opc_mirror_agent_task(team_id, agent_task_id)`
- **逻辑关联**: `workflow_run_id` → opc_n8n_engine_link.workflow_run_id；`cost_usage_ref` → T16 成本事件
- **依赖**: `n8n_execution_id` 延迟回填（同 2.6）

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键，opcm_ 前缀 |
| team_id | VARCHAR(64) | 否 | — | 索引 |
| workflow_run_id | VARCHAR(130) | 否 | — | UNIQUE；GoodJob 生成关联锚点（Q4 待定） |
| n8n_execution_id | VARCHAR(130) | 是 | NULL | 延迟回填（29 号 §4.3） |
| workflow_code | VARCHAR(160) | 否 | '' | |
| mission_id | VARCHAR(80) | 是 | NULL | 索引（双向查询键 A）；命名见 C-1 |
| agent_task_id | VARCHAR(80) | 是 | NULL | 索引（双向查询键 B，预留） |
| observed_n8n_status | VARCHAR(24) | 是 | NULL | waiting→running、unknown→stale 映射后镜像值 |
| observed_at | DATETIME(3) | 是 | NULL | |
| frozen | TINYINT(1) | 否 | 0 | 冲突冻结标记 |
| frozen_reason | VARCHAR(300) | 是 | '' | |
| last_event_type | VARCHAR(40) | 是 | '' | 冻结期照常记录 |
| last_event_at | DATETIME(3) | 是 | NULL | |
| cost_usage_ref | VARCHAR(64) | 是 | NULL | 指向成本事件（T16）；与 2.6 重复，见 C-5 |
| created_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |
| updated_at | DATETIME(3) | 否 | CURRENT_TIMESTAMP(3) | |

### 2.8 opc_monitor_reconciliation（新建；来源 33 号 §3）

- **用途**: 状态冲突对账条目（冻结镜像、保留双方原始值，禁止 last-writer-wins）。
- **主键**: `id`（opcr_ 前缀）
- **索引**: `idx_opc_rec_workflow(team_id, workflow_run_id)`；`idx_opc_rec_resolution(team_id, resolution)`
- **逻辑关联**: `workflow_run_id` → opc_n8n_engine_link；`mission_run_id` → 内核 agent_runs

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键，opcr_ 前缀 |
| team_id | VARCHAR(64) | 否 | — | 索引 |
| workflow_run_id | VARCHAR(130) | 否 | — | 索引 |
| mission_run_id | VARCHAR(80) | 是 | '' | 命名/宽度见 C-1 |
| kind | VARCHAR(40) | 否 | — | n8n_vs_n8n_terminal / n8n_vs_goodjob_terminal |
| n8n_observed_value | VARCHAR(40) | 是 | '' | n8n 侧原始值（保留不覆盖） |
| goodjob_observed_value | VARCHAR(40) | 是 | '' | GoodJob 侧原始值（保留不覆盖） |
| detected_at | DATETIME(3) | 否 | — | |
| resolution | VARCHAR(24) | 否 | 'pending_reconciliation' | pending_reconciliation/resolved |
| resolved_by | VARCHAR(64) | 是 | '' | 需 agent.manage 权限 |
| resolved_at | DATETIME(3) | 是 | NULL | |
| note | VARCHAR(500) | 是 | '' | |

### 2.9 opc_monitor_event_log（新建；来源 33 号 §1）

- **用途**: 统一事件日志（追加式；按来源 event_id 幂等判重，重放只标 replayed）。
- **主键**: `id`（opme_ 前缀）
- **索引**: `UNIQUE(event_id)`；`idx_opc_evlog_team(team_id, at)`；`idx_opc_evlog_mission(team_id, mission_run_id)`
- **逻辑关联**: `ref_id` → 各来源记录 id；三键字段与 2.6/2.7 对齐（C-1/C-2/C-3）

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键 |
| at | DATETIME(3) | 否 | — | 索引 |
| team_id | VARCHAR(64) | 否 | — | 索引 |
| kind | VARCHAR(24) | 否 | — | supervisor_audit/mission_terminal/n8n_observation/n8n_cost_usage |
| event_id | VARCHAR(160) | 否 | — | 幂等键（Q4 格式待定），UNIQUE |
| replayed | TINYINT(1) | 否 | 0 | |
| workflow_run_id | VARCHAR(130) | 是 | '' | 索引 |
| mission_run_id | VARCHAR(80) | 是 | '' | 索引；命名见 C-1 |
| agent_task_id | VARCHAR(80) | 是 | '' | 索引 |
| ref_id | VARCHAR(64) | 是 | '' | 关联记录 id |
| summary | VARCHAR(600) | 是 | '' | |

### 2.10 opc_mission_terminal_event（新建；来源 33 号 §4）

- **用途**: Mission 终态回调记录（T14 G-2 缺口接收端落点；Mission 权威状态仍归内核，本表只做回调记录）。
- **主键**: `id`（opct_ 前缀）
- **索引**: `idx_opc_term_mission(team_id, mission_run_id)`；`idx_opc_term_dispatch(supervisor_dispatch_id)`
- **逻辑关联**: `mission_run_id` → 内核 agent_runs；`supervisor_dispatch_id` → opc_agent_dispatch.id；`supervisor_escalation_id` → opc_agent_escalation.id

| 字段 | 类型 | 可空 | 默认 | 说明 |
| --- | --- | --- | --- | --- |
| id | VARCHAR(64) | 否 | — | 主键，opct_ 前缀 |
| occurred_at | DATETIME(3) | 否 | — | 索引 |
| team_id | VARCHAR(64) | 否 | — | 索引 |
| mission_run_id | VARCHAR(80) | 否 | — | 索引；内核 Mission id（agr_） |
| agent_task_id | VARCHAR(80) | 是 | '' | M-9 opc_agent_task 预留 |
| workflow_run_id | VARCHAR(130) | 是 | '' | 已知 n8n 关联锚点时携带 |
| outcome | VARCHAR(20) | 否 | — | succeeded/failed/cancelled/timeout_unknown |
| reason | VARCHAR(500) | 是 | '' | ≤500 字 |
| source | VARCHAR(24) | 否 | — | kernel_hook/n8n_callback/manual/background_runner |
| supervisor_dispatch_id | VARCHAR(64) | 是 | '' | 索引 |
| supervisor_action | VARCHAR(20) | 是 | '' | 空/retry_scheduled/escalated |
| supervisor_escalation_id | VARCHAR(64) | 是 | '' | |

### 2.11 增列：agent_model_calls 加 4 列（来源 32 号 §5）

- **对象表**: 既有 `agent_model_calls`（mysql-store.ts:4815，现有 17 列）
- **用途**: 真实 Provider usage 采集落库 + Agent/Mission 归因维度（24 号 §6.1 约束 3）

| 增列 | 类型 | 可空 | 默认 | 说明 | 兼容性 |
| --- | --- | --- | --- | --- | --- |
| usage_source | VARCHAR(16) | 否 | 'estimated' | provider / estimated；区分真实与估算口径，防估算冒充 provider 口径 | 旧代码写入被 DEFAULT 兜底，读方需处理新值 'provider' |
| total_tokens | INT UNSIGNED | 否 | 0 | 真实总 token（total 缺失时求和） | 纯新增，旧读方忽略 |
| agent_id | VARCHAR(64) | 否 | '' | Agent Registry 关联（T10）；当前调用链暂空串，Registry 接线后透传 | 空串=未归因，无行为影响 |
| mission_id | VARCHAR(64) | 否 | '' | Mission 归因（run_id 之外的显式维度）；当前默认空串 | 空串=未归因，无行为影响 |

- **现状兼容说明**（32 号 §6.1）: 增列评审通过前，MySQL 模式下新字段仅 memory store 落库，mysql `replaceRows` 写入会忽略；**增列本身为追加 NOT NULL DEFAULT 列，对既有代码零破坏**——影响面唯一在 `mysql-store.ts` 的 `agentModelCalls` 写入/读取路径需同步携带新列（属建表批次内的配套代码改动，需单独批准，本材料不执行）。

### 2.12 范围外登记项（不列入决策清单）

- `opc_agent_position_event` 审计事件表（28 号 OQ-1）、capabilities JSON vs 拆平关联表：28 号显式留待 T17 评审，若负责人裁定需要，可在本批次追加决策。
- `opc_agent_task`（M-9）：多份报告以 `agent_task_id` 预留列引用，本表设计未产出，不在本次范围。

---

## 3. 交叉一致性检查（跨报告对齐）

| # | 问题 | 各报告现状 | 统一建议 |
| --- | --- | --- | --- |
| C-1 | **mission 关联键命名不一**：Supervisor 草案用 `mission_run_id`（VARCHAR(64)），Monitor 4 表草案用 `mission_run_id`（VARCHAR(80)），29 号 engine_link 草案用 `mission_id`（未定宽） | mission_id（29）vs mission_run_id（30/33）；宽度 64 vs 80 | **统一为 `mission_run_id VARCHAR(80)`**（内核 id 前缀 agr_，80 宽余量）。engine_link 的 `mission_id` 更名并统一宽度；escalation 草案中 VARCHAR(64)→80。本材料 §2 各表已按统一值落表 |
| C-2 | **workflow_run_id 宽度未全对齐**：Monitor 4 表为 VARCHAR(130)，29 号 engine_link 草案未定类型 | 宽度缺省 | 统一 `VARCHAR(130)`（wfr_ + UUID ≈ 41 字符，130 为 n8n 侧回传 id 兼容余量） |
| C-3 | **agent_task_id 预留键未定宽**：Monitor 为 VARCHAR(80)，29 号未定类型 | 缺省 | 统一 `VARCHAR(80)` 可空，语义标注"M-9 opc_agent_task 预留" |
| C-4 | **engine_link 缺 team_id**：Supervisor/Monitor 全部草案带 team_id（团队隔离是既有安全契约），29 号草案未列 | 缺列 | 补 `team_id VARCHAR(64) NOT NULL` 并纳入索引前缀（本材料 §2.6 已补） |
| C-5 | **cost_usage_ref 重复落位**：engine_link（29）与 opc_n8n_observed_mirror（33）均有 `cost_usage_ref` | 双写风险 | 建议二者均保留但明确分工：link 表记录**派发时**引用位，mirror 表记录**观测事件时**引用位；或裁定为单一权威落 link 表（决策并入 D-6/D-7） |
| C-6 | **主键宽度风格差**：既有表 id 用 VARCHAR(100)（agent_model_calls:4816），opc 草案全为 VARCHAR(64) | 风格差异 | 建议 opc 表维持 VARCHAR(64)（opc 前缀 id 较短），或统一升 VARCHAR(100) 对齐全仓——交负责人定，默认建议维持草案 64 |
| C-7 | **n8n_workflow_id 仅 engine_link 有**：mirror 表只有 workflow_code，无 n8n_workflow_id | 信息缺口 | 建议镜像表补 `n8n_workflow_id VARCHAR(130) NOT NULL DEFAULT ''`（观测锚点完整性），或接受经 link 表查询（决策并入 D-7） |
| C-8 | **幂等键口径依赖 Q4**：engine_link 幂等键 `(workflow_run_id, event_id)`（29 号 §2.3 建议格式），monitor event_log UNIQUE(event_id)（33 号按来源 id 兜底） | 口径待定 | 两表不冲突（事件级 vs 关联级）；event_id 格式 Q4 收敛前维持"来源 id 兜底"口径，建表不受阻 |
| C-9 | **时间戳风格一致** ✅ / **布尔 TINYINT(1) 一致** ✅ / **DATETIME(3) 一致** ✅ | 无问题 | 维持 |

检查结论：共 9 项检查，7 项发现差异（C-1 至 C-8 中 7 项），其中 **C-1（mission 键命名/宽度）与 C-4（engine_link 缺 team_id）为必改项**，已在本材料逐表清单中按统一建议落表；其余 5 项为风格/冗余决策项，随对应表决策项一并裁定。

---

## 4. 依赖与顺序建议

| 顺位 | 表 | 依赖 | 说明 |
| --- | --- | --- | --- |
| 1 | opc_agent_registry、opc_agent_config_version | 无（team_id 关联既有体系） | 被后续 3 张表逻辑引用，必须先建 |
| 2 | opc_agent_dispatch、opc_agent_dispatch_audit、opc_agent_escalation | 顺位 1 | 引用 registry.id；audit/escalation 引用 dispatch.id |
| 3 | agent_model_calls 增列（2.11） | 无硬依赖；agent_id 归因接线依赖 T10 Registry 落地 | 与顺位 1 并行可做；建议同一批次一次执行（32 号 OQ-1 的 MySQL 丢字段窗口随增列关闭） |
| 4 | opc_n8n_engine_link | 顺位 2 的 mission_run_id 语义；**T4/T11 结果**（workflowRunId 生成方 Q4、n8n_execution_id 回填时机、eventId 可靠性） | **可先建表**：字段全部可空/带默认，语义字段（回填、幂等格式）按 T4 结论以数据更新而非改表收敛；若 T4 结论与假设冲突，按 24 号约束 5 暂停受影响部分定向复核 |
| 5 | opc_n8n_observed_mirror、opc_monitor_event_log、opc_mission_terminal_event | 顺位 2/4（逻辑引用，无物理 FK） | 可与顺位 4 同批 |
| — | 批次归属 | — | 顺位 1-3 与批次 5（治理收尾）合并执行风险最低；顺位 4-5 若 T4 未完成可后置为独立小批次（决策项 D-12） |

---

## 5. 风险与回滚

| 风险 | 说明 | 缓解 |
| --- | --- | --- |
| 全部为新建表 + 增列，无删表/改列 | 对既有 131 张表零结构影响 | 增量迁移 `migrateMysqlSchema()` 追加即可 |
| agent_model_calls 增列兼容性 | 4 列均 NOT NULL + DEFAULT（''/0/'estimated'），旧代码读写不受影响；影响面仅 mysql-store.ts 写入路径需同步携带新列（需单独批准的配套代码改动） | 增列与代码改动同批评审；上线前回归 agent-model-governance 相关测试 |
| engine_link/mirror 语义字段依赖 T4 | workflowRunId 生成方、execution_id 回填、eventId 格式未定 | 建表不受阻（列均可空/带默认）；T4 冲突时按约束 5 暂停受影响部分 |
| 幂等键 UNIQUE 冲突 | UNIQUE(event_id) 若来源 id 短暂重复（重放）属预期行为（replayed 标记） | 重放返回 200+replayed，不重复副作用 |

**回滚方案**（均为可逆操作，需独立批准执行）：
- 10 张新表：`DROP TABLE`（注意确认无数据依赖后再执行；event_log/mirror/terminal_event 为记录型，丢失可接受或先导出）。
- 增列回滚：`ALTER TABLE agent_model_calls DROP COLUMN usage_source/total_tokens/agent_id/mission_id`（增列后 MySQL 窗口期内新列数据量有限）。

---

## 6. 评审决策清单（逐项 yes/no，供负责人裁定）

| 决策项 | 内容 | 默认建议 |
| --- | --- | --- |
| D-1 | 批准新建 `opc_agent_registry`（§2.1，含 capabilities/config JSON 列形态） | yes |
| D-2 | 批准新建 `opc_agent_config_version`（§2.2） | yes |
| D-3 | 批准新建 `opc_agent_dispatch`（§2.3，含 UNIQUE(team_id, task_key) 幂等） | yes |
| D-4 | 批准新建 `opc_agent_dispatch_audit`（§2.4） | yes |
| D-5 | 批准新建 `opc_agent_escalation`（§2.5） | yes |
| D-6 | 批准新建 `opc_n8n_engine_link`（§2.6，含 team_id 补列、mission_run_id 统一命名；n8n_execution_id 语义待 T4） | yes（语义字段随 T4 收敛） |
| D-7 | 批准新建 `opc_n8n_observed_mirror`（§2.7，含 cost_usage_ref 双落位取舍、是否补 n8n_workflow_id，见 C-5/C-7） | yes（补列） |
| D-8 | 批准新建 `opc_monitor_reconciliation`（§2.8） | yes |
| D-9 | 批准新建 `opc_monitor_event_log`（§2.9，UNIQUE(event_id) 兜底口径） | yes |
| D-10 | 批准新建 `opc_mission_terminal_event`（§2.10） | yes |
| D-11 | 批准 `agent_model_calls` 4 列增列（§2.11）+ 配套 mysql-store.ts 写入路径代码改动单独批准 | yes |
| D-12 | 建表批次归属：并入批次 5（治理收尾）还是单列建表批次；mission 键统一命名 C-1、主键宽度 C-6 一并裁定 | 并入批次 5；C-1 按 mission_run_id VARCHAR(80) 统一；C-6 维持 VARCHAR(64) |

---

## 7. 更新记录

| 版本 | 日期 | 作者 | 变更 |
| --- | --- | --- | --- |
| v1.0 | 2026-12-14 | opc_* 表汇总评审智能体 | 初版：汇总 28/29/30/32/33 号字段草案为 10 张新建表 + 1 项增列的统一评审材料；交叉一致性检查 9 项（7 项差异，C-1/C-4 必改）；依赖顺序、风险回滚、12 项决策清单；未执行任何 DDL、未修改任何代码与既有报告。 |
| v1.1 | 2026-12-14 | 项目负责人批准（登记） | **批准记录**：D-1~D-11 逐项批准（yes）；D-12 按默认裁定——建表批次并入批次 5（治理收尾），C-1 按 `mission_run_id VARCHAR(80)` 统一，C-6 维持 `VARCHAR(64)`。批准范围仅限设计决策落定；未执行任何 DDL，建表实施待批次 5/建表批次独立审批（前置：备份恢复验证）。批准方式：负责人对评审材料整体"按建议批准"（2026-12-14 会话确认）。 |
