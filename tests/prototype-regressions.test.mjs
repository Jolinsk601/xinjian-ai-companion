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

test("each character gets exactly five local demo turns", async () => {
  const context = await createPrototype();
  const result = await vm.runInContext(`
    (async () => {
      const character = Store.character("lin");
      for (let index = 0; index < 5; index += 1) await AI.reply(character, [], "你好");
      let error = "";
      try { await AI.reply(character, [], "第六轮"); } catch (caught) { error = caught.message; }
      return { remaining: Store.demoRemaining("lin"), otherRemaining: Store.demoRemaining("xia"), error };
    })()
  `, context);

  assert.equal(result.remaining, 0);
  assert.equal(result.otherRemaining, 5);
  assert.match(result.error, /5 轮演示体验已结束/);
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
