import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const root = new URL("../", import.meta.url);

async function createPrototype() {
  const storage = new Map();
  const session = new Map();
  const context = vm.createContext({
    console,
    Date,
    Math,
    URLSearchParams,
    localStorage: {
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, String(value)); },
      removeItem(key) { storage.delete(key); }
    },
    sessionStorage: {
      getItem(key) { return session.get(key) ?? null; },
      setItem(key, value) { session.set(key, String(value)); },
      removeItem(key) { session.delete(key); }
    },
    setTimeout(callback) { callback(); return 0; },
    fetch: async () => { throw new Error("unexpected fetch"); }
  });
  context.window = context;

  for (const file of ["data.js", "config.js", "valid.js", "store.js", "ai.js", "views.js"]) {
    const source = await readFile(new URL(file, root), "utf8");
    vm.runInContext(source, context, { filename: file });
  }
  vm.runInContext("Store.load()", context);
  return context;
}

test("static greetings never carry a model-reply badge, including old saved greetings", async () => {
  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      const first = Views.chat(["lin"]);
      const opening = Store.chat("lin")[0].opening;
      Store.chat("lin")[0].opening = false;
      const migrated = Views.chat(["lin"]);
      const restored = Store.chat("lin")[0].opening;
      Store.addMessage("lin", "char", "这是模型刚刚生成的回复");
      const model = Views.chat(["lin"]);
      return { first, migrated, model, opening, restored };
    })()
  `, context);
  assert.equal(result.opening, true);
  assert.equal(result.restored, true);
  assert.doesNotMatch(result.first, /模型回复/);
  assert.doesNotMatch(result.migrated, /模型回复/);
  assert.match(result.model, /模型回复/);
});

test("chapter entry renders the stage card and openingLine instead of the legacy static greeting", async () => {
  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      const chapter = Store.chapter("lin-1");
      Store.startChapter(chapter);
      Store.addMessage("lin", "system", "—— 进入第 1 章《雨夜的第一杯》——");
      const html = Views.chat(["lin"]);
      const msgs = Store.chat("lin");
      return {
        html,
        greetings: msgs.filter(message => message.role === "char" && message.text === Store.character("lin").greeting).length,
        stageCount: msgs.filter(message => message.role === "stage" && message.chapterId === "lin-1").length,
        openingCount: msgs.filter(message => message.chapterId === "lin-1" && message.opening === true).length,
        legacyMarkers: msgs.filter(message => message.role === "system" && message.text === "—— 进入第 1 章《雨夜的第一杯》——").length
      };
    })()
  `, context);

  assert.equal(result.greetings, 0);
  assert.equal(result.stageCount, 1);
  assert.equal(result.openingCount, 1);
  assert.equal(result.legacyMarkers, 0);
  assert.match(result.html, /data-act="go-back"/);
  assert.match(result.html, /stage-card/);
  assert.equal(result.html.includes("欢迎回来。外面下雨了吧？"), false);
});

test("Lin chapter progress rejects repeats and does not treat text alone as a story event", async () => {
  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      const chapter = Store.chapter("lin-1");
      Store.recordChapterTurn(chapter, "嗯");
      Store.recordChapterTurn(chapter, "我今天有点累");
      Store.recordChapterTurn(chapter, "我今天有点累");
      Store.recordChapterTurn(chapter, "我想喝一杯拿铁");
      return Store.progress(chapter.id);
    })()
  `, context);
  assert.equal(result.validTurns, 2);
  assert.equal(result.goalMet, false);
});

test("AI.reply calls hosted /api/chat without apiKey and falls back to labeled demo when service is unavailable", async () => {
  const context = await createPrototype();
  let sentBody = null;
  context.fetch = async (url, opts) => {
    assert.equal(url, "/api/chat");
    sentBody = JSON.parse(opts.body);
    return { ok: false, status: 503, async json() { return { error: "ai_service_unavailable" }; } };
  };
  const result = await vm.runInContext(`
    (async () => {
      const character = Store.character("lin");
      const r = await AI.reply(character, [], "你好");
      const msgHtml = Views.msgHtml({ role: r.fallback ? "fallback" : "char", text: r.text });
      return { r, msgHtml };
    })()
  `, context);

  assert.equal("apiKey" in sentBody, false);
  assert.equal("provider" in sentBody, false);
  assert.equal("isMember" in sentBody, false);
  assert.equal(sentBody.messages.some(message => message.role === "system"), false);
  assert.equal(result.r.fallback, true);
  assert.equal(result.r.source, "demo");
  assert.match(result.msgHtml, /演示回复（模型服务暂不可用兜底）/);
});

test("legacy API keys are removed from persistent local settings", async () => {
  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      const state = Store.defaults();
      state.settings.apiKey = "sk-legacy-secret";
      state.settings.baseUrl = "https://example.com";
      state.settings.model = "legacy-model";
      localStorage.setItem("xinjian_mvp_v1", JSON.stringify(state));
      Store.load();
      return Store.state.settings;
    })()
  `, context);

  assert.equal("apiKey" in result, false);
  assert.equal("baseUrl" in result, false);
  assert.equal("model" in result, false);
});

test("cancelling renewal preserves membership until its expiry", async () => {
  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      Store.subscribe();
      const until = Store.state.sub.until;
      Store.cancelSubscription();
      return {
        isMember: Store.isMember(),
        untilUnchanged: Store.state.sub.until === until,
        autoRenew: Store.state.sub.autoRenew,
        wallet: Views.wallet()
      };
    })()
  `, context);

  assert.equal(result.isMember, true);
  assert.equal(result.untilUnchanged, true);
  assert.equal(result.autoRenew, false);
  assert.match(result.wallet, /已取消自动续费，当期权益保留至/);
});

test("dashboard aggregates real tokens across deepseek, openai and siliconflow while ignoring demo", async () => {
  const context = await createPrototype();
  const html = vm.runInContext(`
    (() => {
      Store.track("message", { charId: "lin", source: "deepseek", model: "deepseek-chat", tokens: 120 });
      Store.track("message", { charId: "lin", source: "openai", model: "gpt-4.1-mini", tokens: 80 });
      Store.track("message", { charId: "lin", source: "siliconflow", model: "deepseek-ai/DeepSeek-V3", tokens: 55 });
      Store.track("message", { charId: "lin", source: "demo", model: "demo", tokens: 999 });
      Store.track("message", { charId: "lin", source: "crisis" });
      return Views.dashboard();
    })()
  `, context);

  assert.match(html, /<div class="v">255<\/div><div class="k">真实模型实际消耗 tokens<\/div>/);
});

test("settings page removes BYOK entry and displays hosted AI quota", async () => {
  const context = await createPrototype();
  const html = vm.runInContext(`Views.settings()`, context);
  assert.doesNotMatch(html, /真实 AI 连接/);
  assert.doesNotMatch(html, /请输入你自己的 API Key/);
  assert.match(html, /当前权益与对话额度/);
  assert.doesNotMatch(html, /估算推理成本/);
});

test("daily quota and memory slots follow RuntimeConfig values", async () => {
  const context = await createPrototype();
  const result = await vm.runInContext(`
    (async () => {
      RuntimeConfig.values.freeDailyRequestLimit = 7;
      RuntimeConfig.values.memberDailyRequestLimit = 60;
      RuntimeConfig.values.freeMemorySlots = 4;
      RuntimeConfig.values.memberMemorySlots = 18;
      const freeQuota = Store.quotaInfo();
      for (let index = 0; index < 6; index += 1) Store.addMemory("lin", "记忆条目" + index);
      const freeCount = Store.memories("lin").length;
      const memoryHtml = Views.memory(["lin"]);
      const chatHtml = Views.chat(["lin"]);
      Store.subscribe();
      const memberQuota = Store.quotaInfo();
      return {
        freeQuota,
        memberQuota,
        freeCount,
        memberSlots: Store.memorySlots(),
        memoryHtml,
        chatHtml
      };
    })()
  `, context);

  assert.equal(result.freeQuota.limit, 7);
  assert.equal(result.memberQuota.limit, 60);
  assert.equal(result.freeCount, 4);
  assert.equal(result.memberSlots, 18);
  assert.match(result.memoryHtml, /情景回忆容量：4\/4（核心画像常驻不占名额），开通会员可扩容到 18 条/);
  assert.match(result.chatHtml, /今日剩余 7\/7 条/);
});

test("creator studio exposes custom chapter goal inputs and normalizes local custom goals", async () => {
  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      const studioHtml = Views.studio([], {});
      const chapter = Store.addChapter({
        id: "u1-2",
        charId: "lin",
        no: 4,
        title: "雨停之后",
        price: 20,
        summary: "雨停后送别",
        goal: Store.parseGoal("回应林晏借伞的提议", "借伞，不用了, 一起走"),
        scenes: [{ who: "char", text: "伞给你。" }]
      });
      Store.recordChapterTurn(chapter, "那我们一起走吧");
      Store.applyServerCompletions({
        "u1-2": { eligible: true, readMet: true, goalMet: true, validTurns: 1, readSeconds: 45, completedAt: 12345 }
      });
      return {
        studioHtml,
        goal: chapter.goal,
        goalMet: Store.progress("u1-2").goalMet,
        completed: Store.state.completed["u1-2"]
      };
    })()
  `, context);

  assert.match(result.studioHtml, /name="goalPrompt"/);
  assert.match(result.studioHtml, /name="goalKeywords"/);
  assert.deepEqual(JSON.parse(JSON.stringify(result.goal)), { prompt: "回应林晏借伞的提议", keywords: ["借伞", "不用了", "一起走"] });
  assert.equal(result.goalMet, true);
  assert.equal(result.completed, true);
});

test("enriched seed chapters, multi-memory extraction, next-chapter shortcut and hidden admin entry work", async () => {
  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      const minChars = Math.min(...SEED.chapters.map(ch => ch.scenes.map(s => s.text).join("").length));
      const extracted = AI.extractMemories("我叫阿雪，我超喜欢喝燕麦拿铁，今天加班好累");
      const ch1 = Store.chapter("lin-1");
      Store.startChapter(ch1);
      Store.markChapterEligible(ch1, { eligible: true, readMet: true, goalMet: true, validTurns: 1, readSeconds: 45 });
      const chatHtml = Views.chat(["lin"]);
      const userDashboardHtml = Views.dashboard();
      return { minChars, extracted, chatHtml, userDashboardHtml };
    })()
  `, context);

  assert.equal(result.minChars >= 50, true, "shorter scenes avoid forcing actions before users choose");
  assert.deepEqual(JSON.parse(JSON.stringify(result.extracted)), ["我叫阿雪", "我超喜欢喝燕麦拿铁"]);
  assert.doesNotMatch(result.chatHtml, /本章已达标/);
  assert.match(result.chatHtml, /fold-card/);
  assert.match(result.chatHtml, /结束这次来店，下次再见/);
  assert.doesNotMatch(result.userDashboardHtml, /#\/admin|全局内测验证看板/);
});

test("3-tab IA: messages tab, personal center me(), beta wallet, and creator role isolation work", async () => {
  const indexHtml = await readFile(new URL("index.html", root), "utf8");
  assert.match(indexHtml, /data-tab="home">发现<\/a>/);
  assert.match(indexHtml, /data-tab="messages">消息<\/a>/);
  assert.match(indexHtml, /data-tab="me">我的<\/a>/);
  assert.doesNotMatch(indexHtml, /data-tab="wallet"/);
  assert.doesNotMatch(indexHtml, /data-tab="studio"/);

  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      const emptyMsgHtml = Views.messages();
      Store.addMessage("lin", "char", "今晚雨很大，进来坐会吧。");
      const activeMsgHtml = Views.messages();
      Store.markChatRead("lin");
      const afterReadList = Store.recentConversations();

      const meHtml = Views.me();
      const walletHtml = Views.wallet();
      const claimed = Store.claimDailyBetaCoins(50);
      const redeemed = Store.redeemBetaCode("XINJIAN2026");

      const privateChar = Store.addCharacter({
        id: "u_priv_1",
        name: "私密测试",
        creatorId: "local_private",
        tagline: "仅自己可见",
        tags: ["测试"],
        persona: "温柔",
        greeting: "你好",
        visibility: "public",
        color: ["#111", "#222"]
      });
      const inPublicBefore = Store.publicCharacters().some(c => c.id === "u_priv_1");
      const normalStudioHtml = Views.studio();

      Store.approveCreator("cr1");
      const approvedStudioHtml = Views.studio();

      return {
        emptyMsgHtml,
        activeMsgHtml,
        unreadAfterRead: afterReadList[0] ? afterReadList[0].unread : null,
        meHtml,
        walletHtml,
        claimed,
        redeemed,
        privateVis: privateChar.visibility,
        inPublicBefore,
        normalStudioHtml,
        approvedStudioHtml
      };
    })()
  `, context);

  assert.match(result.emptyMsgHtml, /去「发现」看看/);
  assert.match(result.activeMsgHtml, /林晏/);
  assert.match(result.activeMsgHtml, /今晚雨很大，进来坐会吧。/);
  assert.equal(result.unreadAfterRead, false);

  assert.match(result.meHtml, /钱包与会员/);
  assert.match(result.meHtml, /创作者中心/);
  assert.match(result.meHtml, /UID:/);

  assert.match(result.walletHtml, /领取今日内测体验币/);
  assert.match(result.walletHtml, /内测意向统计/);
  assert.equal(result.claimed, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.redeemed)), { ok: true, coins: 100 });

  assert.equal(result.privateVis, "private");
  assert.equal(result.inPublicBefore, false);
  assert.doesNotMatch(result.normalStudioHtml, /切换创作者账号（演示用）/);
  assert.match(result.normalStudioHtml, /申请成为创作者/);
  assert.match(result.approvedStudioHtml, /我的分成收入/);
});

test("chat back button returns to the latest parent page and memory returns to discover", async () => {
  const context = await createPrototype();
  const elements = new Map();
  function element() {
    return {
      classList: { contains() { return false; }, add() {}, remove() {}, toggle() {} },
      style: {},
      innerHTML: "",
      textContent: ""
    };
  }
  context.document = {
    querySelector(selector) {
      if (!elements.has(selector)) elements.set(selector, element());
      return elements.get(selector);
    },
    querySelectorAll() { return []; }
  };
  context.location = { hash: "#/" };
  context.scrollTo = () => {};
  const appSource = await readFile(new URL("app.js", root), "utf8");
  const indexHtml = await readFile(new URL("index.html", root), "utf8");
  assert.doesNotMatch(appSource, /history\.back/);
  assert.match(appSource, /location\.hash = this\.chatReturnHash \|\| "#\/"/);
  assert.doesNotMatch(indexHtml, /\?v=8\b/);
  assert.match(indexHtml, /styles\.css\?v=14/);
  assert.match(indexHtml, /app\.js\?v=14/);

  vm.runInContext(appSource.replace(/\nApp\.start\(\);\s*$/, "\n"), context, { filename: "app.js" });
  vm.runInContext("Store.state.ageOk = true;", context);

  const memoryHtml = vm.runInContext(`Views.memory(["lin"])`, context);
  assert.match(memoryHtml, /<a class="back-link" href="#\/">← 返回发现<\/a>/);
  assert.doesNotMatch(memoryHtml, /返回聊天/);

  function visit(hash) {
    context.location.hash = hash;
    return vm.runInContext("(() => { App.route(); return App.chatReturnHash; })()", context);
  }

  assert.equal(visit(""), "#/");
  assert.equal(visit("#"), "#/");
  assert.equal(visit("#/"), "#/");
  assert.equal(visit("#/messages"), "#/messages");
  assert.equal(visit("#/chat/lin"), "#/messages");
  assert.equal(visit("#/memory/lin"), "#/messages");
  assert.equal(visit("#/wallet"), "#/messages");
  assert.equal(visit("#/chapter/lin-1"), "#/messages");
  assert.equal(visit("#/chat/lin"), "#/messages");
  assert.equal(visit("#/character/lin"), "#/character/lin");
  assert.equal(visit("#/chat/lin"), "#/character/lin");
  assert.equal(visit("#/memory/lin"), "#/character/lin");

  context.location.hash = vm.runInContext("App.chatReturnHash || '#/'", context);
  assert.equal(context.location.hash, "#/character/lin");
  assert.equal(visit("#/me"), "#/character/lin");
  assert.equal(visit("#/settings"), "#/character/lin");
});
