// 本地数据：全部存在浏览器 localStorage，不上传任何服务器。
const STORE_KEY = "xinjian_mvp_v1";

const Store = {
  state: null,
  reporter: null,

  defaults() {
    return {
      schemaVersion: 2,
      ageOk: false,
      coins: 100, // 新用户赠送
      sub: { active: false, until: 0, autoRenew: false },
      unlocked: {},          // chapterId: true
      completed: {},         // chapterId: true
      chapterProgress: {},   // chapterId: reading and interaction validation
      story: {},             // authoritative scene choices from server
      storyEntitlement: null,
      world: { events: [] },
      legacyLinChat: null,
      legacyLinStory: null,
      storyRefusals: {},
      storyProposal: {},
      supports: {},          // creatorId: until timestamp
      chats: {},             // charId: [{role, text, ts}]
      demoTurns: {},         // charId: completed local demo turns
      memories: {},          // charId: [{id, text, ts}]（活跃情景记忆的兼容视图）
      memoryState: {},       // charId: {coreProfile, episodicEvents, rollingSummary}
      chatSuggestions: {},   // charId: {chapterId, replies, pending, afterCount}
      foldDismissed: {},     // chapterId: true（用户选择继续留在当前幕）
      currentChapter: {},    // charId: chapterId
      customCharacters: [],  // 创作者后台新建的角色
      customChapters: [],
      events: [],            // {type, ts, ...}
      clientId: "client_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10),
      profile: { nickname: "旅人" },
      creatorProfile: { status: "none", creatorId: "", penName: "", bio: "", appliedAt: 0 },
      betaClaims: { dailyClaimDay: "", redeemedCodes: [] },
      lastReadTs: {},
      settings: { mode: "demo", costPerMsg: 0.001, remindMinutes: 120 },
      session: { start: Date.now() }
    };
  },

  load() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      const previousVersion = parsed ? (parsed.schemaVersion || 1) : 2;
      this.state = parsed ? Object.assign(this.defaults(), parsed) : this.defaults();
      if (previousVersion < 2) {
        this.state.completed = {};
        this.state.chapterProgress = {};
        this.state.schemaVersion = 2;
      }
      this.state.sub = Object.assign(this.defaults().sub, this.state.sub || {});
      this.state.settings = Object.assign(this.defaults().settings, this.state.settings || {});
      delete this.state.settings.apiKey;
      delete this.state.settings.baseUrl;
      delete this.state.settings.model;
      this.state.demoTurns = this.state.demoTurns || {};
      this.state.memoryState = this.state.memoryState && typeof this.state.memoryState === "object" ? this.state.memoryState : {};
      this.state.chatSuggestions = this.state.chatSuggestions && typeof this.state.chatSuggestions === "object" ? this.state.chatSuggestions : {};
      this.state.foldDismissed = this.state.foldDismissed && typeof this.state.foldDismissed === "object" ? this.state.foldDismissed : {};
      this.state.chapterProgress = this.state.chapterProgress || {};
      this.state.story = this.state.story || {};
      this.state.world = this.state.world || { events: [] };
      this.state.storyRefusals = this.state.storyRefusals || {};
      this.state.storyProposal = this.state.storyProposal || {};
      this.state.clientId = this.state.clientId || this.defaults().clientId;
      this.state.profile = Object.assign(this.defaults().profile, this.state.profile || {});
      this.state.creatorProfile = Object.assign(this.defaults().creatorProfile, this.state.creatorProfile || {});
      this.state.betaClaims = Object.assign(this.defaults().betaClaims, this.state.betaClaims || {});
      this.state.lastReadTs = this.state.lastReadTs || {};
      this.state.customChapters = (this.state.customChapters || []).map(ch => Object.assign({}, ch, {
        goal: this.parseGoal(ch.goal && ch.goal.prompt, ch.goal && ch.goal.keywords)
      }));
    } catch (e) {
      this.state = this.defaults();
    }
    this.state.session = { start: Date.now(), reminded: false };
    this.cleanupLegacyChapterMarkers();
    this.save();
    this.track("visit");
  },

  save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(this.state)); } catch (e) { /* 存储满或被禁用时忽略 */ }
  },

  reset() {
    for (let index = localStorage.length - 1; index >= 0; index -= 1) {
      const key = localStorage.key(index);
      if (key === STORE_KEY || key.startsWith("xinjian_unclaimed_")) localStorage.removeItem(key);
    }
    this.state = this.defaults();
  },

  track(type, data = {}) {
    const entry = Object.assign({ type, ts: Date.now() }, data);
    this.state.events.push(entry);
    if (this.state.events.length > 5000) this.state.events.shift();
    this.save();
    if (typeof this.reporter === "function") {
      try { this.reporter(entry); } catch (e) { /* 忽略远端上报异常 */ }
    }
  },

  // ---- 内容 ----
  creators() { return SEED.creators; },
  creator(id) { return SEED.creators.find(c => c.id === id); },
  characters() { return SEED.characters.concat(this.state.customCharacters); },
  publicCharacters() {
    return SEED.characters.concat((this.state.customCharacters || []).filter(c => c.visibility === "public"));
  },
  isPrivateCharacter(c) {
    return Boolean(c && c.visibility !== "public" && !SEED.characters.some(s => s.id === c.id));
  },
  character(id) { return this.characters().find(c => c.id === id); },
  chapters(charId) {
    return SEED.chapters.concat(this.state.customChapters).filter(c => c.charId === charId).sort((a, b) => a.no - b.no);
  },
  chapter(id) { return SEED.chapters.concat(this.state.customChapters).find(c => c.id === id); },

  // ---- 会员与钱包 ----
  isMember() { return this.state.sub.active && this.state.sub.until > Date.now(); },
  isSupporting(creatorId) { return (this.state.supports[creatorId] || 0) > Date.now(); },

  shanghaiToday() {
    return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
  },
  canClaimDailyBetaCoins() {
    return (this.state.betaClaims && this.state.betaClaims.dailyClaimDay) !== this.shanghaiToday();
  },
  claimDailyBetaCoins(amount = 50) {
    const today = this.shanghaiToday();
    if (!this.canClaimDailyBetaCoins()) return false;
    this.state.betaClaims.dailyClaimDay = today;
    this.state.coins += amount;
    this.track("beta_coin_claim", { coins: amount });
    return true;
  },
  redeemBetaCode(rawCode) {
    const code = String(rawCode || "").trim().toUpperCase();
    const rewards = { XINJIAN2026: 100, BETA100: 100, XINJIAN50: 50 };
    const coins = rewards[code];
    if (!coins) return { ok: false, reason: "兑换码无效，试试 XINJIAN2026" };
    const used = this.state.betaClaims.redeemedCodes || [];
    if (used.includes(code)) return { ok: false, reason: "该兑换码已领取过" };
    used.push(code);
    this.state.betaClaims.redeemedCodes = used;
    this.state.coins += coins;
    this.track("beta_redeem", { action: code, coins });
    return { ok: true, coins };
  },
  recordPayIntent(kind, label, rmb) {
    this.track("pay_intent", { action: `${kind}:${label}`, rmb: Number(rmb) || 0 });
  },
  recharge(pack) {
    this.state.coins += pack.coins;
    this.track("recharge", { coins: pack.coins, rmb: pack.rmb });
  },

  subscribe() {
    const month = 30 * 24 * 3600 * 1000;
    this.state.sub = { active: true, until: Math.max(Date.now(), this.state.sub.until) + month, autoRenew: true };
    this.state.coins += 100;
    this.track("subscribe", { rmb: SEED.pricing.subscription.rmb });
  },

  cancelSubscription() {
    this.state.sub.autoRenew = false;
    this.save();
    this.track("unsubscribe");
  },

  applyServerMembership(status) {
    const member = Boolean(status && status.member);
    const until = member
      ? (Number(status.until) > Date.now() ? Number(status.until) : Date.now() + 30 * 24 * 3600 * 1000)
      : 0;
    this.state.sub = { active: member, until, autoRenew: false };
    this.save();
  },

  spend(coins) {
    if (this.state.coins < coins) return false;
    this.state.coins -= coins; this.save(); return true;
  },

  isLinStoryChapter(chapter) { return ["lin-1", "lin-2", "lin-3"].includes(typeof chapter === "string" ? chapter : chapter?.id); },
  wantsFreeChat(text) {
    const value = String(text || "");
    if (/(?:不想|不要|别再|不愿).{0,8}(?:聊剧情|聊这章|继续剧情)/.test(value)) return true;
    return value.split(/[，。！？；,;]|但是|但/).some(part => {
      const index = part.indexOf("自由聊");
      if (index < 0 || /自由聊(?:天|聊)?.{0,6}(?:(?<!想)不想|不要|不愿|不需要|不了|算了)[了吧呀啊呢]*\s*$/.test(part)) return false;
      const intents = [...part.slice(0, index).matchAll(/不想要|不需要|不想|不要|不愿|别|只想|想|要/g)];
      return !["不想要", "不需要", "不想", "不要", "不愿", "别"].includes(intents.at(-1)?.[0]);
    });
  },
  isUnlocked(ch) { return ch.price === 0 || !!this.state.unlocked[ch.id]; },

  unlock(ch) {
    if (this.isUnlocked(ch)) return true;
    if (!this.spend(ch.price)) return false;
    this.state.unlocked[ch.id] = true;
    const c = this.character(ch.charId);
    const prev = this.previousChapter(ch);
    this.track("unlock", {
      chapterId: ch.id,
      prevChapterId: prev ? prev.id : "",
      no: ch.no,
      charId: ch.charId,
      creatorId: c ? c.creatorId : "",
      coins: ch.price
    });
    return true;
  },

  support(creatorId) {
    const price = SEED.pricing.support.coins;
    if (!this.spend(price)) return false;
    const month = 30 * 24 * 3600 * 1000;
    this.state.supports[creatorId] = Math.max(Date.now(), this.state.supports[creatorId] || 0) + month;
    this.track("support", { creatorId, coins: price });
    return true;
  },

  startChapter(ch) {
    this.state.currentChapter[ch.charId] = ch.id;
    this.progress(ch.id);
    this.save();
  },
  cleanupLegacyChapterMarkers() {
    if (!this.state.chats || typeof this.state.chats !== "object") return;
    const legacyPattern = /^—— 进入第 \d+ 章《.+》——$/;
    for (const charId of Object.keys(this.state.chats)) {
      const msgs = this.state.chats[charId];
      if (!Array.isArray(msgs)) continue;
      const seen = new Set();
      this.state.chats[charId] = msgs.filter(m => {
        if (m && m.role === "system" && typeof m.text === "string" && legacyPattern.test(m.text)) {
          if (seen.has(m.text)) return false;
          seen.add(m.text);
        }
        return true;
      });
    }
  },

  startChapterScene(ch) {
    if (!ch || !ch.charId) return false;
    const msgs = this.chat(ch.charId);
    const legacyMarker = new RegExp("^—— 进入第 " + ch.no + " 章《.+》——$");
    let removedLegacy = false;
    for (let i = msgs.length - 1; i >= 0; i -= 1) {
      if (msgs[i] && msgs[i].role === "system" && legacyMarker.test(msgs[i].text)) {
        msgs.splice(i, 1);
        removedLegacy = true;
      }
    }
    // 进入带 openingLine 的章节时，清掉旧版自动写入的静态欢迎语，避免与开场白语义重复。
    const character = this.character(ch.charId);
    if (ch.openingLine && character && character.greeting) {
      for (let i = msgs.length - 1; i >= 0; i -= 1) {
        if (msgs[i] && msgs[i].role === "char" && !msgs[i].opening && msgs[i].text === character.greeting) {
          msgs.splice(i, 1);
          removedLegacy = true;
        }
      }
    }
    if (this.state.chatSuggestions && this.state.chatSuggestions[ch.charId]
      && this.state.chatSuggestions[ch.charId].chapterId !== ch.id) {
      delete this.state.chatSuggestions[ch.charId];
      removedLegacy = true;
    }
    const hasStage = msgs.some(m => m.role === "stage" && m.chapterId === ch.id);
    const hasOpening = msgs.some(m => m.chapterId === ch.id && m.opening === true);
    let added = removedLegacy;
    const now = Date.now();
    if (!hasStage) {
      msgs.push({
        role: "stage",
        text: ch.scene || "",
        chapterId: ch.id,
        no: ch.no,
        title: ch.title,
        ts: now
      });
      added = true;
    }
    if (!hasOpening && ch.openingLine) {
      msgs.push({
        role: "char",
        text: ch.id === "lin-2" && this.state.story["lin-1"]?.decisions.includes("borrow_umbrella")
          ? ch.openingLine + " 上次借的伞还好用吗？不用急着还。"
          : ch.openingLine,
        chapterId: ch.id,
        opening: true,
        ts: now + 1
      });
      added = true;
    }
    if (added) this.save();
    return added;
  },

  progress(chapterId) {
    return this.state.chapterProgress[chapterId] || (this.state.chapterProgress[chapterId] = {
      readSeconds: 0,
      validTurns: 0,
      validTexts: [],
      goalMet: false,
      eligible: false
    });
  },

  addReadSecond(chapterId) {
    const progress = this.progress(chapterId);
    progress.readSeconds = Math.min(3600, progress.readSeconds + 1);
    if (progress.readSeconds % 5 === 0) this.save();
    return progress.readSeconds;
  },

  recordChapterTurn(ch, text) {
    const progress = this.progress(ch.id);
    if (Validation.isValidTurn(text, progress.validTexts)) {
      progress.validTexts.push(String(text).trim());
      progress.validTurns = progress.validTexts.length;
    }
    progress.goalMet = (["lin-1", "lin-2", "lin-3"].includes(ch.id))
      ? Boolean(this.state.story[ch.id]?.completed)
      : Validation.goalMet(ch, progress.validTexts);
    this.save();
    return progress;
  },

  markChapterEligible(ch, result) {
    const progress = this.progress(ch.id);
    Object.assign(progress, result, { eligible: true, completedAt: Date.now() });
    if (!this.state.completed[ch.id]) {
      this.state.completed[ch.id] = true;
      this.track("chapter_complete", { chapterId: ch.id, charId: ch.charId, valid: true });
    }
    this.save();
  },

  previousChapter(ch) {
    return this.chapters(ch.charId).find(item => item.no === ch.no - 1) || null;
  },

  dailyQuotaLimit() {
    const cfg = typeof RuntimeConfig !== "undefined" && RuntimeConfig.values ? RuntimeConfig.values : {};
    const raw = this.isMember() ? cfg.memberDailyRequestLimit : cfg.freeDailyRequestLimit;
    const configured = Number(raw);
    return Number.isInteger(configured) && configured > 0 ? configured : (this.isMember() ? 80 : 10);
  },
  quotaInfo() {
    const limit = this.dailyQuotaLimit();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    const saved = this.state.dailyQuota && this.state.dailyQuota.day === today ? this.state.dailyQuota : { day: today, used: 0 };
    const used = Math.max(0, Number(saved.used) || 0);
    return {
      day: today,
      used,
      limit,
      remaining: Math.max(0, limit - used),
      isMember: this.isMember()
    };
  },
  updateQuota(quota) {
    if (!quota || typeof quota !== "object") return;
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    this.state.dailyQuota = {
      day: today,
      used: Math.max(0, Number(quota.used) || 0),
      limit: Math.max(1, Number(quota.limit) || this.dailyQuotaLimit())
    };
    this.save();
  },
  markQuotaExhausted() {
    const limit = this.dailyQuotaLimit();
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
    this.state.dailyQuota = { day: today, used: limit, limit };
    this.save();
  },

  // ---- 聊天与记忆 ----
  memoryCategoryLabels: {
    identity: "称呼与身份",
    preference: "喜好与习惯",
    life: "生活近况",
    important_date: "纪念日与日期",
    manual: "手动备注"
  },
  memoryCategoryLabel(category) {
    return this.memoryCategoryLabels[category] || "手动备注";
  },
  chat(charId) { return this.state.chats[charId] || (this.state.chats[charId] = []); },
  addMessage(charId, role, text, chapterId = this.state.currentChapter[charId] || "", opening = false) { this.chat(charId).push({ role, text, chapterId, opening, ts: Date.now() }); this.save(); },
  suggestionKey(text) { return String(text || "").trim().toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, ""); },
  chapterSuggestions(charId, chapter) {
    const sent = new Set(this.chat(charId).filter(m => m.role === "user").map(m => this.suggestionKey(m.text)).filter(Boolean));
    const fallback = ["我想继续这幕的剧情", "你还记得刚才说的吗？", "接下来会发生什么？"];
    const base = (chapter && Array.isArray(chapter.suggestedReplies) ? chapter.suggestedReplies : [])
      .concat(fallback)
      .map(item => String(item || "").trim())
      .filter(Boolean);
    const seen = new Set();
    const output = [];
    for (const item of base) {
      const key = this.suggestionKey(item);
      if (!key || seen.has(key) || sent.has(key)) continue;
      seen.add(key);
      output.push(item.slice(0, 30));
      if (output.length >= 3) break;
    }
    return output;
  },
  chatSuggestionState(charId, chapterId) {
    const entry = this.state.chatSuggestions && this.state.chatSuggestions[charId];
    if (!entry || entry.chapterId !== chapterId) return { pending: false, replies: [] };
    if (entry.afterCount !== this.chat(charId).length) return { pending: false, replies: [] };
    return {
      pending: Boolean(entry.pending),
      replies: Array.isArray(entry.replies) ? entry.replies.slice(0, 3) : []
    };
  },
  setChatSuggestionsPending(charId, chapterId) {
    if (!this.state.chatSuggestions) this.state.chatSuggestions = {};
    this.state.chatSuggestions[charId] = {
      chapterId,
      replies: [],
      pending: true,
      afterCount: this.chat(charId).length
    };
    this.save();
  },
  setChatSuggestions(charId, chapterId, replies = []) {
    if (!this.state.chatSuggestions) this.state.chatSuggestions = {};
    const seen = new Set();
    const clean = [];
    for (const item of Array.isArray(replies) ? replies : []) {
      const text = String(item || "").trim().slice(0, 30);
      const key = this.suggestionKey(text);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      clean.push(text);
      if (clean.length >= 3) break;
    }
    this.state.chatSuggestions[charId] = {
      chapterId,
      replies: clean,
      pending: false,
      afterCount: this.chat(charId).length
    };
    this.save();
  },
  clearChatSuggestions(charId) {
    if (this.state.chatSuggestions && this.state.chatSuggestions[charId]) {
      delete this.state.chatSuggestions[charId];
      this.save();
    }
  },
  isFoldDismissed(chapterId) {
    return Boolean(this.state.foldDismissed && this.state.foldDismissed[chapterId]);
  },
  dismissChapterFold(chapterId) {
    if (!this.state.foldDismissed) this.state.foldDismissed = {};
    this.state.foldDismissed[chapterId] = true;
    this.save();
  },
  markChatRead(charId) {
    if (!charId) return;
    this.state.lastReadTs[charId] = Date.now();
    this.save();
  },
  recentConversations() {
    const ids = new Set([
      ...Object.keys(this.state.chats || {}),
      ...Object.keys(this.state.currentChapter || {})
    ]);
    const list = [];
    ids.forEach(charId => {
      const c = this.character(charId);
      if (!c) return;
      const msgs = (this.state.chats && this.state.chats[charId]) || [];
      const curChId = this.state.currentChapter && this.state.currentChapter[charId];
      if (!msgs.length && !curChId) return;
      const lastMsg = msgs.length ? msgs[msgs.length - 1] : null;
      const lastTs = lastMsg ? (lastMsg.ts || 0) : 0;
      const chs = this.chapters(charId);
      const completedCount = chs.filter(ch => this.state.completed[ch.id]).length;
      const curCh = curChId ? this.chapter(curChId) : null;
      const lastRead = (this.state.lastReadTs && this.state.lastReadTs[charId]) || 0;
      const unread = Boolean(lastMsg && lastMsg.role !== "user" && lastTs > lastRead);
      list.push({
        character: c,
        lastMsg,
        lastTs,
        msgCount: msgs.length,
        currentChapter: curCh,
        completedCount,
        totalChapters: chs.length,
        unread,
        isPrivate: this.isPrivateCharacter(c)
      });
    });
    return list.sort((a, b) => b.lastTs - a.lastTs);
  },
  rawMemories(charId) { return this.state.memories[charId] || (this.state.memories[charId] = []); },
  memories(charId) { return this.rawMemories(charId).filter(m => !m.deletedAt); },
  memoryState(charId) {
    if (!this.state.memoryState) this.state.memoryState = {};
    if (!this.state.memoryState[charId]) {
      this.state.memoryState[charId] = { coreProfile: null, episodicEvents: [], rollingSummary: null };
    }
    return this.state.memoryState[charId];
  },
  memoryCore(charId) { return this.memoryState(charId).coreProfile; },
  memoryEpisodic(charId) { return this.memoryState(charId).episodicEvents || []; },
  rollingSummaryText(charId) {
    const summary = this.memoryState(charId).rollingSummary;
    return summary && summary.summaryText ? summary.summaryText : "";
  },
  freeMemorySlots() {
    const raw = typeof RuntimeConfig !== "undefined" && RuntimeConfig.values ? RuntimeConfig.values.freeMemorySlots : undefined;
    const configured = Number(raw);
    return Number.isInteger(configured) && configured > 0 ? configured : SEED.pricing.freeMemorySlots;
  },
  memberMemorySlots() {
    const raw = typeof RuntimeConfig !== "undefined" && RuntimeConfig.values ? RuntimeConfig.values.memberMemorySlots : undefined;
    const configured = Number(raw);
    return Number.isInteger(configured) && configured > 0 ? configured : SEED.pricing.memberMemorySlots;
  },
  memorySlots() { return this.isMember() ? this.memberMemorySlots() : this.freeMemorySlots(); },
  inferMemoryCategory(text, fallback = "manual") {
    const s = String(text || "");
    if (/^(我叫|我是)/.test(s)) return "identity";
    if (/^我(?:很|最|超)?喜欢|^我(?:不喜欢|讨厌|怕)/.test(s)) return "preference";
    if (/^我的生日是/.test(s)) return "important_date";
    if (/^我在.*(?:工作|上班|读书|上学)/.test(s)) return "life";
    return fallback;
  },
  addMemory(charId, text, source = "manual", categoryOverride = null) {
    const rawList = this.rawMemories(charId);
    const active = rawList.filter(m => !m.deletedAt);
    const cleanText = String(text || "").trim().slice(0, 80);
    if (!cleanText || active.some(m => m.text === cleanText)) return null;
    const category = categoryOverride && this.memoryCategoryLabels[categoryOverride]
      ? categoryOverride
      : (source === "manual" ? "manual" : this.inferMemoryCategory(cleanText, "life"));
    const now = Date.now();
    const entry = {
      id: "m" + now + Math.random().toString(36).slice(2, 6),
      charId,
      text: cleanText,
      summary: cleanText,
      category,
      source,
      eventType: category === "preference" ? "preference" : category === "important_date" ? "festival" : category === "life" ? "shared_event" : "manual",
      importance: category === "important_date" ? 0.8 : 0.6,
      isMilestone: category === "important_date",
      status: "active",
      supersedesId: null,
      deletedBy: null,
      lastRecalledAt: null,
      createdAt: now,
      updatedAt: now,
      deletedAt: null,
      ts: now
    };
    rawList.push(entry);
    const state = this.memoryState(charId);
    state.episodicEvents = (state.episodicEvents || []).concat([Object.assign({}, entry, { chapterId: null })]);
    const nextActive = rawList.filter(m => !m.deletedAt);
    while (nextActive.length > this.memorySlots()) {
      const oldest = nextActive.shift();
      oldest.deletedAt = now;
      oldest.updatedAt = now;
      oldest.status = "deleted";
      oldest.deletedBy = "system";
      const mirrored = state.episodicEvents.find(item => item.id === oldest.id);
      if (mirrored) { mirrored.status = "deleted"; mirrored.deletedBy = "system"; mirrored.deletedAt = now; }
    }
    this.save();
    this.track("memory_add", { charId, category, source });
    return entry;
  },
  updateMemory(charId, id, patch = {}) {
    const found = this.rawMemories(charId).find(m => m.id === id && !m.deletedAt);
    if (!found) return null;
    if (patch.text !== undefined) {
      const nextText = String(patch.text || "").trim().slice(0, 80);
      if (!nextText) return null;
      found.text = nextText;
      found.summary = nextText;
    }
    if (patch.category && this.memoryCategoryLabels[patch.category]) {
      found.category = patch.category;
    }
    // 用户手动编辑后，来源锁定为 manual，服务端自动抽取不会再覆盖。
    found.source = "manual";
    found.updatedAt = Date.now();
    found.ts = found.updatedAt;
    const mirrored = (this.memoryState(charId).episodicEvents || []).find(item => item.id === id);
    if (mirrored) {
      Object.assign(mirrored, {
        text: found.text,
        summary: found.summary || found.text,
        category: found.category,
        source: "manual",
        updatedAt: found.updatedAt
      });
    }
    this.save();
    this.track("memory_edit", { charId, category: found.category || "manual" });
    return found;
  },
  deleteMemory(charId, id) {
    const found = this.rawMemories(charId).find(m => m.id === id && !m.deletedAt);
    if (!found) return null;
    const now = Date.now();
    found.deletedAt = now;
    found.updatedAt = now;
    found.status = "deleted";
    found.deletedBy = "user";
    const mirrored = (this.memoryState(charId).episodicEvents || []).find(item => item.id === id);
    if (mirrored) {
      mirrored.status = "deleted";
      mirrored.deletedBy = "user";
      mirrored.deletedAt = now;
      mirrored.updatedAt = now;
    }
    this.save();
    this.track("memory_delete", { charId, category: found.category || "manual" });
    return found;
  },
  applyServerMemoryState(charId, body = {}) {
    if (!this.state.memoryState) this.state.memoryState = {};
    const episodicEvents = Array.isArray(body.episodicEvents) ? body.episodicEvents : [];
    this.state.memoryState[charId] = {
      coreProfile: body.coreProfile || null,
      episodicEvents,
      rollingSummary: body.rollingSummary || null
    };
    const active = episodicEvents.filter(item => item && item.status === "active" && item.deletedBy !== "user")
      .map(item => Object.assign({}, item, {
        text: item.summary || item.text,
        ts: item.updatedAt || item.createdAt || Date.now()
      }));
    this.state.memories[charId] = active;
    this.save();
  },
  replaceServerMemories(charId, serverList = [], state = null) {
    if (state && typeof state === "object") {
      this.applyServerMemoryState(charId, state);
      return;
    }
    this.state.memories[charId] = (Array.isArray(serverList) ? serverList : [])
      .filter(item => item && !item.deletedAt)
      .map(item => Object.assign({}, item, { ts: item.updatedAt || item.createdAt || Date.now() }));
    this.save();
  },
  replaceAllServerMemories(byChar = {}, states = {}) {
    if (!byChar || typeof byChar !== "object") return;
    Object.entries(byChar).forEach(([charId, list]) => {
      this.state.memories[charId] = (Array.isArray(list) ? list : [])
        .filter(item => item && !item.deletedAt)
        .map(item => Object.assign({}, item, { ts: item.updatedAt || item.createdAt || Date.now() }));
    });
    if (states && typeof states === "object") {
      Object.entries(states).forEach(([charId, state]) => {
        if (!state || typeof state !== "object") return;
        this.state.memoryState[charId] = {
          coreProfile: state.coreProfile || null,
          episodicEvents: Array.isArray(state.episodicEvents) ? state.episodicEvents : [],
          rollingSummary: state.rollingSummary || null
        };
      });
    }
    this.save();
  },

  // ---- 创作者 ----
  creatorEarnings(creatorId) {
    const sp = SEED.pricing.split;
    let chapterCoins = 0, supportCoins = 0, unlocks = 0, supporters = 0;
    this.state.events.forEach(e => {
      if (e.creatorId !== creatorId) return;
      if (e.type === "unlock") { chapterCoins += e.coins; unlocks++; }
      if (e.type === "support") { supportCoins += e.coins; supporters++; }
    });
    const share = chapterCoins * sp.chapter + supportCoins * sp.support;
    return { chapterCoins, supportCoins, unlocks, supporters, share, rmb: share / 10 }; // 10 金币 = 1 元
  },

  parseGoal(prompt, rawKeywords) {
    const cleanPrompt = String(prompt || "").trim().slice(0, 80) || "与角色完成本章有效互动";
    const list = Array.isArray(rawKeywords) ? rawKeywords : String(rawKeywords || "").split(/[,，、\n]/);
    const keywords = [];
    list.forEach(item => {
      const value = String(item || "").trim().slice(0, 24);
      if (value && !keywords.includes(value) && keywords.length < 20) keywords.push(value);
    });
    if (!keywords.length) keywords.push("你好", "继续", "一起");
    return { prompt: cleanPrompt, keywords };
  },

  applyServerCompletions(completions = {}) {
    if (!completions || typeof completions !== "object") return;
    let changed = false;
    Object.entries(completions).forEach(([chapterId, item]) => {
      if (!item || !item.eligible) return;
      const progress = this.progress(chapterId);
      Object.assign(progress, {
        eligible: true,
        readMet: Boolean(item.readMet),
        goalMet: Boolean(item.goalMet),
        validTurns: Math.max(progress.validTurns || 0, Number(item.validTurns) || 0),
        readSeconds: Math.max(progress.readSeconds || 0, Number(item.readSeconds) || 0),
        completedAt: item.completedAt || progress.completedAt || Date.now()
      });
      if (!this.state.completed[chapterId]) {
        this.state.completed[chapterId] = true;
      }
      changed = true;
    });
    if (changed) this.save();
  },

  applyCreator(penName, bio) {
    const cleanName = String(penName || "").trim().slice(0, 20);
    const cleanBio = String(bio || "").trim().slice(0, 80);
    if (!cleanName) return false;
    this.state.creatorProfile = {
      status: "pending",
      creatorId: this.state.creatorProfile.creatorId || "",
      penName: cleanName,
      bio: cleanBio,
      appliedAt: Date.now()
    };
    this.track("creator_apply", { action: cleanName });
    return true;
  },
  approveCreator(creatorId = "") {
    const chosenId = creatorId || (SEED.creators[0] && SEED.creators[0].id) || "c_approved";
    const cr = this.creator(chosenId);
    this.state.creatorProfile = Object.assign({}, this.state.creatorProfile, {
      status: "approved",
      creatorId: chosenId,
      penName: this.state.creatorProfile.penName || (cr ? cr.name : "认证创作者")
    });
    this.save();
  },
  resetCreatorRole() {
    this.state.creatorProfile = { status: "none", creatorId: "", penName: "", bio: "", appliedAt: 0 };
    this.save();
  },
  uid() {
    return String(this.state.clientId || "GUEST").slice(-6).toUpperCase();
  },
  addCharacter(c) {
    const visibility = c.visibility === "public" && this.state.creatorProfile.status === "approved" ? "public" : "private";
    const normalized = Object.assign({}, c, { visibility });
    this.state.customCharacters.push(normalized);
    this.track("creator_publish_character", { charId: normalized.id, action: visibility });
    return normalized;
  },
  addChapter(ch) {
    const normalized = Object.assign({}, ch, { goal: this.parseGoal(ch.goal && ch.goal.prompt, ch.goal && ch.goal.keywords) });
    this.state.customChapters.push(normalized);
    this.track("creator_publish_chapter", { chapterId: normalized.id });
    return normalized;
  }
};
