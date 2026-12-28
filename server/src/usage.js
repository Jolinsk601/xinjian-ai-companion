const { GOALS } = require("./chapter-validation");
const { STORY_VERSION, STORY_OPTIONS, chooseStory, storyView, startStory, worldView } = require("./story");
const { shanghaiDay } = require("./events");

const USAGE_FILE = "usage.json";
const CUSTOM_CHAPTERS_FILE = "custom-chapters.json";

function defaultUsageState() {
  return {
    schemaVersion: 1,
    updatedAt: 0,
    dailyRequests: {},
    chapterCompletions: {},
    story: {},
    legacyStory: {},
    betaWallets: {},
    deletedRequestTotals: {}
  };
}

function defaultCustomChaptersState() {
  return {
    schemaVersion: 1,
    updatedAt: 0,
    byClient: {}
  };
}

function pruneOldDailyRequests(dailyRequests, keepDays = 30) {
  const keys = Object.keys(dailyRequests || {}).sort();
  if (keys.length <= keepDays) return;
  for (const staleKey of keys.slice(0, keys.length - keepDays)) {
    delete dailyRequests[staleKey];
  }
}

function validateCustomChapterInput(input, maxKeywords = 20) {
  const chapterId = String(input && input.chapterId || "").trim();
  const charId = String(input && input.charId || "").trim();
  const title = String(input && input.title || "").trim().slice(0, 40);
  const no = Math.max(1, Math.min(999, Math.floor(Number(input && input.no) || 1)));
  const price = Math.max(0, Math.min(100000, Math.floor(Number(input && input.price) || 0)));

  if (!/^[A-Za-z0-9_-]{2,80}$/.test(chapterId)) {
    throw Object.assign(new Error("自定义章节 ID 格式无效"), { status: 400, code: "invalid_chapter_id" });
  }
  if (Object.prototype.hasOwnProperty.call(GOALS, chapterId)) {
    throw Object.assign(new Error("不能覆盖预置章节目标"), { status: 400, code: "cannot_override_seed_chapter" });
  }
  if (!/^[A-Za-z0-9_-]{2,80}$/.test(charId)) {
    throw Object.assign(new Error("自定义角色 ID 格式无效"), { status: 400, code: "invalid_char_id" });
  }

  const rawGoal = input && input.goal && typeof input.goal === "object" ? input.goal : {};
  const prompt = String(rawGoal.prompt || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 80);
  if (prompt.length < 2) {
    throw Object.assign(new Error("请填写章末互动目标提示（至少 2 个字）"), { status: 400, code: "invalid_goal_prompt" });
  }

  const rawKeywords = Array.isArray(rawGoal.keywords)
    ? rawGoal.keywords
    : String(rawGoal.keywords || "").split(/[,，、\n]/);

  const keywords = [];
  for (const item of rawKeywords) {
    const cleaned = String(item || "").trim().slice(0, 24);
    if (!cleaned) continue;
    if (!keywords.includes(cleaned)) keywords.push(cleaned);
    if (keywords.length >= maxKeywords) break;
  }

  if (!keywords.length) {
    throw Object.assign(new Error("请至少设置 1 个互动目标关键词"), { status: 400, code: "invalid_goal_keywords" });
  }

  return {
    chapterId,
    charId,
    no,
    title,
    price,
    goal: { prompt, keywords }
  };
}

function createUsageStore(storage, options = {}) {
  const maxCustomChaptersPerClient = Number.isInteger(options.maxCustomChaptersPerClient) && options.maxCustomChaptersPerClient > 0
    ? options.maxCustomChaptersPerClient
    : 50;

  const usage = Object.assign(defaultUsageState(), storage.readJsonSync(USAGE_FILE, defaultUsageState()));
  usage.dailyRequests = usage.dailyRequests && typeof usage.dailyRequests === "object" ? usage.dailyRequests : {};
  usage.chapterCompletions = usage.chapterCompletions && typeof usage.chapterCompletions === "object" ? usage.chapterCompletions : {};
  usage.betaWallets = usage.betaWallets && typeof usage.betaWallets === "object" ? usage.betaWallets : {};
  usage.legacyStory = usage.legacyStory && typeof usage.legacyStory === "object" ? usage.legacyStory : {};
  usage.deletedRequestTotals = usage.deletedRequestTotals && typeof usage.deletedRequestTotals === "object" ? usage.deletedRequestTotals : {};

  const customChapters = Object.assign(
    defaultCustomChaptersState(),
    storage.readJsonSync(CUSTOM_CHAPTERS_FILE, defaultCustomChaptersState())
  );
  customChapters.byClient = customChapters.byClient && typeof customChapters.byClient === "object" ? customChapters.byClient : {};

  function getStory(clientId, chapterId) {
    const state = usage.story && usage.story[clientId] || {};
    if (chapterId) return storyView(chapterId, state);
    return Object.fromEntries(["lin-1", "lin-2", "lin-3"].map(id => [id, storyView(id, state)]));
  }

  function getWorld(clientId, now = Date.now()) {
    return worldView(usage.story && usage.story[clientId] || {}, now);
  }

  function storyEntitlement() {
    return { coins: 0, unlocked: true };
  }

  async function unlockStoryChapter(clientId, chapterId) {
    if (chapterId !== "lin-2") {
      throw Object.assign(new Error("不支持此章节解锁"), { status: 400, code: "invalid_story_unlock" });
    }
    if (!getChapterCompletions(clientId)["lin-1"]?.eligible) {
      throw Object.assign(new Error("请先完成上一章"), { status: 409, code: "previous_story_required" });
    }
    return storyEntitlement();
  }

  async function beginStoryChapter(clientId, chapterId) {
    usage.story = usage.story || {};
    const state = usage.story[clientId] || {};
    const previousId = chapterId === "lin-2" ? "lin-1" : chapterId === "lin-3" ? "lin-2" : null;
    if (previousId && !getChapterCompletions(clientId)[previousId]?.eligible) {
      throw Object.assign(new Error("请先完成上一章"), { status: 409, code: "previous_story_required" });
    }
    const chapter = startStory(state, chapterId);
    if (state[chapterId] && state[chapterId].version !== STORY_VERSION && !usage.legacyStory[clientId]) {
      usage.legacyStory[clientId] = { ...state };
    }
    usage.story[clientId] = { ...state, [chapterId]: chapter };
    await storage.writeJsonAtomic(USAGE_FILE, usage);
    return getStory(clientId, chapterId);
  }

  async function selectStoryChoice(clientId, chapterId, choiceId) {
    usage.story = usage.story || {};
    const state = usage.story[clientId] || {};
    const previousId = chapterId === "lin-2" ? "lin-1" : chapterId === "lin-3" ? "lin-2" : null;
    if (previousId && !getChapterCompletions(clientId)[previousId]?.eligible) {
      throw Object.assign(new Error("请先完成上一章"), { status: 409, code: "previous_story_required" });
    }
    const result = chooseStory(state, chapterId, choiceId);
    usage.story[clientId] = { ...state, [chapterId]: result.chapter };
    await storage.writeJsonAtomic(USAGE_FILE, usage);
    return { ...result, state: getStory(clientId, chapterId), world: getWorld(clientId) };
  }

  function getDailyUsed(clientId, day = shanghaiDay()) {
    return (usage.dailyRequests[day] && usage.dailyRequests[day][clientId]) || 0;
  }

  function getGlobalDailyUsed(day = shanghaiDay()) {
    const dayBucket = usage.dailyRequests[day];
    return (dayBucket && typeof dayBucket === "object"
      ? Object.values(dayBucket).reduce((sum, count) => sum + (Number(count) || 0), 0) : 0)
      + (Number(usage.deletedRequestTotals[day]) || 0);
  }

  async function consumeDailyQuota(clientId, limit, globalLimit = Infinity, day = shanghaiDay()) {
    if (typeof globalLimit === "string") { day = globalLimit; globalLimit = Infinity; }
    const used = getDailyUsed(clientId, day);
    const globalUsed = getGlobalDailyUsed(day);
    if (Number.isFinite(globalLimit) && globalLimit > 0 && globalUsed >= globalLimit) {
      return { allowed: false, reason: "global_limit_reached", used, remaining: Math.max(0, limit - used), globalUsed, day };
    }
    if (used >= limit) {
      return { allowed: false, reason: "daily_limit_reached", used, remaining: 0, globalUsed, day };
    }
    usage.dailyRequests[day] = usage.dailyRequests[day] || {};
    usage.dailyRequests[day][clientId] = used + 1;
    pruneOldDailyRequests(usage.dailyRequests);
    usage.updatedAt = Date.now();
    await storage.writeJsonAtomic(USAGE_FILE, usage);
    return {
      allowed: true,
      used: used + 1,
      remaining: Math.max(0, limit - (used + 1)),
      globalUsed: globalUsed + 1,
      day
    };
  }

  async function refundDailyQuota(clientId, day = shanghaiDay(), deleted = false) {
    const dayBucket = usage.dailyRequests[day];
    const used = dayBucket && Number(dayBucket[clientId]) || 0;
    if (used <= 0 && deleted && Number(usage.deletedRequestTotals[day]) > 0) {
      usage.deletedRequestTotals[day] -= 1;
      if (!usage.deletedRequestTotals[day]) delete usage.deletedRequestTotals[day];
      usage.updatedAt = Date.now();
      await storage.writeJsonAtomic(USAGE_FILE, usage);
      return { refunded: true, used: 0, day };
    }
    if (used <= 0) return { refunded: false, used, day };
    if (used <= 1) delete dayBucket[clientId];
    else dayBucket[clientId] = used - 1;
    if (Object.keys(dayBucket).length === 0) delete usage.dailyRequests[day];
    usage.updatedAt = Date.now();
    await storage.writeJsonAtomic(USAGE_FILE, usage);
    return { refunded: true, used: Math.max(0, used - 1), day };
  }

  async function recordChapterCompletion(clientId, chapterId, evaluation, extra = {}) {
    if (!evaluation || !evaluation.eligible) return null;
    usage.chapterCompletions[clientId] = usage.chapterCompletions[clientId] || {};
    const existing = usage.chapterCompletions[clientId][chapterId];
    const record = {
      chapterId,
      ...(extra.charId ? { charId: String(extra.charId) } : {}),
      eligible: true,
      readMet: Boolean(evaluation.readMet),
      goalMet: Boolean(evaluation.goalMet),
      validTurns: Number(evaluation.validTurns) || 0,
      readSeconds: Number(evaluation.readSeconds) || 0,
      completedAt: Object.hasOwn(STORY_OPTIONS, chapterId) && existing?.storyVersion !== STORY_VERSION ? Date.now() : existing ? existing.completedAt : Date.now(),
      ...(Object.hasOwn(STORY_OPTIONS, chapterId) ? { storyVersion: STORY_VERSION } : {})
    };
    usage.chapterCompletions[clientId][chapterId] = record;
    usage.updatedAt = Date.now();
    await storage.writeJsonAtomic(USAGE_FILE, usage);
    return record;
  }

  function getChapterCompletions(clientId) {
    const records = { ...(usage.chapterCompletions[clientId] || {}) };
    for (const id of ["lin-1", "lin-2", "lin-3"]) {
      if (records[id]?.storyVersion !== STORY_VERSION || !getStory(clientId, id)?.completed) delete records[id];
    }
    return records;
  }

  function getCustomChapter(clientId, chapterId) {
    const bucket = customChapters.byClient[clientId];
    return (bucket && bucket[chapterId]) || null;
  }

  function listCustomChapters(clientId) {
    const bucket = customChapters.byClient[clientId] || {};
    return Object.values(bucket).sort((a, b) => (a.no - b.no) || (a.createdAt - b.createdAt));
  }

  async function upsertCustomChapter(clientId, input) {
    const normalized = validateCustomChapterInput(input);
    const bucket = customChapters.byClient[clientId] || (customChapters.byClient[clientId] = {});
    const isExisting = Object.prototype.hasOwnProperty.call(bucket, normalized.chapterId);
    if (!isExisting && Object.keys(bucket).length >= maxCustomChaptersPerClient) {
      throw Object.assign(new Error("自定义章节数量已达上限"), { status: 429, code: "custom_chapter_limit_reached" });
    }
    const now = Date.now();
    const saved = {
      ...normalized,
      createdAt: isExisting ? bucket[normalized.chapterId].createdAt : now,
      updatedAt: now
    };
    bucket[normalized.chapterId] = saved;
    customChapters.updatedAt = now;
    await storage.writeJsonAtomic(CUSTOM_CHAPTERS_FILE, customChapters);
    return saved;
  }

  async function deleteClient(clientId) {
    for (const day of Object.keys(usage.dailyRequests)) {
      const used = Number(usage.dailyRequests[day][clientId]) || 0;
      if (used > 0) usage.deletedRequestTotals[day] = (Number(usage.deletedRequestTotals[day]) || 0) + used;
      delete usage.dailyRequests[day][clientId];
      if (!Object.keys(usage.dailyRequests[day]).length) delete usage.dailyRequests[day];
    }
    pruneOldDailyRequests(usage.deletedRequestTotals);
    delete usage.chapterCompletions[clientId];
    delete usage.betaWallets[clientId];
    if (usage.story) delete usage.story[clientId];
    if (usage.legacyStory) delete usage.legacyStory[clientId];
    delete customChapters.byClient[clientId];
    await storage.replaceJsonAndBackup(USAGE_FILE, usage);
    await storage.replaceJsonAndBackup(CUSTOM_CHAPTERS_FILE, customChapters);
  }

  return {
    deleteClient,
    storyEntitlement,
    unlockStoryChapter,
    getStory,
    getWorld,
    beginStoryChapter,
    selectStoryChoice,
    getDailyUsed,
    getGlobalDailyUsed,
    consumeDailyQuota,
    refundDailyQuota,
    recordChapterCompletion,
    getChapterCompletions,
    getCustomChapter,
    listCustomChapters,
    upsertCustomChapter
  };
}

module.exports = {
  CUSTOM_CHAPTERS_FILE,
  USAGE_FILE,
  createUsageStore,
  validateCustomChapterInput
};
