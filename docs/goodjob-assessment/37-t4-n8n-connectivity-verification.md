# 37 — T4 n8n 连通性验证记录（独立部署 + 双向 API/回调）

- **日期**: 2026-12-14
- **服务器**: 192.168.1.245（Ubuntu 26.04，与 GoodJob 同机独立部署）
- **性质**: V0.5 阶段 1 第 4 项「API/回调连通性验证（T4）」执行记录。24 号 §4.1 将 T4 列为 R1/R9 批准后的首个动作，24 号 §6.1 约束 5 要求「若 T4 结果与 R1/R2/R7/R9 裁定冲突，暂停受影响部分并启动定向复核」。本记录给出验证事实与不冲突结论。

## 1. 结论

**双向连通验证通过，24 号九行裁定与四区归属无需定向复核。**

| 方向 | 验证方式 | 结果 |
| --- | --- | --- |
| GoodJob → n8n（入站触发） | 以 `goodjob-crm` 服务账号 `POST http://127.0.0.1:5678/webhook/{path}` | HTTP 200，n8n 生成 `exec_id=1`、`status=success`、`mode=webhook` |
| n8n → GoodJob（回调） | 工作流内 HTTP Request 节点 `GET http://127.0.0.1:4188/api/health` | 返回 `{"ok":true,"store":"mysql","prospectQueue":{...}}`，经 webhook `responseMode=lastNode` 回传调用方 |
| n8n 公开 API | `X-N8N-API-KEY` 访问 `/api/v1/workflows`、`/api/v1/executions` | 均 HTTP 200，读写与执行记录查询可用 |

端到端闭环成立：一次 webhook 调用同时证明 GoodJob 可触发 n8n 流程、n8n 可回调 GoodJob 并取回业务响应。

## 2. 部署形态（实际落地，与部署方式自选原则一致）

- **n8n 版本**: 2.50.11（npm 全局安装，无 Docker）。24 号 §6.1 约束 6「版本暂不锁定为 v3」——本记录仅登记实际验证版本，不构成版本锁定。
- **运行时**: 官方静态二进制 Node **v24.24.0**（`/opt/node24-official`）。n8n 2.50 要求 Node ≥ 24。
- **systemd**: `n8n.service`，`User=goodjob-crm`，`ExecStart=/opt/node24-official/bin/node /usr/local/lib/node_modules/n8n/bin/n8n start`。
- **关键环境变量**: `N8N_USER_FOLDER=/data/n8n`、`N8N_PORT=5678`、`N8N_HOST=192.168.1.245`、`WEBHOOK_URL=http://192.168.1.245:5678/`、`N8N_SECURE_COOKIE=false`、诊断与版本通知关闭。
- **凭据存放（服务器本地，600 权限，不入库）**: 加密密钥 `/data/n8n-encryption-key.txt`、公开 API Key `/data/n8n-api-key.txt`。
- **账号**: owner `n8n-admin@opc.local`（`global:owner`，经 `/rest/owner/setup` 初始化）；公开 API Key label `goodjob-t4b`，14 项 scopes，有效期 1 年。

## 3. 安装过程中的问题与处置

| # | 问题 | 处置 |
| --- | --- | --- |
| 1 | Ubuntu 仓库 Node 22.22.1（动态链接）下 `isolated-vm` 原生编译链接失败 | 改用 Node 官方静态二进制分发 |
| 2 | n8n 2.50.11 启动校验要求 Node ≥ 24（22.x 报版本不满足） | 部署官方 Node 24.24.0；`/usr/local/bin/node` 软链指向新版，`/usr/bin/node` 保持 22.22.1，GoodJob 服务显式路径不受影响 |
| 3 | `@confluentinc/kafka-javascript` 无预编译二进制走源码编译，其 zlib 源码自 zlib.net 下载被严重限速 | 非故障，最终完成；记录为后续安装耗时预期 |
| 4 | n8n 2.50 REST 形态与既有认知不一致（详见 §4） | 逐项探测确认，作为 T13 适配层实现输入 |

## 4. n8n 2.50 API 形态事实（T13 适配层实现输入）

- **owner 初始化**: `POST /rest/owner/setup`，body `{email, firstName, lastName, password}`；未初始化时 `/rest/settings` 返回 `userManagement.showSetupOnFirstLoad=true`。
- **登录**: `POST /rest/login`，字段为 **`emailOrLdapLoginId` + `password`**（不是 `email`）。
- **API Key 创建**: `POST /rest/api-keys`，必须同时提供 `expiresAt`（number，Unix 秒）与 `scopes`（array）；响应 `apiKey` 字段为脱敏值，**原始密钥在 `rawApiKey`**，仅创建时可见一次。
- **API Key scopes 白名单**: 必须取自 `@n8n/permissions` 的 `OWNER_API_KEY_SCOPES`；激活/停用为 **`workflow:activate` / `workflow:deactivate`**（非 publish/unpublish）；`credential:read` 不在 API Key 允许集合内（仅 `credential:list`）。传入集合外的 scope 返回 `400 Invalid scopes for user role`。
- **公开 API**: `/api/v1/*`，认证头 `X-N8N-API-KEY`。
- **webhook 注册延迟**: 工作流激活/停用后 webhook 注册非即时——激活后数秒内可能返回 `404 not registered`；停用后约 10 秒内仍响应，之后才 404。**T13 若做「由 GoodJob 侧启停流程」需容忍该延迟，不可当作同步生效。**

## 5. 对 24 号裁定的支撑（约束 5 复核结论）

| 裁定行 | T4 事实支撑 | 是否冲突 |
| --- | --- | --- |
| R1 定时触发/外部事件接入归 n8n | webhook trigger 可用，激活即注册生产 URL，停用即注销 | 不冲突 |
| R2 跨系统/跨 Agent 编排归 n8n | 工作流可编排节点并回调 GoodJob，GoodJob 侧无需自建画布即可承接 | 不冲突 |
| R7 流程级运行记录归 n8n | `/api/v1/executions` 可读 `id` / `workflowId` / `status` / `mode` / `startedAt`，可作为 `opc_n8n_engine_link.n8n_execution_id` 与 `workflow_run_id` 的关联锚点 | 不冲突 |
| R9 外部系统连接逐项裁定 | n8n 节点可发起通用 HTTP 调用，能力可用；裁定表（T11）仍需按项决策 | 不冲突（不构成裁定） |

## 6. 安全与遗留项

- **n8n 监听 `*:5678`（所有网卡）**: UI 由 owner 账号密码保护，但 **webhook 路径本身无认证**。R6 已要求「n8n 回调签名校验」，T13 适配层必须落地签名校验后再开放任何生产 webhook。本次探针工作流已停用（`active=false`），复测确认停用后返回 404。
- **`N8N_SECURE_COOKIE=false`**: 当前为 HTTP 部署的权宜设置，若后续改 HTTPS 必须改回。
- **凭据体系不共享**: n8n 自有凭据体系与 GoodJob `integration-credential-vault.ts` 相互独立（R6 已注明），T13 需明确凭据注入路径。
- **探针工作流保留**: `T4-connectivity-probe`（id `lMuKy57xHMeu0enO`）保留为停用状态以便复测；正式接入前应删除或改名。
- **T11 唯一执行方裁定表** 仍待 R9 批准后产出；裁定前维持「禁止两侧同时接入同一外部系统」。

## 7. 验证证据（服务器侧实际输出）

```
exec_id=1 workflow=lMuKy57xHMeu0enO status=success mode=webhook started=2026-12-14T11:56:33.015Z
webhook 响应体（lastNode 回传）: {"ok":true,"store":"mysql","prospectQueue":{"mode":"mysql_polling","running":true,"degraded":false}}
停用后复测: {"code":404,"message":"The requested webhook \"POST {path}\" is not registered."}
服务状态: n8n=active goodjob-crm=active nginx=active mysql=active
```
