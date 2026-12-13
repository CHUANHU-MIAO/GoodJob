// 批次3：本文件由 routes/knowledge-exams.ts 拆分而来——11 个 /api/knowledge/* 知识治理端点与配套工具函数逐字搬迁，
// 在线考试端点已随批次 3 处置删除（原文件整体移除），知识治理能力保持不变。历史记录见 docs/goodjob-assessment/20-batch3-execution-record.md。
import type { Express } from "express";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { canSeeOwner, isPlatformIdentity, requireAuth } from "../auth.js";
import { emptyEventCounts, getResourceHubRepository, knowledgeAssetTeamId } from "../resource-hub.js";
import { getKnowledgeGovernanceRepository, normalizeVocabularyValue } from "../knowledge-governance.js";
import { type Order, type OrderFile, type SessionUser } from "../types.js";
import { getStore } from "../store.js";
import {
  asyncRoute,
  canManageTraining,
  canSeeKnowledgeAsset,
  knowledgeQualityFlags,
  normalizeKnowledgeSource,
  orderVisible,
  recordResourceHubEvents
} from "../server-core.js";

function canEditKnowledgeAsset(user: SessionUser, asset: ReturnType<typeof getStore>["knowledgeAssets"][number]) {
  const teamId = knowledgeAssetTeamId(getStore(), asset);
  if (teamId !== user.teamId || isPlatformIdentity(user)) return false;
  if (asset.ownerId === user.id) return true;
  return canManageTraining(user) && canSeeOwner(user, asset.ownerId, teamId);
}

const knowledgeFileTypes = ["pdf", "word", "excel", "image", "video", "archive", "link", "other"] as const;

const knowledgeAssetInputSchema = z.object({
  title: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(100).default("产品知识"),
  version: z.string().trim().min(1).max(40).default("v1"),
  sourceUrl: z.string().trim().min(1).max(2048),
  shareCode: z.string().trim().max(64).optional().default(""),
  fileType: z.enum(knowledgeFileTypes).default("other"),
  description: z.string().trim().max(2000).optional().default(""),
  tags: z.array(z.string().trim().min(1).max(60)).max(30).optional().default([]),
  /** 人工校订标记：仅 training.manage 可置 1（两池分层依据，默认 0）。 */
  verified: z.boolean().optional()
});

/** 词表近似建议：供「类目不在词表」时给用户「是不是想选这个」。 */
function knowledgeVocabularySuggestions(
  entries: Array<{ value: string; normalized: string; enabled: boolean }>,
  value: string,
  limit = 5
) {
  const target = normalizeVocabularyValue(value);
  const targetChars = new Set([...target]);
  return entries
    .filter((entry) => entry.enabled)
    .map((entry) => {
      const entryChars = new Set([...entry.normalized]);
      let score = entry.normalized.includes(target) || target.includes(entry.normalized) ? 2 : 0;
      const overlap = [...targetChars].filter((ch) => entryChars.has(ch)).length;
      score += overlap / Math.max(1, Math.max(entryChars.size, targetChars.size));
      return { value: entry.value, score };
    })
    .sort((left, right) => right.score - left.score)
    .slice(0, limit)
    .map((item) => item.value);
}

/**
 * 查重：同团队内按归一化 URL（主键）或标题（次键）找已有资料。
 *
 * 不建表 —— knowledgeAssets 在内存 store 里，现算成本为零，还避免第二处真相。
 * 与训练库指纹（training-library-service.ts）同思想，只是不落库。
 */
function findKnowledgeDuplicate(
  store: ReturnType<typeof getStore>,
  teamId: string,
  input: { sourceUrl?: string; title?: string },
  excludeId?: string
) {
  const normalizedUrl = String(input.sourceUrl || "").trim().toLowerCase();
  const normalizedTitle = normalizeVocabularyValue(input.title || "");
  const scoped = store.knowledgeAssets.filter(
    (item) => item.id !== excludeId && item.status !== "archived" && knowledgeAssetTeamId(store, item) === teamId
  );
  const sameUrl = normalizedUrl
    ? scoped.find((item) => String(item.sourceUrl || "").trim().toLowerCase() === normalizedUrl)
    : undefined;
  const sameTitle = normalizedTitle.length >= 4
    ? scoped.find((item) => normalizeVocabularyValue(item.title) === normalizedTitle)
    : undefined;
  return { sameUrl, sameTitle };
}

/**
 * 类目校验：必须命中词表。返回 { ok, entry?, created?, suggestions }。
 *
 * `allowCreate` = 调用方有 training.manage。把关人自己录入时允许隐式扩词表
 * （否则新团队第一条资料被空词表拦死），但会把「新建了词条」返回给调用方提示；
 * 普通业务员只能从已有词表里选 —— 这才是「受控」的意义。
 */
async function validateKnowledgeCategory(teamId: string, category: string, allowCreate: boolean) {
  const repository = getKnowledgeGovernanceRepository();
  const entries = await repository.list(teamId, "category");
  const normalized = normalizeVocabularyValue(category);
  const hit = entries.find((entry) => entry.normalized === normalized && entry.enabled);
  if (hit) return { ok: true as const, entry: hit, created: false, suggestions: [] as string[] };
  const enabled = entries.filter((entry) => entry.enabled);
  if (allowCreate && !enabled.length) {
    // 词表整体为空：新团队的第一条资料，直接建条放行
    const entry = await repository.ensure(teamId, "category", category);
    return { ok: true as const, entry, created: true, suggestions: [] as string[] };
  }
  return {
    ok: false as const,
    entry: null,
    created: false,
    suggestions: enabled.length ? knowledgeVocabularySuggestions(entries, category) : []
  };
}

const knowledgeVocabularyInputSchema = z.object({
  type: z.enum(["category", "tag"]),
  value: z.string().trim().min(1).max(100)
});

export function registerKnowledgeGovernanceRoutes(app: Express) {
  app.get("/api/knowledge/assets", requireAuth, (req, res) => {
    const store = getStore();
    // 文件中心要能回答「这份资料被哪些订单引用」。反向索引在服务端算好，
    // 前端不必为了详情页的一行字再拉一次全部订单；同时按订单可见性过滤，
    // 避免别人从文件反查出自己无权看的单号。
    const visibleOrders = new Map(
      store.orders.filter((order) => orderVisible(req.user!, order)).map((order) => [order.id, order])
    );
    const assets = store.knowledgeAssets
      .filter((asset) => canSeeKnowledgeAsset(req.user!, asset))
      .map((asset) => {
        const linkedOrders = store.orderFiles
          .filter((file) => file.assetId === asset.id)
          .map((file) => {
            const order = visibleOrders.get(file.orderId);
            return order ? { id: order.id, orderNo: order.orderNo, companyOrderNo: order.companyOrderNo || "", status: order.status, kind: file.kind } : null;
          })
          .filter((order): order is { id: string; orderNo: string; companyOrderNo: string; status: Order["status"]; kind: OrderFile["kind"] } => Boolean(order));
        return { ...asset, linkedOrders, linkedOrderCount: linkedOrders.length };
      });
    res.json({ assets });
  });

  app.post("/api/knowledge/assets", requireAuth, asyncRoute(async (req, res) => {
    const store = getStore();
    const body = knowledgeAssetInputSchema.parse(req.body);
    let source;
    try {
      source = normalizeKnowledgeSource(body.sourceUrl);
    } catch (error) {
      res.status(400).json({ message: error instanceof Error ? error.message : "资料链接无效" });
      return;
    }
    if (body.shareCode && source.sourceType !== "baidu_share") {
      res.status(400).json({ message: "提取码仅适用于百度网盘分享链接" });
      return;
    }

    const warnings: string[] = [];

    /* --- 入库闸 ①：类目必须在受控词表内（不在则给近似建议） --- */
    const categoryCheck = await validateKnowledgeCategory(req.user!.teamId, body.category, canManageTraining(req.user));
    if (!categoryCheck.ok) {
      res.status(400).json({
        message: `类目「${body.category}」不在词表内，请从词表选择或先由资料维护人添加`,
        code: "CATEGORY_NOT_IN_VOCABULARY",
        suggestions: categoryCheck.suggestions
      });
      return;
    }
    if (categoryCheck.created) warnings.push(`新类目「${categoryCheck.entry?.value}」已加入词表`);

    /* --- 入库闸 ②：查重（同团队同链接硬拦，同标题软警示） --- */
    const duplicate = findKnowledgeDuplicate(store, req.user!.teamId, {
      sourceUrl: source.sourceUrl,
      title: body.title
    });
    if (duplicate.sameUrl) {
      res.status(409).json({
        message: `同一链接的资料已存在：「${duplicate.sameUrl.title}」`,
        code: "DUPLICATE_SOURCE_URL",
        duplicateOf: duplicate.sameUrl.id
      });
      return;
    }
    if (duplicate.sameTitle) warnings.push(`已有同名资料「${duplicate.sameTitle.title}」，请确认不是重复入库`);

    /* --- 入库闸 ③：标签不在词表的自动建条（自由标签但可治理） --- */
    const tagRepository = getKnowledgeGovernanceRepository();
    const tagEntries = await tagRepository.list(req.user!.teamId, "tag");
    const knownTags = new Set(tagEntries.filter((entry) => entry.enabled).map((entry) => entry.normalized));
    const newTags: string[] = [];
    const tags = [...new Set(body.tags)];
    for (const tag of tags) {
      if (knownTags.has(normalizeVocabularyValue(tag))) continue;
      await tagRepository.ensure(req.user!.teamId, "tag", tag);
      newTags.push(tag);
    }
    if (newTags.length) warnings.push(`新标签已加入词表：${newTags.join("、")}`);

    const now = new Date().toISOString();
    const verified = body.verified === true && canManageTraining(req.user);
    const asset = {
      id: `k_${randomUUID()}`,
      status: canManageTraining(req.user) ? "draft" as const : "review" as const,
      ownerId: req.user!.id,
      teamId: req.user!.teamId,
      title: body.title,
      category: categoryCheck.entry ? categoryCheck.entry.value : body.category,
      version: body.version,
      ...source,
      shareCode: source.sourceType === "baidu_share" ? body.shareCode : "",
      fileType: body.fileType,
      description: body.description,
      tags,
      verified,
      accessCount: 0,
      createdAt: now,
      updatedAt: now
    };
    store.knowledgeAssets.unshift(asset);
    await store.persist();
    await tagRepository.bumpUsage(req.user!.teamId, "category", [asset.category]);
    if (tags.length) await tagRepository.bumpUsage(req.user!.teamId, "tag", tags);
    res.json({ asset, qualityFlags: knowledgeQualityFlags(asset), warnings });
  }));

  app.patch("/api/knowledge/assets/:id", requireAuth, asyncRoute(async (req, res) => {
    const store = getStore();
    const asset = store.knowledgeAssets.find((item) => item.id === req.params.id);
    if (!asset || !canEditKnowledgeAsset(req.user!, asset)) {
      res.status(404).json({ message: "资料不存在或无权编辑" });
      return;
    }
    const body = knowledgeAssetInputSchema.partial().parse(req.body);
    let source: { sourceUrl: string; sourceType: "external_url" | "baidu_share" | "legacy" } = {
      sourceUrl: asset.sourceUrl || "",
      sourceType: asset.sourceType || "legacy"
    };
    if (body.sourceUrl !== undefined) {
      try {
        source = normalizeKnowledgeSource(body.sourceUrl);
      } catch (error) {
        res.status(400).json({ message: error instanceof Error ? error.message : "资料链接无效" });
        return;
      }
    }
    const shareCode = body.shareCode === undefined ? asset.shareCode || "" : body.shareCode;
    if (shareCode && source.sourceType !== "baidu_share") {
      res.status(400).json({ message: "提取码仅适用于百度网盘分享链接" });
      return;
    }

    const warnings: string[] = [];

    /* 编辑路径同样过入库闸：类目必须命中词表（改了类目才校验，没改不打扰）。 */
    let nextCategory = asset.category;
    if (body.category !== undefined) {
      const categoryCheck = await validateKnowledgeCategory(req.user!.teamId, body.category, canManageTraining(req.user));
      if (!categoryCheck.ok) {
        res.status(400).json({
          message: `类目「${body.category}」不在词表内，请从词表选择或先由资料维护人添加`,
          code: "CATEGORY_NOT_IN_VOCABULARY",
          suggestions: categoryCheck.suggestions
        });
        return;
      }
      nextCategory = categoryCheck.entry ? categoryCheck.entry.value : body.category;
    }

    /* 编辑路径同样查重：改链接撞库硬拦，改标题撞名软警示。 */
    const duplicate = findKnowledgeDuplicate(
      store,
      req.user!.teamId,
      { sourceUrl: source.sourceUrl, title: body.title ?? asset.title },
      asset.id
    );
    if (body.sourceUrl !== undefined && duplicate.sameUrl) {
      res.status(409).json({
        message: `同一链接的资料已存在：「${duplicate.sameUrl.title}」`,
        code: "DUPLICATE_SOURCE_URL",
        duplicateOf: duplicate.sameUrl.id
      });
      return;
    }
    if (body.title !== undefined && duplicate.sameTitle) {
      warnings.push(`已有同名资料「${duplicate.sameTitle.title}」，请确认不是重复`);
    }

    const tagRepository = getKnowledgeGovernanceRepository();
    let nextTags = asset.tags || [];
    if (body.tags !== undefined) {
      nextTags = [...new Set(body.tags)];
      const tagEntries = await tagRepository.list(req.user!.teamId, "tag");
      const knownTags = new Set(tagEntries.filter((entry) => entry.enabled).map((entry) => entry.normalized));
      const newTags: string[] = [];
      for (const tag of nextTags) {
        if (knownTags.has(normalizeVocabularyValue(tag))) continue;
        await tagRepository.ensure(req.user!.teamId, "tag", tag);
        newTags.push(tag);
      }
      if (newTags.length) warnings.push(`新标签已加入词表：${newTags.join("、")}`);
    }

    Object.assign(asset, {
      ...(body.title !== undefined ? { title: body.title } : {}),
      category: nextCategory,
      ...(body.version !== undefined ? { version: body.version } : {}),
      ...(body.fileType !== undefined ? { fileType: body.fileType } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.tags !== undefined ? { tags: nextTags } : {}),
      ...source,
      shareCode: source.sourceType === "baidu_share" ? shareCode : "",
      ...(body.verified !== undefined && canManageTraining(req.user) ? { verified: body.verified === true } : {}),
      status: canManageTraining(req.user) ? asset.status : "review",
      updatedAt: new Date().toISOString()
    });
    await store.persist();
    if (body.tags !== undefined && nextTags.length) await tagRepository.bumpUsage(req.user!.teamId, "tag", nextTags);
    res.json({ asset, qualityFlags: knowledgeQualityFlags(asset), warnings });
  }));

  app.patch("/api/knowledge/assets/:id/publish", requireAuth, asyncRoute(async (req, res) => {
    if (!canManageTraining(req.user)) {
      res.status(403).json({ message: "无发布资料权限" });
      return;
    }
    const store = getStore();
    const asset = store.knowledgeAssets.find((item) => item.id === req.params.id);
    if (!asset || !canSeeKnowledgeAsset(req.user!, asset)) {
      res.status(404).json({ message: "资料不存在" });
      return;
    }
    /* 版本线性化：同团队、同标题、同类目、已发布的其他资料自动归档 ——
       否则同一份资料的不同版本会并列出现在推荐位，谁新谁旧无从判断。 */
    const normalizedTitle = normalizeVocabularyValue(asset.title);
    const superseded = store.knowledgeAssets.filter(
      (item) =>
        item.id !== asset.id
        && item.status === "published"
        && normalizeVocabularyValue(item.title) === normalizedTitle
        && normalizeVocabularyValue(item.category) === normalizeVocabularyValue(asset.category)
        && knowledgeAssetTeamId(store, item) === knowledgeAssetTeamId(store, asset)
    );
    const now = new Date().toISOString();
    for (const item of superseded) {
      item.status = "archived";
      item.updatedAt = now;
    }
    asset.status = "published";
    asset.updatedAt = now;
    await store.persist();
    res.json({
      asset,
      qualityFlags: knowledgeQualityFlags(asset),
      archivedSuperseded: superseded.map((item) => ({ id: item.id, title: item.title, version: item.version }))
    });
  }));

  app.post("/api/knowledge/assets/:id/access", requireAuth, asyncRoute(async (req, res) => {
    const store = getStore();
    const asset = store.knowledgeAssets.find((item) => item.id === req.params.id);
    if (!asset || !canSeeKnowledgeAsset(req.user!, asset)) {
      res.status(404).json({ message: "资料不存在或无权访问" });
      return;
    }
    if (!asset.sourceUrl || asset.sourceType === "legacy") {
      res.status(409).json({ message: "该历史资料尚未配置访问链接" });
      return;
    }
    try {
      normalizeKnowledgeSource(asset.sourceUrl);
    } catch {
      res.status(409).json({ message: "资料链接已失效，请联系资料维护人更新" });
      return;
    }
    asset.accessCount = (asset.accessCount || 0) + 1;
    asset.lastAccessedAt = new Date().toISOString();
    asset.updatedAt = asset.updatedAt || asset.lastAccessedAt;
    await store.persist();
    // CRM 内打开资料同样记一条 revealed（旁路，失败不影响 access 返回）——
    // 否则报表的 revealed 只反映扩展侧行为，业务员在 CRM 内的查看完全不进报表（G11）。
    void recordResourceHubEvents([{
      ownerId: req.user!.id,
      teamId: req.user!.teamId,
      resourceType: "file",
      resourceId: asset.id,
      eventType: "revealed",
      channel: "crm-access"
    }]);
    res.json({
      asset,
      access: {
        url: asset.sourceUrl,
        sourceType: asset.sourceType,
        shareCode: asset.sourceType === "baidu_share" ? asset.shareCode || "" : ""
      }
    });
  }));

  app.delete("/api/knowledge/assets/:id", requireAuth, asyncRoute(async (req, res) => {
    const store = getStore();
    const index = store.knowledgeAssets.findIndex((item) => item.id === req.params.id && canEditKnowledgeAsset(req.user!, item));
    if (index < 0) {
      res.status(404).json({ message: "资料不存在或无权删除" });
      return;
    }
    const [asset] = store.knowledgeAssets.splice(index, 1);
    await store.persist();
    res.json({ asset, deleted: true });
  }));

  app.get("/api/knowledge/vocabulary", requireAuth, asyncRoute(async (req, res) => {
    const type = z.enum(["category", "tag"]).optional().catch(undefined).parse(req.query.type);
    const entries = await getKnowledgeGovernanceRepository().list(req.user!.teamId, type);
    res.json({ entries });
  }));

  app.post("/api/knowledge/vocabulary", requireAuth, asyncRoute(async (req, res) => {
    const body = knowledgeVocabularyInputSchema.parse(req.body || {});
    // ensure 语义：同归一化值已存在则返回既有条，不报错（「建议新类目」落到已有时静默复用）
    const entry = await getKnowledgeGovernanceRepository().ensure(req.user!.teamId, body.type, body.value);
    res.json({ entry });
  }));

  app.patch("/api/knowledge/vocabulary/:id", requireAuth, asyncRoute(async (req, res) => {
    const body = z.object({
      value: z.string().trim().min(1).max(100).optional(),
      enabled: z.boolean().optional()
    }).parse(req.body || {});
    const entry = await getKnowledgeGovernanceRepository().update(req.user!.teamId, req.params.id, body);
    if (!entry) {
      res.status(404).json({ message: "词条不存在" });
      return;
    }
    res.json({ entry });
  }));

  /**
   * 合并词条：{ fromId, toValue } → 把资料里用旧值的 category/tags 批量改成新值，停用旧词条。
   * 破坏性操作（改的是存量资料），前端必须二次确认。
   */
  app.post("/api/knowledge/vocabulary/merge", requireAuth, asyncRoute(async (req, res) => {
    const body = z.object({
      fromId: z.string().trim().min(1),
      toValue: z.string().trim().min(1).max(100)
    }).parse(req.body || {});
    const repository = getKnowledgeGovernanceRepository();
    const entries = await repository.list(req.user!.teamId);
    const source = entries.find((entry) => entry.id === body.fromId);
    if (!source) {
      res.status(404).json({ message: "被合并的词条不存在" });
      return;
    }
    if (source.normalized === normalizeVocabularyValue(body.toValue)) {
      res.status(400).json({ message: "新值与被合并词条相同" });
      return;
    }
    // 目标词条必须是同类型的词表成员（不存在则建）
    const target = await repository.ensure(req.user!.teamId, source.type, body.toValue);

    const store = getStore();
    const teamId = req.user!.teamId;
    let affected = 0;
    for (const asset of store.knowledgeAssets) {
      if (knowledgeAssetTeamId(store, asset) !== teamId) continue;
      if (source.type === "category") {
        if (normalizeVocabularyValue(asset.category) === source.normalized) {
          asset.category = target.value;
          asset.updatedAt = new Date().toISOString();
          affected += 1;
        }
      } else if (Array.isArray(asset.tags)) {
        const next = asset.tags.map((tag) => (normalizeVocabularyValue(tag) === source.normalized ? target.value : tag));
        if (next.join("\u0000") !== asset.tags.join("\u0000")) {
          asset.tags = [...new Set(next)];
          asset.updatedAt = new Date().toISOString();
          affected += 1;
        }
      }
    }
    if (affected) await store.persist();
    // 停用旧词条（保留行以留痕：老资料若仍引用旧值，面板上还能看到它是「已停用」而不是凭空消失）
    await repository.update(teamId, source.id, { enabled: false });
    await repository.bumpUsage(teamId, target.type, [target.value]);
    res.json({ merged: { from: source.value, to: target.value, type: source.type }, affected });
  }));

  /* ========================= 资料治理：批量与归档 ========================= */

  app.patch("/api/knowledge/assets/:id/archive", requireAuth, asyncRoute(async (req, res) => {
    const body = z.object({ reason: z.string().trim().max(200).optional().default("") }).parse(req.body || {});
    const store = getStore();
    const asset = store.knowledgeAssets.find((item) => item.id === req.params.id && canEditKnowledgeAsset(req.user!, item));
    if (!asset) {
      res.status(404).json({ message: "资料不存在或无权归档" });
      return;
    }
    asset.status = "archived";
    asset.updatedAt = new Date().toISOString();
    asset.archivedReason = body.reason;
    await store.persist();
    res.json({ asset, qualityFlags: knowledgeQualityFlags(asset) });
  }));

  app.post("/api/knowledge/assets/batch", requireAuth, asyncRoute(async (req, res) => {
    if (!canManageTraining(req.user)) {
      res.status(403).json({ message: "只有主管和管理员可以批量维护资料" });
      return;
    }
    const body = z.object({
      ids: z.array(z.string().trim().min(1)).min(1).max(200),
      action: z.enum(["publish", "archive", "set-category", "add-tags"]),
      category: z.string().trim().min(1).max(100).optional(),
      tags: z.array(z.string().trim().min(1).max(60)).max(30).optional()
    }).parse(req.body || {});

    const store = getStore();
    const teamId = req.user!.teamId;
    const repository = getKnowledgeGovernanceRepository();
    const ok: string[] = [];
    const failed: Array<{ id: string; reason: string }> = [];
    const now = new Date().toISOString();

    // set-category 先统一校验词表，避免「一半改了、一半没改」
    let nextCategory: string | null = null;
    if (body.action === "set-category") {
      if (!body.category) {
        res.status(400).json({ message: "缺少目标类目" });
        return;
      }
      const check = await validateKnowledgeCategory(teamId, body.category, true);
      if (!check.ok) {
        res.status(400).json({
          message: `类目「${body.category}」不在词表内`,
          code: "CATEGORY_NOT_IN_VOCABULARY",
          suggestions: check.suggestions
        });
        return;
      }
      nextCategory = check.entry ? check.entry.value : body.category;
    }

    // add-tags 先统一建词条
    if (body.action === "add-tags") {
      if (!body.tags?.length) {
        res.status(400).json({ message: "缺少要添加的标签" });
        return;
      }
      const entries = await repository.list(teamId, "tag");
      const known = new Set(entries.filter((entry) => entry.enabled).map((entry) => entry.normalized));
      for (const tag of body.tags) {
        if (!known.has(normalizeVocabularyValue(tag))) await repository.ensure(teamId, "tag", tag);
      }
    }

    for (const id of [...new Set(body.ids)]) {
      const asset = store.knowledgeAssets.find((item) => item.id === id);
      if (!asset) {
        failed.push({ id, reason: "资料不存在" });
        continue;
      }
      if (!canEditKnowledgeAsset(req.user!, asset)) {
        failed.push({ id, reason: "无权编辑" });
        continue;
      }
      if (body.action === "publish") {
        asset.status = "published";
      } else if (body.action === "archive") {
        asset.status = "archived";
        asset.archivedReason = "批量归档";
      } else if (body.action === "set-category") {
        asset.category = nextCategory as string;
      } else {
        asset.tags = [...new Set([...(asset.tags || []), ...(body.tags || [])])];
      }
      asset.updatedAt = now;
      ok.push(id);
    }
    if (ok.length) await store.persist();
    if (ok.length && body.action === "set-category" && nextCategory) {
      await repository.bumpUsage(teamId, "category", [nextCategory]);
    }
    if (ok.length && body.action === "add-tags" && body.tags?.length) {
      await repository.bumpUsage(teamId, "tag", body.tags);
    }
    res.json({ ok, failed, requested: body.ids.length });
  }));

  /**
   * 治理看数（文件中心指标卡 + 资源中心治理 Tab 共用）。
   * 只做只读聚合；埋点摘要失败只降级该块，不拖垮整个接口。
   */
  app.get("/api/knowledge/assets/governance", requireAuth, asyncRoute(async (req, res) => {
    const store = getStore();
    const teamId = req.user!.teamId;
    const visible = store.knowledgeAssets.filter((asset) => canSeeKnowledgeAsset(req.user!, asset));
    const teamAssets = store.knowledgeAssets.filter((asset) => knowledgeAssetTeamId(store, asset) === teamId);

    const flagCounts: Record<string, number> = {};
    const missingLink: Array<{ id: string; title: string; category: string }> = [];
    for (const asset of visible) {
      for (const flag of knowledgeQualityFlags(asset)) {
        flagCounts[flag] = (flagCounts[flag] || 0) + 1;
      }
      if (!asset.sourceUrl || asset.sourceType === "legacy") {
        missingLink.push({ id: asset.id, title: asset.title, category: asset.category });
      }
    }

    // 孤儿：owner 已删除（team 归属无从判定）——与迁移里的 orphanIds 同一口径
    const orphans = teamAssets
      .filter((asset) => !store.users.some((user) => user.id === asset.ownerId))
      .map((asset) => ({ id: asset.id, title: asset.title, ownerId: asset.ownerId, category: asset.category }));

    const warnings: string[] = [];
    let retrieval: { totals: Record<string, number>; adoptionRate: number; sendRate: number; items: number } | null = null;
    try {
      const stats = await getResourceHubRepository().eventStats(teamId, new Date(Date.now() - 30 * 86_400_000));
      const totals = emptyEventCounts();
      let accepted = 0;
      let revealed = 0;
      let sent = 0;
      for (const entry of stats.values()) {
        totals.exposed += entry.exposed;
        totals.revealed += entry.revealed;
        totals.accepted += entry.accepted;
        totals.dismissed += entry.dismissed;
        totals.sent += entry.sent;
        accepted += entry.accepted;
        revealed += entry.revealed;
        sent += entry.sent;
      }
      retrieval = {
        totals,
        adoptionRate: accepted / Math.max(1, revealed),
        sendRate: sent / Math.max(1, revealed),
        items: stats.size
      };
    } catch {
      warnings.push("埋点统计未取到");
    }

    res.json({
      counts: {
        total: visible.length,
        published: visible.filter((asset) => asset.status === "published").length,
        draft: visible.filter((asset) => asset.status === "draft").length,
        review: visible.filter((asset) => asset.status === "review").length,
        archived: visible.filter((asset) => asset.status === "archived").length,
        verified: visible.filter((asset) => asset.verified).length,
        missingLink: missingLink.length,
        orphans: orphans.length
      },
      qualityFlags: flagCounts,
      missingLink: missingLink.slice(0, 100),
      orphans: orphans.slice(0, 100),
      retrieval,
      warnings
    });
  }));
}
