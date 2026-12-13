# 构建基线核查报告（批次 1：工程基线修复 / A 类）

- 日期：2026-12-13
- 执行 Agent：工程基线 Agent（general-purpose-1）
- 仓库：D:/opc/bs/GoodJob，分支 master，开始前工作区干净（回滚 tag：`pre-governance-batch0`）
- 批次约束：本批不删除任何模块、不改源码、只做显式补齐缺失依赖声明级别的修复

## 1. 环境记录

| 项 | 值 |
| --- | --- |
| Node | v22.23.4 |
| npm | 10.9.9 |
| 系统 | Windows（npm script 通过 cmd.exe 执行） |
| 网络 | 系统代理 127.0.0.1:56203 已失效，所有 npm 命令均以 `env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy -u ALL_PROXY -u all_proxy` 前缀绕过代理执行 |
| 包管理方案 | **统一采用 npm workspaces**（根 package.json 声明 workspaces：backend、frontend、integration-worker、integration-sdk、goodjob-runner）。仓库内未发现 `pnpm-workspace.yaml`、`pnpm-lock.yaml` 或任何 `.npmrc`，无 pnpm 残留配置，不做迁移。 |

## 2. 依赖声明核查与修改明细

### 2.1 发现的缺失声明

frontend 的 Globe 依赖链（`frontend/src/planet.ts` 等使用 `globe.gl`/`three`/`topojson-client`）依赖以下包，但 `frontend/package.json` 此前未显式声明，仅作为传递依赖存在于 lockfile 中：

| 包 | lockfile 已解析版本 | 补充位置 | 版本依据 |
| --- | --- | --- | --- |
| `three` | 0.185.1 | dependencies | package-lock.json `node_modules/three` |
| `@types/geojson` | 7946.0.16 | devDependencies | package-lock.json `node_modules/@types/geojson` |
| `@types/topojson-specification` | 1.0.5 | devDependencies | package-lock.json `node_modules/@types/topojson-specification` |

### 2.2 实际修改

- `frontend/package.json`：dependencies 增加 `"three": "^0.185.1"`；devDependencies 增加 `"@types/geojson": "^7946.0.16"`、`"@types/topojson-specification": "^1.0.5"`（均为 lockfile 已解析版本，无新版本漂移）。
- `package-lock.json`：`npm install` 同步新增上述 3 条显式声明（仅 +3 行，未发生依赖图重排）。

### 2.3 附带核查发现（未修改）

- `@types/three` 声明为 `^0.179.0`，而 `three` 实际解析为 0.185.1，类型包与运行时包存在次版本错位；因本次构建通过，未动，建议后续批次对齐。
- 根 package.json 的 dependencies 中存在 `html-to-image`、`imapflow`、`mailparser` —— 属前端/后端运行时依赖被挂在根包的疑似错位，本批不动，建议后续核查归属。

## 3. npm install

- 结果：成功。`added 655 packages in 39s`（real ≈ 40s）。
- 告警：4 条 deprecation warning（whatwg-encoding、scmp、glob@10.5.0、fluent-ffmpeg），均为传递依赖，不阻断，仅记录。

## 4. 构建结果总表

| # | 构建命令 | 结果 | 耗时 | 备注 |
| --- | --- | --- | --- | --- |
| 1 | `npm run build --workspace @goodjob/integration-connector-sdk` | ✅ 成功 | 2.5s | tsc 无报错 |
| 2 | `npm run build --workspace backend` | ✅ 成功 | 19.5s | 清 dist + tsc 无报错 |
| 3 | `npm run build --workspace integration-worker` | ✅ 成功 | 3.8s | tsc 无报错 |
| 4 | `npm run build --workspace @goodjob/local-runner` | ✅ 成功 | 2.9s | tsc 无报错 |
| 5 | `npm run build --workspace frontend`（tsc -b && vite build） | ✅ 成功 | 25.0s（vite 16.1s） | 有 chunk 体积告警（>500kB，见 §6） |

**结论：四个核心 workspace 与前端全部构建通过，无"缺依赖声明"型构建失败，无因缺失依赖需要源码级修复的问题。**

## 5. 测试结果总表

| workspace / 用例 | 结果 | 分级 | 说明 |
| --- | --- | --- | --- |
| `@goodjob/integration-connector-sdk`（manifest 校验等） | ✅ 通过 | — | ok:true，strictManifest/canonicalHash/driverContract 等全过 |
| `@goodjob/local-runner`（runner-test） | ❌ 失败 | **环境阻断（Windows 平台兼容）** | ①npm script 用 `NODE_ENV=test tsx` 前缀，cmd.exe 不支持，直接报错；②绕过方式（bash 设 env）运行后，在 `goodjob-runner/src/workbuddy-adapter.ts:346` spawn 子进程报 `spawn EFTYPE`（errno -4028，Windows 下 spawn 非 .exe 文件类型失败）。两个原因均属 Windows 平台兼容问题，非代码逻辑缺陷，本批不改源码 |
| `goodjob-crm-integration-worker`（12 个用例） | ✅ 全部通过（绕过 npm script 方式） | 已定位环境问题 | npm script 因 `NODE_ENV=test` 前缀在 cmd.exe 下失败；用 bash 逐个 `NODE_ENV=test npx tsx <file>` 运行 12/12 全过 |
| `goodjob-crm-frontend`（self-test） | ❌ 失败 | **代码缺陷** | `frontend/src/self-test.ts:2078` 断言失败："终态失败的 Lfind 任务必须清掉任务号"——测试期望源码中出现 `artifacts.lfindTaskId = undefined;` 且 200 字符内紧跟 ``throw new Error(`没有候选入池`)`` 的模式，但模块拆分后实际源码不再匹配该正则。属自检脚本与拆分后源码漂移，需改测试或源码，本批不动；后续 `integration-api-test.ts` 未执行（&& 短路） |
| `goodjob-crm-backend`（68 个用例串行链） | ❌ 失败（第 20 个用例） | **代码缺陷** | 前 19 个用例（self-test、mysql-binlog-guard、authorization、access-control、integration-*、ai-model-runtime、agent-workflow 等）通过；`backend/src/agent-api-contracts-test.ts:37` 断言失败："POST /api/lead-finder/excel-imports 缺少严格 Agent 操作契约"。属契约测试与路由实现漂移，本批不动 |

### 环境阻断项说明

- 后端另有大量用例（mail-center、outreach-email-sequencer、file-storage、kb-training 等）通常需要 MySQL/外部环境；本次执行因链条在第 20 个用例短路，未运行到，无法判定，标记为"未执行（前置失败短路）"。
- `deploy/`（docker compose）相关服务未启动，本次未做任何容器级验证。

## 6. 其他记录（建议项，本批未修改）

1. **npm script 跨平台性（建议修复）**：integration-worker 与 goodjob-runner 的 test/build 脚本使用 `NODE_ENV=test` / `JWT_SECRET=... tsx` 环境变量前缀，在 Windows cmd.exe 下必然失败。建议改用 `cross-env` 或将 NODE_ENV 逻辑挪入 `run-with-env.mjs`。属脚本层修复，不改业务源码，可放入后续批次。
2. **前端 chunk 体积告警**：`dist/index.html` 2.0MB、`index-*.js` 4.1MB、`countries-110m-*.js` 1.4MB、`three.module-*.js` 0.7MB。建议后续做 manualChunks 代码分割（性能优化项，非阻断）。
3. **`@types/three` 0.179 与 `three` 0.185 版本对齐**（§2.3）。
4. **根包依赖归属核查**：`html-to-image`/`imapflow`/`mailparser`（§2.3）。

## 7. 本批实际修改清单

| 文件 | 变更 |
| --- | --- |
| `frontend/package.json` | dependencies +`three@^0.185.1`；devDependencies +`@types/geojson@^7946.0.16`、+`@types/topojson-specification@^1.0.5` |
| `package-lock.json` | 同步上述 3 条显式声明（+3 行） |
| `docs/goodjob-assessment/14-build-baseline-report-2026-12-13.md` | 新增本报告 |

未修改：backend/src、frontend/src、frontend/index.html、deploy/、各 workspace 源码与测试脚本。未 git commit/push（由主控统一提交）。

## 8. 缺陷修复记录（2026-12-13 下午，主控执行）

§5 分级的全部问题已处置完毕：

| 缺陷 | 处置 | 结果 |
| --- | --- | --- |
| 前端 self-test 正则漂移（§5 代码缺陷） | `frontend/src/self-test.ts:2078` 正则更新：2026-11-22 源码加入 `duplicateHint \|\|` 前缀（查重提示移回后端），断言正则同步兼容该前缀，断言意图（终态失败必须清任务号）不变 | ✅ self-test 174 项断言全部通过 |
| backend excel-imports 缺 Agent 操作契约（§5 代码缺陷） | `backend/src/agent-api-contracts.ts`：注册 `POST /api/lead-finder/excel-imports` 契约（filename ≤160 字符 + contentBase64 ≤20MB，与路由 zod 校验一致），并在 completionFor 的 createPaths 补 `["task.id"]` 完成证据路径 | ✅ agent-api-contracts-test 通过（broadWritesBlocked/riskAndAuthorizationEnforced 等全绿） |
| npm script 跨平台（§6 建议项 1） | 不引入 cross-env：复用仓库既有 `scripts/run-with-env.mjs`（backend 已全面使用），改写 `goodjob-runner/package.json` 与 `integration-worker/package.json` 的 test 脚本 | ✅ integration-worker 12 用例经 `npm run test` 全部通过 |
| local-runner spawn EFTYPE（§5 环境阻断） | 新增 `goodjob-runner/src/cli-spawn.ts`：Windows 下对 `.mjs/.cjs/.js` 脚本用当前 Node 包装 spawn（POSIX shebang 行为不变），workbuddy/codex/muse 三个适配器统一改用 | ✅ 三个适配器的端到端假 CLI 全部跑通；npm script 层修复后测试正常推进 |
| local-runner 浏览器 e2e（新发现环境阻断） | `browser-service.ts:62` Windows 检测列表补充 LOCALAPPDATA Chrome 与 Microsoft Edge（Chromium 内核、CDP 兼容）。但本机实测 Edge 的 CDP 端口 TCP 层即 ETIMEDOUT（netstat 显示监听、Node/原始 TCP 均无法连接，非沙箱复现一致，疑为 WorkBuddy 运行环境网络过滤或 Edge AppContainer 隔离） | ⚠️ 本机阻断：runner-test 在浏览器 e2e 处失败；需要可被外部进程连接的 Chrome/Chromium 的环境（服务器/WSL2）验证。适配器与参数解析等前置测试已全部通过 |

构建验收（修复后）：goodjob-runner `tsc -p` ✅、backend `tsc -p` ✅、frontend `tsc -b` + vite build ✅。
