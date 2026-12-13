# 25 · Windows 假二进制兼容测试 与 maintenance-center 休眠代码 独立核查

## 核查信息

| 项 | 值 |
| --- | --- |
| 仓库 | D:/opc/bs/GoodJob |
| HEAD | `c8eec33dcb152a83a0a767658230e32a8597b42b` |
| 核查日期 | 2026-12-13 |
| 核查方式 | 只读（grep + 文件阅读 + 临时目录复现实验），未运行构建/npm install，未改动任何源码 |
| 参考 | docs/goodjob-assessment/14（基线报告 §5 EFTYPE）、20（批次3 执行记录 §2.3 遗留声明）、22（批次4 执行记录 §测试链） |

---

## 对象一：ai-engine-cli-compat-test 的 Windows 假二进制问题

### 1.1 事实与证据

- 测试文件：`backend/src/ai-engine-cli-compat-test.ts`（199 行），测的是 **AI 引擎 CLI 兼容层**：§1-2 Codex 模型/档位设置与提示词标记；§3 选机器选 CLI 兜底；§4 提示词跨 CLI 适配；§5 故障话术；§6（:98-141）**后端直连通道的"真实子进程调用"**——在临时目录写一个带 `#!${process.execPath}` shebang 的**无扩展名假 codex 二进制**（:115-130），经 `runCliSummary` 验证 argv 形状、stdin 提示词、事件流解析与失败话术；§7（:144-197）Muse 纯逻辑。
- 唯一依赖真实 OS 行为的是 §6：`runCliSummary("总结一下", { binary: fake })`（:131）。生产路径 `backend/src/cli-ai.ts:332`（runCodexSummary）用裸 `spawn(binary, args)`，无任何跨平台包装。
- 失败机理（本机临时目录复现）：Windows 无 shebang 机制，对**无扩展名**文件 spawn 直接报 `spawn ENOENT`（文件实际存在）。`cli-ai.ts:366-367` 把 ENOENT 翻译成 `本机 Codex CLI 不存在（未找到可执行文件 …；请安装 Codex CLI，或用 GOODJOB_CODEX_BIN 指定路径）`，断言 :131 即刻失败。22 号执行记录 :126 记载的"假二进制 spawn，Windows 环境问题"与此一致。
- 环境变量绕过不可行：`GOODJOB_CODEX_BIN`（cli-ai.ts:209）只改变解析出的二进制**路径**，spawn 方式不变，无扩展名脚本在 Windows 上依然无法执行。
- 生产代码不受影响：真实场景 `resolveCodexCliBinary` 从 PATH 解析出 `codex.exe`/`codex.CMD` 等真实可执行体，spawn 正常；该测试与 cli-ai.ts 与基线 tag 逐字节一致（22 号记录，git diff 为空），非代码回归。

### 1.2 根因分类

**测试代码跨平台缺陷**（夹具假设 POSIX shebang，与 14 号报告 runner EFTYPE 同一类）；生产代码无缺陷，也非环境"无法修复"——仓库已有现成先例：`goodjob-runner/src/cli-spawn.ts:35-37`（win32 下对 `.mjs/.cjs/.js` 用 `process.execPath` 包装 spawn）与 `scripts/run-with-env.mjs`（win32 shell:true）。

### 1.3 处置建议

- **方案 A（推荐，跨平台真修，工作量：中）**：
  1. 测试夹具改写为 `codex.mjs`（`backend/src/ai-engine-cli-compat-test.ts:117`，shebang 可保留，Windows 忽略）；
  2. `backend/src/cli-ai.ts` 新增本地 `spawnCliForTest` 式小助手（或直接内联）：`process.platform === "win32" && /\.(mjs|cjs|js)$/iu.test(binary)` 时改 `spawn(process.execPath, [binary, ...args])`，替换 :332（runCodexSummary）的裸 spawn；:435（Muse）、:531（WorkBuddy）如未来有同类测试可一并用。对真实 CLI（.exe/.CMD）行为零变化。
  - 工作量为中的原因：动了生产文件 cli-ai.ts，需回归 `ai-engine-test` 及全量链中涉及 cli-ai 的用例。
- **方案 B（短期，跳过标记，工作量：小）**：不改生产代码，测试文件内把 §6 子进程块（:115-141）用 `if (process.platform === "win32") { /* skip */ }` 包裹，并在末尾输出中显式登记：`{ ok: true, checked: "ai-engine-cli-compat", skipped: [{ section: 6, reason: "win32 无法 spawn 无扩展名 shebang 假二进制（复用 goodjob-runner/src/cli-spawn.ts 思路待批次5 修复）" }] }`。**不掩盖真回归的要点**：§1-5、§7 的全部纯逻辑断言仍执行；skip 仅限 win32 + 仅限该子进程段，且 skip 理由写进输出 JSON 而非静默。
- 两个方案均与 run-with-env.mjs / cli-spawn.ts 的注释风格一致（中文注明"为什么需要"）。

---

## 对象二：maintenance-center.ts 休眠代码

### 2.1 现状盘点（grep 全仓证据）

**backend 侧：零引用，已彻底休眠。** `backend/src` 对 `maintenance-center`、`database-maintenance-core`、`CustomerMaintenanceRunner` 均无代码引用，仅剩两行批次3 注释（`backend/src/server-core.ts:131`、`:6611`）。

**frontend 侧：非纯休眠，是"半休眠"——文件仍被活跃 import 与启动绑定。**

| 位置 | 性质 |
| --- | --- |
| `frontend/src/prototype-api.ts:77,84` | **活跃 import**：类型 `MaintenanceMatrixRow/MaintenancePresetKey` + 函数 `bindMaintenanceCenterEvents/loadMaintenanceCenter/maintenanceMatrixPresets/readMaintenanceMatrixInputs` |
| `frontend/src/prototype-api.ts:3283` | `bindMaintenanceCenterEvents()` 在全局事件绑定初始化中**无条件调用**（启动即执行；因其内部全是 `?.` 可选绑定，元素在注释块内时不报错） |
| `frontend/src/prototype-api.ts:4430-4432` | `view === "maintenance-center"` 视图分发**仍是活跃代码**，仅因入口不可达而运行时不可达 |
| `frontend/src/prototype-api.ts:525-561` | 维护矩阵预置表/草稿/`renderMaintenanceMatrix` 等渲染函数活跃存活，消费 maintenance-center.ts 导出的 presets/types（对应 HTML `#maintenanceMatrixPresets` 等位于已注释的视图块内，`frontend/index.html:28666-28690`） |
| `frontend/src/modules/maintenance-center.ts:203,207,238,253,279,319` | **死 API 调用**：全部指向批次3 已删除的 `/api/agent/customer-maintenance*` 端点 |
| `frontend/src/modules/shared.ts:318`、`frontend/src/modules/auth.ts:243` | 视图标签与权限映射仍登记 `maintenance-center` |
| `agent-skills/maintenance/skill.json:11` | 技能清单 modules 数组仍含 `"maintenance-center"` |

**注意区分**：`frontend/src/modules/database-maintenance-core.ts` 是**活跃复用工具**（批次3 从 exams.ts 拆出），被 `prototype-api.ts:45`、`database-maintenance.ts:17`、`suppliers.ts:12`、`trade-documents.ts:24` 四处 import，**不得删除**；backend 侧无任何引用（纯前端工具）。

### 2.2 判定

**半休眠**：文件被活跃加载、其纯 UI 部分（矩阵预置表/类型/文案）仍被 prototype-api 活跃消费；只有"调 API 的功能函数"已死（入口注释 + 端点删除）。既非"可整体删除的纯休眠"，也非"引用断裂的死代码"。删除需拆分：

**删除同步清单**：
1. 把 `maintenance-center.ts` :26-83 的 `MaintenanceMatrixRow/MaintenancePresetKey/maintenanceMatrixPresets/readMaintenanceMatrixInputs` 迁出（建议并入 `database-maintenance-core.ts` 或新建 `maintenance-matrix.ts`）；`maintenanceMatrixDraft` 原型依赖留在 prototype-api（:526 已有）。
2. `prototype-api.ts`：改 :77/:84 import；删 :3283 `bindMaintenanceCenterEvents()`；删 :4430-4432 视图分发；:525-561 矩阵渲染随批次5 视区块删除一并清理。
3. `frontend/index.html`：删除已注释的导航（:26434-26436）与视图块（:28666 起）及关联 CSS。
4. `frontend/src/modules/shared.ts:318`、`frontend/src/modules/auth.ts:243`、`agent-skills/maintenance/skill.json:11` 移除登记。
5. `frontend/src/modules/models.ts` 的 `CustomerMaintenanceWatch` 等类型随批次5 数据清理（customer_maintenance_* 表）一并处置。

### 2.3 处置建议

**纳入批次 5**（与表清理合并），不单独开批。理由：① 其死亡根因就是后端 `customer_maintenance_*` 数据链被删，与批次5 的表清理/types/store 处置是同一因果闭环，单独拆批会造成两次触碰同一批文件；② 20 号执行记录 :69/:200 已两次把它登记为批次5 范围，主控决策链一致；③ 工作量评级 **中**（跨 6+ 文件的拆分搬迁 + index.html 大注释块清理 + skill.json 联动），适合与批次5 其他清理项共用一次回归验证；若批次5 体量超预期，可把本项拆为批次5 的独立 commit，但不拆批次。

---

## 汇总表

| 对象 | 现状 | 根因分类 | 处置建议 | 工作量 |
| --- | --- | --- | --- | --- |
| ai-engine-cli-compat-test Windows 失败 | 仅 §6 子进程段失败；ENOENT 假象（文件在但 Windows 不可执行）；与基线逐字节一致 | 测试代码跨平台缺陷（非代码回归、非环境不可修） | 短期方案 B：win32 skip + 输出 JSON 登记 skipped；批次5 升级为方案 A：夹具改 `.mjs` + cli-ai.ts 仿 cli-spawn.ts 包装 | B=小 / A=中 |
| maintenance-center.ts | backend 零引用；frontend 活跃 import + 启动绑定 + 死 API 调用 | 半休眠（部分导出仍被消费） | 纳入批次 5 与表清理同批：拆分矩阵工具、删引用、清 index.html 注释块 | 中 |

## 更新记录

| 日期 | 变更 |
| --- | --- |
| 2026-12-13 | 初版：独立核查结论（HEAD c8eec33） |
