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

test("chapter entry still renders the character greeting after the scene marker", async () => {
  const context = await createPrototype();
  const result = vm.runInContext(`
    (() => {
      const chapter = Store.chapter("lin-1");
      Store.startChapter(chapter);
      Store.addMessage("lin", "system", "—— 进入第 1 章《雨夜的第一杯》——");
      const html = Views.chat(["lin"]);
      return {
        html,
        greetings: Store.chat("lin").filter(message => message.role === "char" && message.text === Store.character("lin").greeting).length
      };
    })()
  `, context);

  assert.equal(result.greetings, 1);
  assert.match(result.html, /欢迎回来。外面下雨了吧？/);
});

test("chapter progress rejects short and repeated turns but accepts meaningful text", async () => {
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
  assert.equal(result.goalMet, true);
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
  assert.match(result.memoryHtml, /容量：4\/4，开通会员可扩容到 18 条/);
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

  assert.equal(result.minChars >= 240, true);
  assert.deepEqual(JSON.parse(JSON.stringify(result.extracted)), ["我叫阿雪", "我超喜欢喝燕麦拿铁"]);
  assert.match(result.chatHtml, /解锁下一章 →/);
  assert.doesNotMatch(result.userDashboardHtml, /#\/admin|全局内测验证看板/);
});
