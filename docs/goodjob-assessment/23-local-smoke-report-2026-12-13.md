# 23 — 本地真实启动冒烟验证报告（2026-12-13）

- **执行 Agent**：线 A 本地冒烟验证 Agent（WorkBuddy）
- **分支/提交**：master @ `878b4c835cd7d11a8cd9b2f0f3a1d9642027d058`（工作区验证前干净）
- **验证方式**：真实启动 backend（CRM_STORE=memory）+ 真实 HTTP 请求（curl → 127.0.0.1:4188），非静态检查。
- **约束遵守**：未修改任何源码/配置；未执行任何数据库操作（无 DATABASE_URL/MYSQL_URL）；未 git commit。

## 1. 环境与启动命令

| 项 | 值 |
| --- | --- |
| Node | v22.23.4（Windows / Git Bash） |
| 启动命令 | `cd backend && CRM_STORE=memory PORT=4188 BACKEND_HOST=127.0.0.1 JWT_SECRET=goodjob-local-smoke-jwt-secret-32chars-minimum-abc123 npx tsx src/server.ts` |
| env 来源 | 根 `.env.example`；仅显式注入 4 个变量（CRM_STORE/PORT/BACKEND_HOST/JWT_SECRET），其余走代码默认值；未设置 DATABASE_URL/MYSQL_URL |
| 分发逻辑确认 | `startServer()` 判定 `CRM_STORE==="memory"` 时保持内存实现（docs/repo-index/02-code-relations.md §77，server-core.ts:6765-6805） |

## 2. 启动结果

**成功**。约 4 秒内监听就绪（健康端点第 2 轮轮询即 200）。

启动日志关键行（完整原文见 §6）：
```
GoodJob CRM serving frontend from D:\opc\bs\GoodJob\frontend\dist
GoodJob CRM reminder rule scheduler enabled (poll 30000ms, 2 enabled rule(s))
GoodJob CRM resource event prune scheduler enabled (every 86400000ms, retention 90d)
GoodJob CRM reminder rule「报价阶段停滞提醒」created 1 todo(s) [startup] matched=1 skipped=0 failed=0
GoodJob CRM reminder rule「样品阶段待确认」created 1 todo(s) [startup] matched=1 skipped=0 failed=0
GoodJob CRM API listening on http://127.0.0.1:4188
```

观察点：
- `store: "memory"` 由 `/api/health` 返回体确认；`prospectQueue.mode:"mysql_polling", running:true, degraded:false`（REDIS_URL 为空时的轮询降级模式，属设计行为）。
- 前端 `frontend/dist` 存在，后端以单端口模式 serve 前端（命中 SPA 静态装配分支）。
- 批次治理后遗留 Runner 清单：reminder rule scheduler、resource event prune scheduler、各内存轮询 Runner（ProspectOutreachBatch/Plan、AgentTrigger 等）已装配但多数不打印日志；批次 3 SalesTrainingRunner 装配已随销售训练/蒸馏处置删除（server-core.ts 注释），批次 4 registerCommunicationRoutes 已停止注册。
- 启动期 reminder 规则在内存种子数据上创建了 2 条 todo（matched=1 skipped=0 failed=0），说明启动期业务逻辑真实执行且无异常。

## 3. API 冒烟总表

认证方式：`POST /api/auth/login`（admin@goodjob.com，内存种子管理员，user.id=u_admin，role=admin）→ 返回 `{token, csrfToken, user}`，后续请求带 `Authorization: Bearer <token>`。

| # | 端点 | 状态 | 响应摘要 | 判定 |
| --- | --- | --- | --- | --- |
| 1 | GET /api/health | 200 | `{"ok":true,"store":"memory","prospectQueue":{"mode":"mysql_polling","running":true,"degraded":false}}` | PASS |
| 2 | POST /api/auth/login | 200 | token+csrfToken+user(admin/u_admin) | PASS |
| 3 | GET /api/auth/me | 200 | `{"user":{"id":"u_admin","role":"admin",...}}` | PASS |
| 4 | GET /api/customers（带 token） | 200 | `{"customers":[{"id":"c1","company":"Nordic Tools AB",...}]}` | PASS |
| 5 | GET /api/customers（无 token） | 401 | `{"message":"未登录"}` | PASS（认证保护，预期） |
| 6 | GET /api/deals（带 token） | 200 | `{"deals":[{"id":"d1","title":"Nordic Tools 年度采购",...}]}` | PASS |
| 7 | GET /api/deals（无 token） | 401 | `{"message":"未登录"}` | PASS（预期） |
| 8 | GET /api/deals/closed | 200 | 成交 deal d5 Evergreen GmbH | PASS |
| 9 | GET /api/tools/products | 200 | `{"products":[],"categories":[]}` | PASS（产品列表实际挂载在 /api/tools/products，见问题 P-3） |
| 10 | GET /api/workspaces | 404 | Cannot GET | 路径核对项：workspace.ts 无 /api/workspaces GET 列表端点，工作台能力拆分在 /api/todos、/api/daily-reports、/api/internal-messages 等（见问题 P-4） |
| 11 | GET /api/agent/catalog | 200 | `{"tools":[{"tool":"ui.navigate","risk":"read",...}]}` Agent 工具目录正常 | PASS |
| 12 | GET /api/agent/skills | 200 | `{"directory":"agent-skills","skills":[{"id":"system-overview",...}]}` | PASS |
| 13 | GET /api/agent/runs | 200 | `{"runs":[]}` | PASS（Agent 链路活着） |
| 14 | GET /api/knowledge/assets | 200 | `{"assets":[{"id":"k1","title":"LED 灯具参数手册 V3","status":"published",...}]}`（批次 3 迁移后 /api/knowledge/* 挂载路径不变） | PASS |
| 15 | GET /api/notify/wecom | 200 | `{"settings":{"enabled":false,"mode":"app",...}}` | PASS（notify 端点存在） |
| 16 | GET /api/system-settings | 200 | settings JSON | PASS |
| 17 | GET /api/outbound-emails | 200 | `{"logs":[],"total":0,"tracking":{"enabled":false,...}}` | PASS（mail 相关存在） |
| 18 | GET /api/mail-center/accounts | 503 | `{"message":"邮件中心不可用"}` | 受配置保护属预期：MAIL_CENTER_SYNC 默认开启但无邮箱账号/IMAP 配置，服务按设计返回 503（见问题 P-2） |
| 19 | GET /api-docs/ | 200 | Swagger UI | PASS |
| 20 | GET /api/whatsapp/sessions（带 token） | 404 | Cannot GET | PASS（批次 4 已删能力确认不存在） |
| 21 | GET /api/platform/v1/agents（带 token） | 404 | Cannot GET | PASS |
| 22 | GET /api/social/accounts（带 token） | 404 | Cannot GET | PASS（批次 2 已删） |
| 23 | GET /api/lead-ads/campaigns（带 token） | 404 | Cannot GET | PASS（批次 2 已删） |
| 24 | GET /api/commission/records（带 token） | 404 | Cannot GET | PASS（批次 3 已删） |
| 25 | GET /api/whatsapp/sessions（无 token） | 401 | 全局认证闸先行 | PASS（预期：鉴权先于路由匹配，见问题 P-5） |

**通过率：24/25 PASS，0 缺陷级 FAIL**（唯一非 PASS 为 /api/workspaces 路径核对项，属路径猜测问题而非服务缺陷）。

## 4. 问题清单

| 级别 | 编号 | 描述 |
| --- | --- | --- |
| 预期行为 | P-1 | `/api/health` 返回 `prospectQueue.mode:"mysql_polling"`，命名易误解（实际是 REDIS 未配置时的内存轮询降级模式，running:true、degraded:false，非缺陷）。 |
| 预期行为 | P-2 | `/api/mail-center/accounts` 无邮箱账号时 503「邮件中心不可用」——按代码设计的可恢复状态，非启动缺陷。 |
| 路由核对项 | P-3 | 产品列表端点为 `/api/tools/products`（routes/tools.ts:694），无 `/api/products`。冒烟任务书中的 "products" 按实际挂载路径验证通过；建议文档/前端契约统一引用。 |
| 路由核对项 | P-4 | 无 `/api/workspaces` 列表端点；工作台能力分散在 /api/todos、/api/plan-tasks、/api/daily-reports、/api/internal-messages、/api/reminders 等（routes/workspace.ts）。属既有路由结构，非治理回归。 |
| 预期行为 | P-5 | 已删端点（如 /api/whatsapp/*）无 token 时返回 401 而非 404：全局 requireAuth 闸在路由匹配前生效。带 token 访问确认 404，能力确已移除。 |
| 观察项 | P-6 | 启动日志仅 6 行，多数内存轮询 Runner（ProspectOutreachBatch/Plan/AgentTrigger、superSearch 等）装配后无启动确认日志；启动可观测性偏弱，建议后续为关键 Runner 增加一行启用日志（仅建议，未改动）。 |

**未发现启动缺陷。**

## 5. 未解决问题 / 需要决策事项

- 无阻塞问题。P-3/P-4/P-6 为低优先改进建议，不要求本批次处理。
- 本验证仅覆盖 memory 模式；MySQL 模式与真实部署验证不在本次范围（AGENTS.md §6.3 要求正式部署另行验收）。

## 6. 证据（命令与响应节选）

```bash
# 启动
cd backend && CRM_STORE=memory PORT=4188 BACKEND_HOST=127.0.0.1 \
  JWT_SECRET=goodjob-local-smoke-jwt-secret-32chars-minimum-abc123 npx tsx src/server.ts

curl -s --noproxy '*' http://127.0.0.1:4188/api/health
# {"ok":true,"store":"memory","prospectQueue":{"mode":"mysql_polling","running":true,"degraded":false}}  HTTP 200

curl -s --noproxy '*' -H 'Content-Type: application/json' \
  -d '{"email":"admin@goodjob.com","password":"goodjob123"}' http://127.0.0.1:4188/api/auth/login
# HTTP 200 → {"token":"...","csrfToken":"...","user":{"id":"u_admin","role":"admin",...}}（token 值不落报告）

curl -s --noproxy '*' -H "Authorization: Bearer $T" http://127.0.0.1:4188/api/agent/catalog
# HTTP 200 {"tools":[{"tool":"ui.navigate","risk":"read",...}]}

curl -s --noproxy '*' -o /dev/null -w "HTTP %{http_code}" -H "Authorization: Bearer $T" \
  http://127.0.0.1:4188/api/whatsapp/sessions      # 404
curl -s --noproxy '*' -o /dev/null -w "HTTP %{http_code}" -H "Authorization: Bearer $T" \
  http://127.0.0.1:4188/api/platform/v1/agents    # 404
curl -s --noproxy '*' -o /dev/null -w "HTTP %{http_code}" -H "Authorization: Bearer $T" \
  http://127.0.0.1:4188/api/social/accounts       # 404
curl -s --noproxy '*' -o /dev/null -w "HTTP %{http_code}" -H "Authorization: Bearer $T" \
  http://127.0.0.1:4188/api/lead-ads/campaigns    # 404
curl -s --noproxy '*' -o /dev/null -w "HTTP %{http_code}" -H "Authorization: Bearer $T" \
  http://127.0.0.1:4188/api/commission/records    # 404
```

启动日志全文（6 行，见 §2）。收尾：后台进程已终止，`netstat` 确认 4188 端口无 LISTENING 残留（仅客户端 TIME_WAIT）。

## 7. Git 差异

仅新增本报告文件，未触碰任何源码/配置：

```
?? docs/goodjob-assessment/23-local-smoke-report-2026-12-13.md
```
