# 36 — opc 建表批次执行记录（D-1~D-11 落地）

- **日期**: 2026-12-14
- **执行 commit**: `4d6e810 feat(opc建表批次): 34号 D-1~D-11 落地 — 10 张 opc_* 表 + agent_model_calls 4 列增列`
- **性质**: 建表批次独立审批执行记录。负责人于 2026-12-14 服务器部署完成确认后，对主控提出"先建表（已批准、不依赖 n8n），再装 n8n 做 T4"的执行顺序明确回复"继续开发"，视为建表批次独立审批通过。

## 1. 前置条件

- **备份恢复验证**（34 号 §6 批准记录要求的前置）:
  - DDL 前 `mysqldump --single-transaction` 全库备份：`/data/backups/goodjob_crm-pre-opc-tables-20261214-183841.sql.gz`（58K，服务器 192.168.1.245）。
  - 恢复演练：导入临时库 `goodjob_crm_bak_verify`，核对 **tables=230、users=1** 与原库一致后 DROP。验证通过。
  - 注：dump 不含建库语句，恢复需先 `CREATE DATABASE`。

## 2. 代码改动（backend/src/mysql-store.ts，+183/-3）

- `ensureSchema()` 末尾新增 **10 张 opc_* 表** DDL（`CREATE TABLE IF NOT EXISTS`，幂等）：
  1. `opc_agent_registry`（UNIQUE(code,team_id) + idx(team_id,status)）
  2. `opc_agent_config_version`（UNIQUE(position_id,version)）
  3. `opc_agent_dispatch`（UNIQUE(team_id,task_key) 幂等 + idx(team_id,status)）
  4. `opc_agent_dispatch_audit`（idx(team_id,at) + idx(dispatch_id)）
  5. `opc_agent_escalation`（idx(team_id,status) + idx(dispatch_id)）
  6. `opc_n8n_engine_link`（UNIQUE(workflow_run_id)、UNIQUE(n8n_execution_id) 可空、idx(team_id,mission_run_id)、idx(team_id,agent_task_id)）
  7. `opc_n8n_observed_mirror`（UNIQUE(workflow_run_id) + mission/agent_task 索引）
  8. `opc_monitor_reconciliation`（idx(team_id,workflow_run_id)、idx(team_id,resolution)）
  9. `opc_monitor_event_log`（UNIQUE(event_id) + team/mission 索引）
  10. `opc_mission_terminal_event`（idx(team_id,mission_run_id)、idx(supervisor_dispatch_id)）
- 交叉检查落表：C-1 `mission_run_id VARCHAR(80)` 统一（engine_link 的 mission_id 更名）、C-2 `workflow_run_id VARCHAR(130)`、C-3 `agent_task_id VARCHAR(80)`、C-4 engine_link 补 `team_id`、C-7 mirror 补 `n8n_workflow_id`（D-7 yes 补列）、C-5 cost_usage_ref 双落位保留（分工见 34 号 §3）、C-6 主键维持 VARCHAR(64)。
- `agent_model_calls` 4 列增列（`ensureColumn`，NOT NULL + DEFAULT 零破坏）：`usage_source VARCHAR(16) DEFAULT 'estimated'`、`total_tokens INT UNSIGNED DEFAULT 0`、`agent_id VARCHAR(64) DEFAULT ''`、`mission_id VARCHAR(64) DEFAULT ''`。
- 配套读写路径同步（D-11 范围内）：`replaceRows` 写入列清单扩为 20 列（usageSource 缺省 estimated、totalTokens ?? 0、agentId/missionId || ""）；`loadAgentModelCalls` 读取映射携带 4 新字段。
- `GOODJOB_MYSQL_SCHEMA_VERSION`：`1.4.36-peer-shared-pool` → `1.4.37-opc-stage4-tables`。

## 3. 验证

- 本地：`tsc --noEmit` 全量通过；回归 3 条全绿（agent-model-governance-test / opc/model-usage-tracker-test / mysql-store-read-path-test）。
- 服务器（192.168.1.245，MySQL 8.4）：重跑 `deploy-ubuntu.sh`（run9）执行 `migrateMysqlSchema()`：
  - 表总数 230 → **240**（`opc_%` 恰好 10 张）。
  - `agent_model_calls` 列数 16 → **20**（usage_source/total_tokens/agent_id/mission_id 依序在表尾）。
  - `/api/health` = `{"ok":true,"store":"mysql","prospectQueue":{"mode":"mysql_polling","running":true,"degraded":false}}`。
  - 迁移幂等性顺带验证：既有 230 张表 + 数据（users=1）无损。

## 4. 遗留与后续

- `n8n_workflow_id` 语义、`n8n_execution_id` 回填时机、`event_id` 幂等格式：随 T4（n8n 连通性验证）收敛，建表已不受阻。
- D-12（表清理）按裁定并入批次 5，仍需独立审批。
- agent_id 归因接线（T10 Registry 落地后透传）仍在 35 号 §5 残余项清单。
- 本地测试环境限制：MySQL 路径的写入回归在服务器验证（本地无 MySQL 实例）。

## 5. 索引登记

- `docs/repo-index/01-repo-structure.md`：表清单约 153 → 约 163 张，新增 OPC 功能域行；mysql-store.ts 行数 15,666 → 15,841。
- 索引 CLI `npm run repo-index` check 建议在下次索引巡检时复核（本批次仅做条目增量更新）。
