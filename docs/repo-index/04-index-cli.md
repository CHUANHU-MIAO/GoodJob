# 04 · 仓库索引 CLI 使用文档（repo-index-cli）

- **版本**：v1.0
- **本工具捕捉 SHA**：`878b4c835cd7d11a8cd9b2f0f3a1d9642027d058`（完整 40 位，`git rev-parse HEAD`，2026-12-13 实跑复核）
- **建立日期**：2026-12-13
- **位置**：`scripts/repo-index-cli.mjs`（单文件，零第三方依赖，仅 Node 标准库）
- **定位**：落地 `03-semantic-retrieval-plan.md` §3 "中期"路线中的**自动扫描 + 一致性校验**部分；**不做**向量检索（那是"长期"阶段）。

---

## 1. 定位与章程衔接（先读这个）

- 本 CLI 是 `docs/repo-index/00-index-charter.md` §3 **增量更新机制**的**辅助校验器**，不是权威事实来源。
  00 章程 §1 硬原则"索引不是代码事实的权威来源"**同样适用于本工具**：`scan` 输出也只是快照，
  任何 Agent 做修改前仍必须回到实际源文件核实。
- 衔接方式：各任务 Agent 按章程 §3 在 01/02 号索引"更新记录"表**人工登记**计数后，运行 `check` 对账；
  出现漂移（退出码 1）即提示"更新记录未登记"或"索引计数有误"，由人复核后修订索引（修订索引文档，而不是改基线凑数）。

## 2. 子命令

| 命令 | 作用 | 输出 |
|---|---|---|
| `node scripts/repo-index-cli.mjs scan` | 事实扫描（只读仓库） | JSON 到 stdout，供其他 CLI/AI 消费 |
| `node scripts/repo-index-cli.mjs check` | 与 01/02 号索引登记基线对账 | 人读漂移报告；退出码 0=一致 / 1=漂移 |
| `node scripts/repo-index-cli.mjs check --json` | 同上 | 机器可读 JSON（含 findings 数组） |
| `node scripts/repo-index-cli.mjs help` | 帮助 | 文本 |

npm 入口（根 package.json 仅新增此一行 script，其余未动）：`npm run repo-index -- <子命令>`。

### 2.1 scan 输出结构（字段命名与 01/02 号索引术语对齐）

```json
{
  "tool": "repo-index-cli",
  "generatedAt": "<ISO 时间>",
  "headSha": "<git rev-parse HEAD>",
  "workspaces": { "count": 5, "names": ["backend", "frontend", "integration-worker", "integration-sdk", "goodjob-runner"] },
  "backendRoutes": {
    "fileCount": 26,
    "endpointTotal": 585,
    "files": [{ "file": "agent.ts", "endpoints": 49, "methods": { "get": 24, "post": 20, "put": 2, "patch": 2, "delete": 1 } }]
  },
  "frontendModules": { "fileCount": 49, "files": ["..."] },
  "composeServices": {
    "serviceCount": 5,
    "services": [{ "name": "postgres", "profiles": ["legacy-migration"] }]
  },
  "database": { "schemaMysqlCreateTables": 132, "integrationMysqlCreateTables": 21, "totalCreateTables": 153 }
}
```

计数口径（与索引一致，保证可对账）：

- 路由端点：`backend/src/routes/*.ts` 内 `app.get|post|put|patch|delete(` 出现次数（02 §1.2 同口径为 grep 统计）。
- 前端模块：`frontend/src/modules/*.ts` 文件数（01 §2.2 / 02 §6 口径）。
- compose 服务：`deploy/docker-compose/compose.yml` `services:` 下两层缩进服务名 + `profiles`（01 §4.3 口径；`profiles` 为空 = 常驻）。
- 数据库：`backend/schema.mysql.sql` 与 `backend/src/integrations/integration-mysql-schema.ts` 的 `CREATE TABLE` 计数（01 §5 口径）。

### 2.2 check 的声明式基线

CLI 内维护结构化 `EXPECTED` 基线（`scripts/repo-index-cli.mjs` 中 `ROUTES_EXPECTED` / `ROUTES_EXPECTED_ABSENT` / `EXPECTED` 三个常量），**每条注明来源**（01/02 号索引章节或更新记录行）。当前基线来源：

| 基线 | 值 | 来源 |
|---|---|---|
| workspaces | 5 个 | 01 §1 工作区表 |
| backendRoutes.fileCount | 26 | 01 §2.1 + 01 更新记录批次 4 行（27→26） |
| backendRoutes.removedFilesAbsent | communication/commission/knowledge-exams/lead-ads/social.ts | 02 §1.2 划线条目 |
| backendRoutes.perFileEndpoints | 逐文件 26 项（合计 584） | 02 §1.2 逐文件登记值 |
| frontendModules.fileCount | 49 | 02 更新记录批次 4 行（50→49） |
| composeServices | mysql/postgres/backend-migrate/backend/gateway（含 profile） | 01 §4.3 |
| composeServicesAbsent | communication、communication-migrate | 批次 4 物理删除 |
| database.createTables | 132 + 21 | 01 §5 |

**索引更新后如何同步基线**：人工把"更新记录"新行的计数誊入 `EXPECTED`（改 `scripts/repo-index-cli.mjs`），并在该行上方注释补来源；这是唯一需要维护的地方。

## 3. 设计决策：为什么声明式对账，而不是解析索引全文

1. **索引是给人读的 Markdown**：更新记录表里有划线条目、括号夹注、近似值（如 iam.ts "59→~39"），自然语言解析脆弱且易误读；结构化基线 + 来源注释把"人登记的事实"固化成机器可比对的形状。
2. **避免双权威**：若 CLI 反向解析索引全文，索引文本就成了 CLI 的输入契约，索引任何措辞变化都会弄坏工具；声明式基线把契约收敛为"更新记录行的数字"，变更面最小。
3. **与"索引非权威"原则一致**：基线只是"索引曾经登记过什么"，不是"代码应该是什么"；check 报出的漂移必须由人回源码判定是"索引没更新"还是"索引写错了"，工具不做裁决。

## 4. 退出码约定（CI 可用）

| 退出码 | 含义 |
|---|---|
| 0 | scan 正常完成；或 check 判定"一致" |
| 1 | check 判定"漂移"（findings 中任一项 status=drift）；或未知子命令 |

## 5. 实跑验证结果（捕捉 SHA 878b4c8，2026-12-13）

### 5.1 scan 摘录

- workspaces：**5**（backend、frontend、integration-worker、integration-sdk、goodjob-runner）
- backendRoutes：**26 个文件 / 585 个端点**（索引 02 §1.2 逐文件登记合计 584）
- frontendModules：**49 个**
- composeServices：**5 个**（mysql 常驻、postgres=legacy-migration、backend-migrate=tools、backend 常驻、gateway 常驻）
- database：132 + 21 = **153 张 CREATE TABLE**

### 5.2 check 实跑结果：**发现真实漂移（退出码 1）**

7 项 findings 中 6 项一致，1 项漂移——`backendRoutes.perFileEndpoints`，02 号索引 §1.2 逐文件登记值与代码实测不符（此为工具捕捉到的**真实发现**，需人工复核后修订 02 号索引）：

| 路由文件 | 索引登记 | 实测 | Δ | 备注 |
|---|---|---|---|---|
| agent.ts | 54 | 49 | -5 | 02 §1.2 #24"批次3 66→54"，实测 49 |
| iam.ts | ~39（近似） | 45 | +6 | 索引本身标注近似值 |
| knowledge-governance.ts | 11 | 13 | +2 | 02 §1.2 #19a"11 个 /api/knowledge/* 端点" |
| prospect-list.ts | 30 | 29 | -1 | 02 §1.2 #2 |
| tools.ts | 29 | 28 | -1 | 02 §1.2 #22 |

其余维度（工作区 5、routes 文件数 26、5 个已删路由文件均不存在、前端模块 49、compose 服务与 profile、建表 132+21）全部一致。

> 处理原则：本工具**不自动修订** 02 号索引（索引更新属人工登记职责，章程 §3）；漂移明细已列出，供主控 Agent 派发索引修订任务时逐文件 `grep -cE "app\.(get|post|put|patch|delete)\(" backend/src/routes/<file>` 复核。

## 6. 边界与不做清单（沿 03 号 §4）

- 只读仓库；不修改源码、配置、数据库（根 package.json 仅新增 1 行 npm script）。
- 不引入第三方依赖、不做向量检索、不做可视化。
- scan/check 不含密钥、凭据或客户敏感数据。

## 更新记录

| 日期 | 触发 commit | 更新范围 | 执行 Agent |
| --- | --- | --- | --- |
| 2026-12-13 | `878b4c835cd7d11a8cd9b2f0f3a1d9642027d058`（工作区未提交，捕捉 HEAD） | 初版：scan/check/help 三子命令、声明式基线（来源 01/02 号索引）、实跑验证发现 02 §1.2 五处端点计数漂移 | repo-index-cli 开发 Agent（线 D） |
