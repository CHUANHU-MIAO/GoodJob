#!/usr/bin/env node
/**
 * repo-index-cli.mjs —— 仓库索引辅助校验 CLI（零依赖，仅 Node 标准库）
 *
 * 定位（对应 docs/repo-index/00-index-charter.md §3 增量更新机制、§5 使用路线第 5 条"CLI 工具化"）：
 *   - 本工具是"人工登记索引"的**辅助校验器**，不是权威事实来源。
 *     00 章程 §1 硬原则"索引不是代码事实的权威来源"同样适用于本 CLI：
 *     scan 的输出也只是快照，任何 Agent 做修改前仍必须回源文件核实。
 *   - 衔接方式：各任务 Agent 按章程 §3 在 01/02 号索引"更新记录"表人工登记计数后，
 *     运行 `check` 用本工具内置的声明式基线（EXPECTED，逐条注明来源行）对账；
 *     有漂移（退出码 1）即提示"更新记录未登记"或"索引计数有误"，由人复核后修订索引。
 *   - 三段路线定位：落地 03-semantic-retrieval-plan.md §3 "中期"的自动扫描 + 校验部分；
 *     不做向量检索（那是"长期"阶段的事）。
 *
 * 子命令：
 *   scan   事实扫描，输出 JSON 到 stdout（供其他 CLI/AI 消费）
 *   check  与索引登记的基线对账，输出漂移报告；退出码 0=一致，1=漂移
 *   help   帮助
 *
 * 可选参数：--json（check 输出机器可读 JSON；scan 本身恒为 JSON）
 *
 * 用法示例：
 *   node scripts/repo-index-cli.mjs scan
 *   node scripts/repo-index-cli.mjs check
 *   node scripts/repo-index-cli.mjs check --json
 */

import { readFileSync, readdirSync } from "node:fs";
import { execSync } from "node:child_process";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/* ------------------------------------------------------------------ */
/* 基础读取工具                                                        */
/* ------------------------------------------------------------------ */

/** 读取 UTF-8 文本（统一把 \r\n 归一为 \n，避免 Windows 换行影响逐行解析） */
function readText(relPath) {
  return readFileSync(join(REPO_ROOT, relPath), "utf8").replace(/\r\n/g, "\n");
}

/** 取当前 HEAD 完整 SHA（等价 git rev-parse HEAD） */
function currentHeadSha() {
  try {
    return execSync("git rev-parse HEAD", { cwd: REPO_ROOT, encoding: "utf8" }).trim();
  } catch {
    return null; // 非 git 环境下 scan 仍可用，只是没有 SHA
  }
}

/* ------------------------------------------------------------------ */
/* scan：事实扫描                                                      */
/* ------------------------------------------------------------------ */

/** 统计单个路由文件内 app.<method>( 出现次数（与 02 号索引 §1.2 计数口径一致：grep 统计） */
function countRouteEndpoints(text) {
  const methods = { get: 0, post: 0, put: 0, patch: 0, delete: 0 };
  const re = /app\.(get|post|put|patch|delete)\s*\(/g;
  let m;
  while ((m = re.exec(text)) !== null) methods[m[1]] += 1;
  const endpoints = Object.values(methods).reduce((a, b) => a + b, 0);
  return { endpoints, methods };
}

/** workspace 清单：解析根 package.json 的 workspaces 数组 */
function scanWorkspaces() {
  const pkg = JSON.parse(readText("package.json"));
  return { count: pkg.workspaces.length, names: [...pkg.workspaces] };
}

/** backend routes：文件清单 + 每文件端点计数 + 方法分布 */
function scanBackendRoutes() {
  const dir = join(REPO_ROOT, "backend/src/routes");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .sort();
  const routeFiles = files.map((file) => {
    const { endpoints, methods } = countRouteEndpoints(
      readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n")
    );
    return { file, endpoints, methods };
  });
  const endpointTotal = routeFiles.reduce((a, r) => a + r.endpoints, 0);
  return { fileCount: routeFiles.length, endpointTotal, files: routeFiles };
}

/** frontend modules：模块文件清单（01 号索引 §2.2 口径：frontend/src/modules/*.ts） */
function scanFrontendModules() {
  const dir = join(REPO_ROOT, "frontend/src/modules");
  const files = readdirSync(dir)
    .filter((f) => f.endsWith(".ts"))
    .sort();
  return { fileCount: files.length, files };
}

/** compose 服务清单：轻量逐行解析 compose.yml（只认 services: 下两层缩进的服务名与 profiles） */
function scanComposeServices() {
  const lines = readText("deploy/docker-compose/compose.yml").split("\n");
  const services = [];
  let inServices = false;
  let current = null;
  for (const line of lines) {
    if (/^services:\s*$/.test(line)) {
      inServices = true;
      continue;
    }
    if (!inServices) continue;
    // 退出 services 块：遇到顶格非空键
    if (/^\S/.test(line) && line.trim() !== "") {
      inServices = false;
      continue;
    }
    // 服务名：两个空格缩进的 key
    const svc = line.match(/^ {2}([A-Za-z0-9_-]+):\s*$/);
    if (svc) {
      current = { name: svc[1], profiles: [] }; // profiles 为空 = 常驻（无 profile）
      services.push(current);
      continue;
    }
    // profile 声明：行内数组形式 profiles: ["a","b"]
    const inlineProfiles = line.match(/profiles:\s*\[([^\]]*)\]/);
    if (inlineProfiles && current) {
      current.profiles = inlineProfiles[1]
        .split(",")
        .map((s) => s.trim().replace(/^['"]|['"]$/g, ""))
        .filter(Boolean);
      continue;
    }
    // profile 声明：块列表形式 profiles:\n      - a
    if (/^\s+profiles:\s*$/.test(line) && current) {
      current._expectBlockProfiles = true;
      continue;
    }
    if (current && current._expectBlockProfiles && /^ {6}-\s*(.+)$/.test(line)) {
      current.profiles.push(line.replace(/^ {6}-\s*/, "").trim().replace(/^['"]|['"]$/g, ""));
      continue;
    }
    if (current && current._expectBlockProfiles && line.trim() !== "" && !/^ {6,}/.test(line)) {
      current._expectBlockProfiles = false;
    }
  }
  // 剔除解析过程用的内部标记字段（下划线开头），保证输出结构稳定
  for (const s of services) {
    for (const k of Object.keys(s)) if (k.startsWith("_")) delete s[k];
  }
  return { serviceCount: services.length, services };
}

/** 数据库 schema：基线 DDL + 集成域 DDL 的 CREATE TABLE 计数（01 号索引 §5 口径） */
function scanDatabase() {
  const countCreateTables = (rel) =>
    (readText(rel).match(/CREATE TABLE/gi) || []).length;
  const schemaMysql = countCreateTables("backend/schema.mysql.sql");
  const integrationMysql = countCreateTables(
    "backend/src/integrations/integration-mysql-schema.ts"
  );
  return {
    schemaMysqlCreateTables: schemaMysql,
    integrationMysqlCreateTables: integrationMysql,
    totalCreateTables: schemaMysql + integrationMysql,
  };
}

/** server.ts 路由注册数：统计 register*Routes( 调用次数（registerSwagger 不计入；02 §1.1 口径） */
function scanServerRouteRegistrations() {
  const text = readText("backend/src/server.ts");
  const calls = text.match(/register[A-Z][A-Za-z]*Routes\s*\(/g) || [];
  const unregistered = ["duplicates.ts"]; // 2026-12-13 实测：duplicates.ts 导出 registerDuplicateRoutes 但无调用方
  return { registrationCount: calls.length };
}

/** scan 主流程：输出结构稳定、字段命名与 01/02 号索引术语对齐 */
function runScan() {
  return {
    tool: "repo-index-cli",
    generatedAt: new Date().toISOString(),
    headSha: currentHeadSha(), // 本工具捕捉 SHA（登记到 docs/repo-index/04-index-cli.md）
    workspaces: scanWorkspaces(), // 工作区清单（根 package.json）
    backendRoutes: scanBackendRoutes(), // 路由文件数 / 端点数（术语对齐 02 §1.2）
    serverRouteRegistrations: scanServerRouteRegistrations(), // server.ts 注册数（术语对齐 02 §1.1，2026-12-13 校正）
    frontendModules: scanFrontendModules(), // 模块数（术语对齐 01 §2.2 / 02 §6）
    composeServices: scanComposeServices(), // compose 服务与 profile 状态（01 §4.3）
    database: scanDatabase(), // 迁移/建表计数（01 §5）
  };
}

/* ------------------------------------------------------------------ */
/* check：声明式对账（EXPECTED 基线 ← 01/02 号索引登记的核验事实）       */
/* 设计决策：不做索引全文自然语言解析，只在 CLI 内维护结构化基线；       */
/* 每条基线注明来源（文件 + 章节/更新记录行），索引更新时由人同步改这里。 */
/* ------------------------------------------------------------------ */

// 路由文件级端点计数基线 —— 来源：docs/repo-index/02-code-relations.md §1.2 路由文件清单
// （批次 4 更新记录行：routes 目录 27→26。2026-12-13 注册数校正：server.ts 实测注册 25 个
//   register*Routes + registerSwagger，duplicates.ts 无调用方未注册，原"注册 30→29"登记有误；
//   已删除文件登记在 ROUTES_EXPECTED_ABSENT）
const ROUTES_EXPECTED = {
  "agent.ts": 49, // 02 §1.2 #24（批次3 后 66→54；2026-12-13 CLI 首跑校出原登记 54 与代码不符，实测 49，索引已修正）
  "ai-engine.ts": 8, // #11
  "auth.ts": 11, // #5
  "customers.ts": 25, // #10
  "deals.ts": 16, // #7
  "duplicates.ts": 1, // #30
  "exchange.ts": 8, // #18
  "files.ts": 34, // #26
  "iam.ts": 45, // #9（2026-12-13 CLI 校正：原登记 "59→~39" 为近似值，实测 45，索引已修正为精确值）
  "kb.ts": 15, // #17
  "knowledge-governance.ts": 13, // #19a（2026-12-13 CLI 校正：原登记 11，实测 13，索引已修正）
  "lead-finder.ts": 14, // #27
  "leads.ts": 18, // #12
  "mail.ts": 38, // #4
  "notify.ts": 3, // #14
  "orders.ts": 14, // #25
  "organizations.ts": 8, // #23
  "outreach.ts": 26, // #6
  "packaging-plans.ts": 4, // #21
  "prospect-list.ts": 29, // #2（2026-12-13 CLI 校正：原登记 30，实测 29，索引已修正）
  "prospecting.ts": 45, // #28
  "reports.ts": 6, // #29
  "system.ts": 27, // #3
  "tools.ts": 28, // #22（2026-12-13 CLI 校正：原登记 29，实测 28，索引已修正）
  "trade-documents.ts": 39, // #20
  "workspace.ts": 61, // #8
};

// 应当不存在的路由文件（治理批次已删除）—— 来源：02 §1.2 划线条目 + 01 §2.1
const ROUTES_EXPECTED_ABSENT = [
  "communication.ts", // 批次4 删除（28 端点）
  "commission.ts", // 批次3 删除（18 端点）
  "knowledge-exams.ts", // 批次3 删除（拆出 11 个知识治理端点后 29 个考试端点随处置删除）
  "lead-ads.ts", // 批次2 删除（4 端点）
  "social.ts", // 批次2 删除（16 端点）
];

// 其他维度基线（均注明来源）
const EXPECTED = {
  // 工作区清单 —— 来源：docs/repo-index/01-repo-structure.md §1 工作区表（5 个）
  workspaces: ["backend", "frontend", "integration-worker", "integration-sdk", "goodjob-runner"],
  // 路由文件数 —— 来源：01 §2.1（"26 个路由文件"）+ 01 更新记录批次4行（27→26）
  routesFileCount: 26,
  // server.ts register*Routes 注册数 —— 来源：01 §2.1 / 02 §1.1（2026-12-13 实测校正：25 个，
  // duplicates.ts 未注册；原登记 29 有误，26 号 C-11）
  serverRouteRegistrations: 25,
  // 前端模块数 —— 来源：02 更新记录批次4行（"前端 modules 50→49"）
  frontendModulesFileCount: 49,
  // compose 服务（name → profiles，[] 表示常驻）—— 来源：01 §4.3 compose 服务清单
  composeServices: [
    { name: "mysql", profiles: [] },
    { name: "postgres", profiles: ["legacy-migration"] },
    { name: "backend-migrate", profiles: ["tools"] },
    { name: "backend", profiles: [] },
    { name: "gateway", profiles: [] },
  ],
  composeServicesAbsent: ["communication", "communication-migrate"], // 批次4 物理删除
  // 数据库建表计数 —— 来源：01 §5（132 张基线 DDL；集成域 21 张）
  schemaMysqlCreateTables: 132,
  integrationMysqlCreateTables: 21,
};

/** 对账 + 生成漂移报告 */
function runCheck(asJson) {
  const scan = runScan();
  const findings = [];

  const add = (dimension, status, expected, actual, detail) =>
    findings.push({ dimension, status, expected, actual, detail });

  // 1. 工作区清单
  {
    const exp = EXPECTED.workspaces;
    const act = scan.workspaces.names;
    const missing = exp.filter((n) => !act.includes(n));
    const extra = act.filter((n) => !exp.includes(n));
    add("workspaces", missing.length || extra.length ? "drift" : "ok", exp.length, act.length,
      missing.length || extra.length ? { missing, extra } : undefined);
  }

  // 2. 路由文件数
  {
    const ok = scan.backendRoutes.fileCount === EXPECTED.routesFileCount;
    add("backendRoutes.fileCount", ok ? "ok" : "drift", EXPECTED.routesFileCount,
      scan.backendRoutes.fileCount, ok ? undefined : { note: "01 §2.1 / 01 更新记录批次4行" });
  }

  // 2b. server.ts register*Routes 注册数
  {
    const ok = scan.serverRouteRegistrations.registrationCount === EXPECTED.serverRouteRegistrations;
    add("backendRoutes.serverRegistrations", ok ? "ok" : "drift", EXPECTED.serverRouteRegistrations,
      scan.serverRouteRegistrations.registrationCount, ok ? undefined : { note: "01 §2.1 / 02 §1.1（2026-12-13 校正）" });
  }

  // 3. 已删除路由文件确实不存在
  {
    const stillThere = ROUTES_EXPECTED_ABSENT.filter((f) =>
      scan.backendRoutes.files.some((r) => r.file === f)
    );
    add("backendRoutes.removedFilesAbsent",
      stillThere.length ? "drift" : "ok",
      `不存在: ${ROUTES_EXPECTED_ABSENT.join(", ")}`,
      stillThere.length ? `仍存在: ${stillThere.join(", ")}` : "均已不存在",
      stillThere.length ? undefined : undefined);
  }

  // 4. 每个路由文件的端点计数（02 §1.2 逐文件登记值）
  {
    const perFileDrift = [];
    for (const [file, expected] of Object.entries(ROUTES_EXPECTED)) {
      const actualEntry = scan.backendRoutes.files.find((r) => r.file === file);
      const actual = actualEntry ? actualEntry.endpoints : null;
      if (actual !== expected) {
        perFileDrift.push({ file, expected, actual, delta: actual === null ? "文件缺失" : actual - expected });
      }
    }
    // 实际存在但基线未登记的文件（索引清单遗漏）
    const unregistered = scan.backendRoutes.files
      .map((r) => r.file)
      .filter((f) => !(f in ROUTES_EXPECTED) && !ROUTES_EXPECTED_ABSENT.includes(f));
    const ok = perFileDrift.length === 0 && unregistered.length === 0;
    add("backendRoutes.perFileEndpoints", ok ? "ok" : "drift",
      `逐文件合计 ${Object.values(ROUTES_EXPECTED).reduce((a, b) => a + b, 0)} 端点`,
      `实际合计 ${scan.backendRoutes.endpointTotal} 端点`,
      ok ? undefined : { drift: perFileDrift, unregisteredInIndex: unregistered,
        note: "来源 02 §1.2 逐文件登记值；iam.ts 在索引中为近似值(~39)" });
  }

  // 5. 前端模块数
  {
    const ok = scan.frontendModules.fileCount === EXPECTED.frontendModulesFileCount;
    add("frontendModules.fileCount", ok ? "ok" : "drift", EXPECTED.frontendModulesFileCount,
      scan.frontendModules.fileCount, ok ? undefined : { note: "02 更新记录批次4行（50→49）" });
  }

  // 6. compose 服务与 profile
  {
    const expMap = new Map(EXPECTED.composeServices.map((s) => [s.name, s.profiles]));
    const actMap = new Map(scan.composeServices.services.map((s) => [s.name, s.profiles]));
    const missing = EXPECTED.composeServices.filter((s) => !actMap.has(s.name)).map((s) => s.name);
    const extra = [...actMap.keys()].filter((n) => !expMap.has(n));
    const stillThere = EXPECTED.composeServicesAbsent.filter((n) => actMap.has(n));
    const profileMismatch = EXPECTED.composeServices
      .filter((s) => actMap.has(s.name) &&
        JSON.stringify([...actMap.get(s.name)].sort()) !== JSON.stringify([...s.profiles].sort()))
      .map((s) => ({ name: s.name, expected: s.profiles, actual: actMap.get(s.name) }));
    const ok = !missing.length && !extra.length && !stillThere.length && !profileMismatch.length;
    add("composeServices", ok ? "ok" : "drift", EXPECTED.composeServices.length, scan.composeServices.serviceCount,
      ok ? undefined : { missing, extra, shouldHaveBeenRemoved: stillThere, profileMismatch, note: "01 §4.3" });
  }

  // 7. 数据库建表计数
  {
    const pairs = [
      ["database.schemaMysqlCreateTables", EXPECTED.schemaMysqlCreateTables, scan.database.schemaMysqlCreateTables],
      ["database.integrationMysqlCreateTables", EXPECTED.integrationMysqlCreateTables, scan.database.integrationMysqlCreateTables],
    ];
    const bad = pairs.filter(([, e, a]) => e !== a);
    add("database.createTables", bad.length ? "drift" : "ok",
      pairs.map(([k, e]) => `${k}=${e}`).join("; "),
      pairs.map(([k, , a]) => `${k}=${a}`).join("; "),
      bad.length ? { note: "01 §5" } : undefined);
  }

  const driftCount = findings.filter((f) => f.status === "drift").length;
  const report = {
    tool: "repo-index-cli",
    checkedAt: new Date().toISOString(),
    headSha: scan.headSha,
    verdict: driftCount === 0 ? "consistent" : "drift",
    exitCode: driftCount === 0 ? 0 : 1,
    summary: driftCount === 0
      ? "索引登记的核验事实与当前代码一致"
      : `发现 ${driftCount} 项漂移：索引更新记录未登记最新变化，或索引计数有误；请按 00 章程 §3 人工复核并修订索引（索引非权威，以代码为准）`,
    findings,
  };

  if (asJson) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`# 仓库索引一致性校验（repo-index-cli check）`);
    console.log(`HEAD SHA: ${report.headSha ?? "(不可用)"}`);
    console.log(`结论: ${report.verdict === "consistent" ? "✅ 一致" : `❌ 漂移（${driftCount} 项）`}`);
    console.log("");
    for (const f of findings) {
      const mark = f.status === "ok" ? "  OK " : "  ⚠️ ";
      console.log(`${mark}[${f.dimension}] 索引基线=${f.expected} | 实际=${f.actual}`);
      if (f.detail) console.log(`      ${JSON.stringify(f.detail, null, 2).replace(/\n/g, "\n      ")}`);
    }
    console.log("");
    console.log(`退出码: ${report.exitCode}（0=一致，1=漂移，可被 CI 使用）`);
  }
  return report.exitCode;
}

/* ------------------------------------------------------------------ */
/* help 与入口                                                         */
/* ------------------------------------------------------------------ */

function printHelp() {
  console.log(`repo-index-cli —— 仓库索引辅助校验 CLI（零依赖）

用法:
  node scripts/repo-index-cli.mjs scan          事实扫描，输出 JSON 到 stdout
  node scripts/repo-index-cli.mjs check         与 01/02 号索引登记基线对账，输出漂移报告
  node scripts/repo-index-cli.mjs check --json  同上，但输出机器可读 JSON
  node scripts/repo-index-cli.mjs help          本帮助

退出码: check 0=一致 1=漂移（可被 CI 使用）

定位: 辅助校验器，非权威事实来源（docs/repo-index/00-index-charter.md §1/§3）。
      索引"更新记录"人工登记后，用 check 对账；漂移提示人工复核修订索引。`);
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args[0] ?? "help";
  const asJson = args.includes("--json");
  switch (cmd) {
    case "scan":
      console.log(JSON.stringify(runScan(), null, 2));
      break;
    case "check":
      process.exitCode = runCheck(asJson);
      break;
    case "help":
    default:
      printHelp();
      if (cmd !== "help") {
        console.error(`\n未知子命令: ${cmd}`);
        process.exitCode = 1;
      }
  }
}

main();
