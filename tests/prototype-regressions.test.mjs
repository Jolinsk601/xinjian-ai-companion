import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const root = new URL("../", import.meta.url);

async function createPrototype() {
  const storage = new Map();
  const context = vm.createContext({
    console,
    Date,
    Math,
    URLSearchParams,
    localStorage: {
      getItem(key) { return storage.get(key) ?? null; },
      setItem(key, value) { storage.set(key, String(value)); },
      removeItem(key) { storage.delete(key); }
    }
  });
  context.window = context;

  for (const file of ["data.js", "store.js", "views.js"]) {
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
      Store.completeChapter(chapter);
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
