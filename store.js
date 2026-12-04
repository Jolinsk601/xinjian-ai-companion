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
      supports: {},          // creatorId: until timestamp
      chats: {},             // charId: [{role, text, ts}]
      demoTurns: {},         // charId: completed local demo turns
      memories: {},          // charId: [{id, text, ts}]
      currentChapter: {},    // charId: chapterId
      customCharacters: [],  // 创作者后台新建的角色
      customChapters: [],
      events: [],            // {type, ts, ...}
      clientId: "client_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 10),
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
      this.state.chapterProgress = this.state.chapterProgress || {};
      this.state.clientId = this.state.clientId || this.defaults().clientId;
      this.state.customChapters = (this.state.customChapters || []).map(ch => Object.assign({}, ch, {
        goal: this.parseGoal(ch.goal && ch.goal.prompt, ch.goal && ch.goal.keywords)
      }));
    } catch (e) {
      this.state = this.defaults();
    }
    this.state.session = { start: Date.now(), reminded: false };
    this.save();
    this.track("visit");
  },

  save() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(this.state)); } catch (e) { /* 存储满或被禁用时忽略 */ }
  },

  reset() { localStorage.removeItem(STORE_KEY); this.load(); },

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
  character(id) { return this.characters().find(c => c.id === id); },
  chapters(charId) {
    return SEED.chapters.concat(this.state.customChapters).filter(c => c.charId === charId).sort((a, b) => a.no - b.no);
  },
  chapter(id) { return SEED.chapters.concat(this.state.customChapters).find(c => c.id === id); },

  // ---- 会员与钱包 ----
  isMember() { return this.state.sub.active && this.state.sub.until > Date.now(); },
  isSupporting(creatorId) { return (this.state.supports[creatorId] || 0) > Date.now(); },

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

  spend(coins) {
    if (this.state.coins < coins) return false;
    this.state.coins -= coins; this.save(); return true;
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
    progress.goalMet = Validation.goalMet(ch, progress.validTexts);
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

  demoLimit() {
    const raw = typeof RuntimeConfig !== "undefined" && RuntimeConfig.values ? RuntimeConfig.values.demoTurnsPerCharacter : undefined;
    const configured = Number(raw);
    return Number.isInteger(configured) && configured >= 0 ? configured : 5;
  },
  demoUsed(charId) { return this.state.demoTurns[charId] || 0; },
  demoRemaining(charId) { return Math.max(0, this.demoLimit() - this.demoUsed(charId)); },
  completeDemoTurn(charId) {
    const limit = this.demoLimit();
    this.state.demoTurns[charId] = Math.min(limit, this.demoUsed(charId) + 1);
    this.save();
  },

  // ---- 聊天与记忆 ----
  chat(charId) { return this.state.chats[charId] || (this.state.chats[charId] = []); },
  addMessage(charId, role, text) { this.chat(charId).push({ role, text, ts: Date.now() }); this.save(); },
  memories(charId) { return this.state.memories[charId] || (this.state.memories[charId] = []); },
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
  addMemory(charId, text, source = "manual") {
    const list = this.memories(charId);
    if (list.some(m => m.text === text)) return false;
    const category = source === "manual" ? "manual" : this.inferMemoryCategory(text, "life");
    list.push({ id: "m" + Date.now() + Math.random().toString(36).slice(2, 6), text, category, source, ts: Date.now() });
    while (list.length > this.memorySlots()) list.shift(); // 超出容量时遗忘最早的
    this.save();
    this.track("memory_add", { charId, category, source });
    return true;
  },
  deleteMemory(charId, id) {
    const list = this.memories(charId);
    const removed = list.find(m => m.id === id);
    this.state.memories[charId] = list.filter(m => m.id !== id);
    this.save();
    if (removed) this.track("memory_delete", { charId, category: removed.category || "manual" });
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

  addCharacter(c) { this.state.customCharacters.push(c); this.track("creator_publish_character", { charId: c.id }); },
  addChapter(ch) {
    const normalized = Object.assign({}, ch, { goal: this.parseGoal(ch.goal && ch.goal.prompt, ch.goal && ch.goal.keywords) });
    this.state.customChapters.push(normalized);
    this.track("creator_publish_chapter", { chapterId: normalized.id });
    return normalized;
  }
};
