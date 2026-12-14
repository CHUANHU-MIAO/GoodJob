import assert from "node:assert/strict";
import {
  OPC_AGENT_REGISTRY_MYSQL_FIELD_DESIGN_DRAFT,
  createMemoryOpcAgentRegistryStore,
  createMysqlOpcAgentRegistryStore,
  createOpcAgentPosition,
  deleteOpcAgentPosition,
  getOpcAgentPosition,
  listOpcAgentPositionConfigVersions,
  listOpcAgentPositions,
  planOpcAgentDispatch,
  resolveOpcAgentPositionCapabilities,
  setOpcAgentPositionStatus,
  updateOpcAgentPosition,
  validateOpcCapabilityPermissionCodes,
  validateOpcCapabilitySkillRefs
} from "./agent-registry.js";
import { systemAgentKnowledge } from "../agent-knowledge.js";
import { getAgentSkill } from "../agent-skills.js";
import type { SessionUser } from "../types.js";

function actorFixture(id: string, permissions: Record<string, string[]>): SessionUser {
  return {
    id,
    name: id,
    email: `${id}@example.com`,
    role: "sales",
    iamPermissions: permissions,
    teamId: "team-opc-test",
    avatar: "",
    authVersion: 1
  } as unknown as SessionUser;
}

const manager = actorFixture("manager-1", { "agent.manage": ["tenant"], "agent.use": ["self"], "lead.read": ["self"], "lead.assign": ["org_subtree"] });
const operator = actorFixture("operator-1", { "agent.use": ["self"], "lead.read": ["self"] });
const nobody = actorFixture("nobody-1", {});

const systemKnowledgeId = systemAgentKnowledge().documents[0]?.id || "";
const systemKnowledgeModule = systemAgentKnowledge().documents[0]?.module || "";
assert.ok(systemKnowledgeId, "系统知识目录至少应有一个文档（含 fallback）");
const activeSkillId = getAgentSkill("system-overview")?.id || "";
assert.equal(activeSkillId, "system-overview");

// 1. 复用点校验：IAM 权限码 / 技能引用
validateOpcCapabilityPermissionCodes(["agent.use", "agent.manage"]);
assert.throws(() => validateOpcCapabilityPermissionCodes(["not.a.real.permission"]), /未知 IAM 权限码/);
validateOpcCapabilitySkillRefs(["system-overview"]);
assert.throws(() => validateOpcCapabilitySkillRefs(["no-such-skill"]), /不可用技能引用/);

// 2. 权限闸：无 agent.manage 不能创建
const registry = createMemoryOpcAgentRegistryStore();
assert.equal(registry.mode, "memory");
await assert.rejects(
  () => createOpcAgentPosition(registry, nobody, {
    code: "inquiry-handler",
    name: "询盘处理 Agent",
    capabilities: { permissionCodes: ["agent.use"], knowledgeRefs: [systemKnowledgeId] }
  }),
  /agent\.manage/
);

// 3. 创建岗位：能力声明（模型/工具/技能/知识/IAM 权限码）+ 配置
const position = await createOpcAgentPosition(registry, manager, {
  code: "inquiry-handler",
  name: "询盘处理 Agent",
  description: "分类询盘、抽取需求、生成回复草稿",
  capabilities: {
    modelRefs: [{ ref: "AGENT_MODEL_ROUTE_PLANNING", purpose: "planning" }, { ref: "gpt-execution", purpose: "execution" }],
    toolRefs: ["api.read", "api.write"],
    skillRefs: ["system-overview"],
    knowledgeRefs: [systemKnowledgeId, systemKnowledgeModule],
    permissionCodes: ["lead.read", "lead.update", "agent.use"]
  },
  config: {
    goalTemplate: "按询盘处理规范执行：",
    maxConcurrentMissions: 2,
    requireApprovalForExternalWrite: true,
    escalationUserId: "human-1",
    notes: "首期串行"
  }
});
assert.equal(position.status, "draft");
assert.equal(position.currentVersion, 1);
assert.equal((await registry.findOpcAgentPositionByCode("inquiry-handler", manager.teamId))?.id, position.id);

// 4. 编码唯一性
await assert.rejects(
  () => createOpcAgentPosition(registry, manager, { code: "inquiry-handler", name: "重复岗位" }),
  /已存在/
);

// 5. 查看与列表（agent.use 可查看，跨团队不可见）
assert.equal((await listOpcAgentPositions(registry, operator)).length, 1);
const otherTeamViewer = actorFixture("other-1", { "agent.use": ["self"] });
(otherTeamViewer as unknown as { teamId: string }).teamId = "team-other";
assert.equal((await listOpcAgentPositions(registry, otherTeamViewer)).length, 0);
await assert.rejects(() => getOpcAgentPosition(registry, otherTeamViewer, position.id), /不存在或无权访问/);

// 6. 未激活岗位不能解析能力 / 派单
await assert.rejects(() => resolveOpcAgentPositionCapabilities(registry, operator, position.id), /draft/);
await assert.rejects(() => planOpcAgentDispatch(registry, operator, position.id, { goal: "处理新询盘" }), /draft/);

// 7. 更新能力/配置 → 新版本发布，旧版本 retired
const updated = await updateOpcAgentPosition(registry, manager, position.id, {
  config: { maxConcurrentMissions: 1 },
  capabilities: { skillRefs: ["system-overview"], permissionCodes: ["lead.read", "agent.use"] }
});
assert.equal(updated.currentVersion, 2);
assert.deepEqual(updated.capabilities.permissionCodes, ["lead.read", "agent.use"]);
const versions = await listOpcAgentPositionConfigVersions(registry, manager, position.id);
assert.equal(versions.length, 2);
assert.equal(versions[0]?.status, "current");
assert.equal(versions[0]?.version, 2);
assert.equal(versions[1]?.status, "retired");

// 8. 激活前能力引用失效校验：技能引用不可解析则不能激活
await assert.rejects(
  () => updateOpcAgentPosition(registry, manager, position.id, { capabilities: { skillRefs: ["no-such-skill"] } }),
  /不可用技能引用/
);
const activated = await setOpcAgentPositionStatus(registry, manager, position.id, "active");
assert.equal(activated.status, "active");

// 9. 能力解析：技能/知识/IAM 权限求交
const envelope = await resolveOpcAgentPositionCapabilities(registry, operator, position.id);
assert.equal(envelope.skills.some((skill) => skill.id === "system-overview"), true);
assert.ok(envelope.knowledge.length >= 1);
assert.deepEqual(envelope.permissionCodes, ["lead.read", "agent.use"]);
assert.deepEqual(envelope.missingPermissionCodes, []);

// 10. IAM 强制点：岗位声明的权限码操作者未持有 → 派单解析失败（权限不得绕过）
const restricted = await createOpcAgentPosition(registry, manager, {
  code: "lead-mover",
  name: "线索分派 Agent",
  capabilities: { permissionCodes: ["lead.assign", "agent.use"], skillRefs: ["system-overview"] }
});
await setOpcAgentPositionStatus(registry, manager, restricted.id, "active");
await assert.rejects(
  () => resolveOpcAgentPositionCapabilities(registry, operator, restricted.id),
  (error: unknown) => /lead\.assign/.test(error instanceof Error ? error.message : String(error))
);
const managerEnvelope = await resolveOpcAgentPositionCapabilities(registry, manager, restricted.id);
assert.deepEqual(managerEnvelope.missingPermissionCodes, []);

// 11. Supervisor 派单计划预留：目标串组装 + 审批/熔断参数，不创建 Mission
const plan = await planOpcAgentDispatch(registry, operator, position.id, { goal: "处理德国买家询盘，抽取需求清单" });
assert.equal(plan.code, "inquiry-handler");
assert.equal(plan.currentVersion, 2);
assert.ok(plan.goal.startsWith("按询盘处理规范执行："));
assert.equal(plan.requiresApprovalForExternalWrite, true);
assert.equal(plan.maxConcurrentMissions, 1);
assert.equal(plan.escalationUserId, "human-1");

// 12. 状态机：active ⇄ paused；archived 终态；草稿可删
await setOpcAgentPositionStatus(registry, manager, position.id, "paused");
assert.equal((await getOpcAgentPosition(registry, manager, position.id)).status, "paused");
await setOpcAgentPositionStatus(registry, manager, position.id, "active");
await setOpcAgentPositionStatus(registry, manager, position.id, "archived");
assert.equal((await getOpcAgentPosition(registry, manager, position.id)).status, "archived");
await assert.rejects(() => setOpcAgentPositionStatus(registry, manager, position.id, "active"), /终态/);
await assert.rejects(() => deleteOpcAgentPosition(registry, manager, position.id), /归档/);
const draft = await createOpcAgentPosition(registry, manager, { code: "daily-report", name: "比赛日报 Agent" });
assert.equal((await deleteOpcAgentPosition(registry, manager, draft.id)).id, draft.id);
assert.equal(await registry.findOpcAgentPositionById(draft.id), undefined);

// 13. MySQL 实现（36 号已建表）：接口异步可用（假连接池只记录 SQL、返回空结果集）
const executedSql: string[] = [];
const fakePool = {
  query: async (sql: string) => {
    executedSql.push(sql.replace(/\s+/g, " ").trim());
    return [[], []];
  }
} as unknown as import("mysql2/promise").Pool;
const mysqlRegistry = createMysqlOpcAgentRegistryStore(fakePool);
assert.equal(mysqlRegistry.mode, "mysql");
assert.deepEqual(await mysqlRegistry.listOpcAgentPositions(), []);
assert.equal(await mysqlRegistry.findOpcAgentPositionById("x"), undefined);
assert.equal(await mysqlRegistry.findOpcAgentPositionByCode("c", "t"), undefined);
await mysqlRegistry.saveOpcAgentPosition({ ...position });
await mysqlRegistry.deleteOpcAgentPosition(position.id);
assert.deepEqual(await mysqlRegistry.listOpcAgentPositionConfigVersions("x"), []);
await mysqlRegistry.saveOpcAgentPositionConfigVersion(versions[0]!);
assert.ok(executedSql.some((sql) => sql.includes("opc_agent_registry")));
assert.ok(executedSql.some((sql) => sql.includes("opc_agent_config_version")));

// 14. 表字段设计草案（36 号已按草案建表，本常量保留作字段设计留痕）
assert.equal(OPC_AGENT_REGISTRY_MYSQL_FIELD_DESIGN_DRAFT.tables.length, 2);
assert.equal(OPC_AGENT_REGISTRY_MYSQL_FIELD_DESIGN_DRAFT.tables[0]?.table, "opc_agent_registry");
assert.equal(OPC_AGENT_REGISTRY_MYSQL_FIELD_DESIGN_DRAFT.tables[1]?.table, "opc_agent_config_version");

console.log(JSON.stringify({
  ok: true,
  positions: (await listOpcAgentPositions(registry, manager)).map((item) => ({ code: item.code, status: item.status, currentVersion: item.currentVersion })),
  versions: versions.length,
  knowledgeResolved: envelope.knowledge.length,
  skillsResolved: envelope.skills.map((skill) => skill.id),
  mysqlImplemented: true,
  fieldDesignDraftTables: OPC_AGENT_REGISTRY_MYSQL_FIELD_DESIGN_DRAFT.tables.map((table) => table.table)
}, null, 2));
