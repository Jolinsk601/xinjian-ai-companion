const crypto = require("node:crypto");

const SEED_PREV_CHAPTER = {
  "lin-1": null,
  "lin-2": "lin-1",
  "lin-3": "lin-2",
  "shen-1": null,
  "shen-2": "shen-1",
  "xia-1": null,
  "xia-2": "xia-1"
};

const SEED_CHAPTER_CREATOR = {
  "lin-1": "c1",
  "lin-2": "c1",
  "lin-3": "c1",
  "shen-1": "c2",
  "shen-2": "c2",
  "xia-1": "c3",
  "xia-2": "c3"
};

const CHAPTER_SPLIT = 0.7;
const SUPPORT_SPLIT = 0.8;

function pct(numerator, denominator) {
  if (!denominator || denominator <= 0) return 0;
  return Math.round((numerator / denominator) * 1000) / 10;
}

function sha256Buffer(text) {
  return crypto.createHash("sha256").update(String(text || ""), "utf8").digest();
}

function verifyAdminAccess(request, config) {
  const configured = String(config && config.adminAccessCode || "").trim();
  if (!configured) {
    throw Object.assign(new Error("服务端尚未配置管理员口令"), { status: 503, code: "admin_not_configured" });
  }
  const provided = String(request.headers["x-admin-code"] || "").trim();
  if (!provided) {
    throw Object.assign(new Error("管理员口令无效"), { status: 401, code: "admin_unauthorized" });
  }
  const match = crypto.timingSafeEqual(sha256Buffer(provided), sha256Buffer(configured));
  if (!match) {
    throw Object.assign(new Error("管理员口令无效"), { status: 401, code: "admin_unauthorized" });
  }
}

function percentile(sortedNumbers, ratio) {
  if (!sortedNumbers.length) return 0;
  const index = Math.min(sortedNumbers.length - 1, Math.max(0, Math.ceil(sortedNumbers.length * ratio) - 1));
  return sortedNumbers[index];
}

function buildDashboard(events = [], config = {}) {
  const minValidTurns = Number(config.minValidTurns) || 3;

  const visitorSet = new Set();
  const characterViewUsers = new Set();
  const readStartUsers = new Set();
  const read45sUsers = new Set();
  const chatEnterUsers = new Set();
  const goalMetUsers = new Set();
  const threeValidTurnsUsers = new Set();
  const validChapterCompleteUsers = new Set();
  const validChapterUnlockUsers = new Set();
  const freeQuotaExhaustedUsers = new Set();
  const quotaToMemberUsers = new Set();
  const activeModelUsers = new Set();
  let fallbackDemoCalls = 0;
  const subscribeUsers = new Set();
  const supportUsers = new Set();
  const rechargeUsers = new Set();

  const eligibleByClient = new Map();
  const unlockedByClient = new Map();

  let validChapterCompletions = 0;
  let invalidChapterAttempts = 0;
  let validUnlocks = 0;
  let invalidUnlocks = 0;
  let validUnlockCoins = 0;
  let subscribeEvents = 0;
  let supportEvents = 0;
  let supportCoins = 0;
  let rechargeEvents = 0;
  let rechargeCoins = 0;
  let rechargeRmb = 0;

  let chatTotalCalls = 0;
  let chatSuccessCalls = 0;
  let chatErrorCalls = 0;
  let chatRateLimitedCalls = 0;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  const latencies = [];
  const byProviderModel = {};

  const memoryOps = {
    additions: 0,
    edits: 0,
    deletions: 0,
    byCategory: {}
  };

  const creatorBuckets = {};
  function ensureCreator(creatorId) {
    const id = creatorId || "unknown";
    if (!creatorBuckets[id]) {
      creatorBuckets[id] = {
        creatorId: id,
        validUnlocks: 0,
        chapterCoins: 0,
        supportCount: 0,
        supportCoins: 0,
        shareCoins: 0,
        shareRmb: 0
      };
    }
    return creatorBuckets[id];
  }

  let crisisBlockedServer = 0;
  let crisisShownClient = 0;
  let timeReminders = 0;

  const ordered = [...(Array.isArray(events) ? events : [])].sort((a, b) => (a.ts || 0) - (b.ts || 0));

  for (const event of ordered) {
    if (!event || typeof event !== "object") continue;
    const { type, clientId, meta = {} } = event;
    const hasUser = Boolean(clientId && clientId !== "anonymous");
    if (hasUser) visitorSet.add(clientId);

    switch (type) {
      case "visit":
        if (hasUser) visitorSet.add(clientId);
        break;
      case "character_view":
        if (hasUser) characterViewUsers.add(clientId);
        break;
      case "chapter_read_start":
        if (hasUser) readStartUsers.add(clientId);
        break;
      case "chapter_read_met":
        if (hasUser) read45sUsers.add(clientId);
        break;
      case "chat_enter":
        if (hasUser) chatEnterUsers.add(clientId);
        break;
      case "demo_chat_turn":
      case "fallback_demo_turn":
        fallbackDemoCalls += 1;
        if (hasUser) chatEnterUsers.add(clientId);
        break;
      case "chapter_complete": {
        if (hasUser && meta.readMet) read45sUsers.add(clientId);
        if (hasUser && meta.goalMet) goalMetUsers.add(clientId);
        if (hasUser && Number(meta.validTurns) >= minValidTurns) threeValidTurnsUsers.add(clientId);
        if (meta.eligible) {
          validChapterCompletions += 1;
          if (hasUser) {
            validChapterCompleteUsers.add(clientId);
            if (meta.chapterId) {
              const set = eligibleByClient.get(clientId) || new Set();
              set.add(meta.chapterId);
              eligibleByClient.set(clientId, set);
            }
          }
        } else {
          invalidChapterAttempts += 1;
        }
        break;
      }
      case "chapter_unlock":
      case "unlock": {
        const chapterId = meta.chapterId || "";
        const coins = Math.max(0, Number(meta.coins) || 0);
        const creatorId = meta.creatorId || SEED_CHAPTER_CREATOR[chapterId] || "unknown";
        const prevChapterId = Object.prototype.hasOwnProperty.call(SEED_PREV_CHAPTER, chapterId)
          ? SEED_PREV_CHAPTER[chapterId]
          : (meta.prevChapterId || null);

        const completedSet = hasUser ? (eligibleByClient.get(clientId) || new Set()) : new Set();
        const unlockedSet = hasUser ? (unlockedByClient.get(clientId) || new Set()) : new Set();
        const prereqMet = !prevChapterId || completedSet.has(prevChapterId);
        const notDuplicate = !chapterId || !unlockedSet.has(chapterId);

        if (hasUser && prereqMet && notDuplicate) {
          if (chapterId) {
            unlockedSet.add(chapterId);
            unlockedByClient.set(clientId, unlockedSet);
          }
          validUnlocks += 1;
          validUnlockCoins += coins;
          validChapterUnlockUsers.add(clientId);
          const bucket = ensureCreator(creatorId);
          bucket.validUnlocks += 1;
          bucket.chapterCoins += coins;
        } else {
          invalidUnlocks += 1;
        }
        break;
      }
      case "creator_support":
      case "support": {
        const coins = Math.max(0, Number(meta.coins) || 0);
        supportEvents += 1;
        supportCoins += coins;
        if (hasUser) supportUsers.add(clientId);
        const bucket = ensureCreator(meta.creatorId || "unknown");
        bucket.supportCount += 1;
        bucket.supportCoins += coins;
        break;
      }
      case "subscribe":
        subscribeEvents += 1;
        if (hasUser) {
          subscribeUsers.add(clientId);
          if (freeQuotaExhaustedUsers.has(clientId) || meta.source === "quota_modal") {
            quotaToMemberUsers.add(clientId);
          }
        }
        break;
      case "recharge":
        rechargeEvents += 1;
        rechargeCoins += Math.max(0, Number(meta.coins) || 0);
        rechargeRmb += Math.max(0, Number(meta.rmb) || 0);
        if (hasUser) rechargeUsers.add(clientId);
        break;
      case "chat_request": {
        if (hasUser) {
          chatEnterUsers.add(clientId);
          if (meta.ok) activeModelUsers.add(clientId);
        }
        chatTotalCalls += 1;
        if (meta.ok) chatSuccessCalls += 1;
        else chatErrorCalls += 1;

        const pTok = Math.max(0, Number(meta.promptTokens) || 0);
        const cTok = Math.max(0, Number(meta.completionTokens) || 0);
        const tTok = Math.max(0, Number(meta.totalTokens) || (pTok + cTok));
        promptTokens += pTok;
        completionTokens += cTok;
        totalTokens += tTok;

        if (Number.isFinite(Number(meta.latencyMs)) && Number(meta.latencyMs) >= 0) {
          latencies.push(Number(meta.latencyMs));
        }

        const key = `${meta.provider || "unknown"}:${meta.model || "unknown"}`;
        const group = byProviderModel[key] || (byProviderModel[key] = {
          provider: meta.provider || "unknown",
          model: meta.model || "unknown",
          calls: 0,
          successes: 0,
          errors: 0,
          totalTokens: 0,
          totalLatencyMs: 0
        });
        group.calls += 1;
        if (meta.ok) group.successes += 1;
        else group.errors += 1;
        group.totalTokens += tTok;
        group.totalLatencyMs += Math.max(0, Number(meta.latencyMs) || 0);
        break;
      }
      case "chat_rate_limited":
        chatRateLimitedCalls += 1;
        if (hasUser && !meta.member && meta.errorCode !== "global_limit_reached") {
          freeQuotaExhaustedUsers.add(clientId);
        }
        break;
      case "memory_add":
      case "memory_edit":
      case "memory_delete": {
        if (type === "memory_add") memoryOps.additions += 1;
        if (type === "memory_edit") memoryOps.edits += 1;
        if (type === "memory_delete") memoryOps.deletions += 1;
        const cat = meta.category || "unspecified";
        memoryOps.byCategory[cat] = (memoryOps.byCategory[cat] || 0) + 1;
        break;
      }
      case "crisis_blocked":
        crisisBlockedServer += 1;
        break;
      case "crisis_shown":
        crisisShownClient += 1;
        break;
      case "time_reminder":
        timeReminders += 1;
        break;
      default:
        break;
    }
  }

  const visitors = visitorSet.size;
  const costPer1kTokensRmb = Number(config.estimatedCostPer1kTokensRmb) > 0
    ? Number(config.estimatedCostPer1kTokensRmb)
    : 0.002;
  const estimatedTotalCostRmb = Math.round(((totalTokens / 1000) * costPer1kTokensRmb) * 10000) / 10000;
  const activeModelUserCount = activeModelUsers.size;
  const avgCostPerUserRmb = activeModelUserCount
    ? Math.round((estimatedTotalCostRmb / activeModelUserCount) * 10000) / 10000
    : 0;
  const avgTokensPerUser = activeModelUserCount ? Math.round(totalTokens / activeModelUserCount) : 0;

  latencies.sort((a, b) => a - b);
  const avgLatencyMs = latencies.length
    ? Math.round(latencies.reduce((sum, item) => sum + item, 0) / latencies.length)
    : 0;
  const p95LatencyMs = Math.round(percentile(latencies, 0.95));

  const providerBreakdown = Object.values(byProviderModel).map(item => ({
    provider: item.provider,
    model: item.model,
    calls: item.calls,
    successes: item.successes,
    errors: item.errors,
    successRate: pct(item.successes, item.calls),
    errorRate: pct(item.errors, item.calls),
    avgLatencyMs: item.calls ? Math.round(item.totalLatencyMs / item.calls) : 0,
    totalTokens: item.totalTokens
  }));

  const creatorEarnings = Object.values(creatorBuckets).map(bucket => {
    const shareCoins = Math.round((bucket.chapterCoins * CHAPTER_SPLIT + bucket.supportCoins * SUPPORT_SPLIT) * 100) / 100;
    return {
      ...bucket,
      shareCoins,
      shareRmb: Math.round((shareCoins / 10) * 100) / 100
    };
  });

  return {
    generatedAt: Date.now(),
    totalEvents: ordered.length,
    funnel: {
      visitors,
      characterViewUsers: characterViewUsers.size,
      characterViewRate: pct(characterViewUsers.size, visitors),
      readStartUsers: readStartUsers.size,
      readStartRate: pct(readStartUsers.size, visitors),
      read45sUsers: read45sUsers.size,
      read45sRate: pct(read45sUsers.size, visitors),
      chatEnterUsers: chatEnterUsers.size,
      chatEnterRate: pct(chatEnterUsers.size, visitors),
      goalMetUsers: goalMetUsers.size,
      goalMetRate: pct(goalMetUsers.size, visitors),
      threeValidTurnsUsers: threeValidTurnsUsers.size,
      threeValidTurnsRate: pct(threeValidTurnsUsers.size, visitors),
      validChapterCompleteUsers: validChapterCompleteUsers.size,
      validChapterCompleteRate: pct(validChapterCompleteUsers.size, visitors),
      nextChapterUnlockUsers: validChapterUnlockUsers.size,
      nextChapterUnlockRate: pct(validChapterUnlockUsers.size, visitors)
    },
    chapters: {
      validCompletions: validChapterCompletions,
      invalidAttempts: invalidChapterAttempts,
      validUnlocks,
      invalidUnlocks
    },
    quotaAndCost: {
      freeQuotaExhaustedUsers: freeQuotaExhaustedUsers.size,
      freeQuotaExhaustedRate: pct(freeQuotaExhaustedUsers.size, visitors),
      quotaToMemberUsers: quotaToMemberUsers.size,
      quotaToMemberRate: pct(quotaToMemberUsers.size, freeQuotaExhaustedUsers.size),
      fallbackDemoCalls,
      activeModelUsers: activeModelUserCount,
      avgTokensPerUser,
      estimatedTotalCostRmb,
      avgCostPerUserRmb
    },
    models: {
      totalCalls: chatTotalCalls,
      successCalls: chatSuccessCalls,
      errorCalls: chatErrorCalls,
      rateLimitedCalls: chatRateLimitedCalls,
      successRate: pct(chatSuccessCalls, chatTotalCalls),
      errorRate: pct(chatErrorCalls, chatTotalCalls),
      avgLatencyMs,
      p95LatencyMs,
      promptTokens,
      completionTokens,
      totalTokens,
      byProviderModel: providerBreakdown
    },
    memory: memoryOps,
    monetization: {
      membershipUsers: subscribeUsers.size,
      membershipRate: pct(subscribeUsers.size, visitors),
      membershipEvents: subscribeEvents,
      chapterUnlockUsers: validChapterUnlockUsers.size,
      chapterUnlockRate: pct(validChapterUnlockUsers.size, visitors),
      validUnlocks,
      invalidUnlocks,
      validUnlockCoins,
      supportUsers: supportUsers.size,
      supportRate: pct(supportUsers.size, visitors),
      supportEvents,
      supportCoins,
      rechargeUsers: rechargeUsers.size,
      rechargeRate: pct(rechargeUsers.size, visitors),
      rechargeEvents,
      rechargeCoins,
      rechargeRmb,
      creatorEarnings
    },
    safety: {
      crisisBlockedServer,
      crisisShownClient,
      totalCrisisTriggers: crisisBlockedServer + crisisShownClient,
      timeReminders
    }
  };
}

module.exports = {
  SEED_CHAPTER_CREATOR,
  SEED_PREV_CHAPTER,
  buildDashboard,
  pct,
  verifyAdminAccess
};
