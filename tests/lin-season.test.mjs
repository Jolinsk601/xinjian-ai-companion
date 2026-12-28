import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const { createAppServer } = require("../server/server.js");
const { buildBaseSystemPrompt, composeChatContext } = require("../server/src/prompt.js");
const { createSessionManager } = require("../server/src/session.js");
const { STORY_OPTIONS, startStory, chooseStory, storyView, worldView, shopClock, proposeStoryChoice, enforceBoundary } = require("../server/src/story.js");
const secret = "xinjian-test-session-secret";
const session = createSessionManager({ sessionSecret: secret });
const cookie = id => `xinjian_session=${session.sign(id)}`;

async function withServer(run, { legacy = false, calls = [] } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "lin-season-"));
  if (legacy) writeFileSync(join(dataDir, "usage.json"), JSON.stringify({
    story: { client_lin_legacy: { "lin-1": { stage: 2, decisions: ["mood_quiet", "drink_cocoa"], completed: true, drink: "热可可" } } },
    chapterCompletions: { client_lin_legacy: { "lin-1": { eligible: true, readMet: true, completedAt: 123 } } }
  }));
  const server = createAppServer({ dataDir, config: { port: 0, sessionSecret: secret, aiApiKey: "sk-lin-test" },
    fetchImpl: async (_url, options) => {
      calls.push(JSON.parse(options.body));
      return new Response(JSON.stringify({
        choices: [{ message: { content: "（端来一杯热可可）已经给你做好了。\n<<SUGGESTIONS>>[\"尝尝热可可\",\"我再喝一杯\"]" } }],
        usage: { total_tokens: 20 }
      }), { status: 200, headers: { "content-type": "application/json" } });
    }
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  try { await run(`http://127.0.0.1:${server.address().port}`, dataDir); }
  finally {
    await server.locals.waitForMemoryTasks();
    await new Promise(resolve => server.close(resolve));
    rmSync(dataDir, { recursive: true, force: true });
  }
}

test("all three Lin chapters have explicit refusals and mutually exclusive outcomes", () => {
  const state = {};
  state["lin-1"] = startStory(state, "lin-1", 100);
  assert.equal(state["lin-1"].visitOrdinal, 1);
  state["lin-1"] = chooseStory(state, "lin-1", "sit_quietly", 110).chapter;
  assert.equal(proposeStoryChoice(state, "lin-1", "不借伞，谢谢")?.choiceId, "decline_umbrella");
  assert.equal(proposeStoryChoice(state, "lin-1", "我不想借把伞")?.choiceId, "decline_umbrella");
  assert.equal(proposeStoryChoice(state, "lin-1", "别借伞")?.choiceId, "decline_umbrella");
  assert.equal(proposeStoryChoice(state, "lin-1", "我不要喝热可可"), null);
  state["lin-1"] = chooseStory(state, "lin-1", "decline_umbrella", 120).chapter;
  assert.equal(state["lin-1"].completed, true);
  assert.equal(state["lin-1"].decisions.includes("borrow_umbrella"), false);
  state["lin-2"] = startStory(state, "lin-2", 130);
  state["lin-2"] = chooseStory(state, "lin-2", "avoid_menu", 140).chapter;
  assert.equal(proposeStoryChoice(state, "lin-2", "不想吃鸡汤面")?.choiceId, "no_food");
  state["lin-2"] = chooseStory(state, "lin-2", "no_food", 150).chapter;
  state["lin-3"] = startStory(state, "lin-3", 160);
  assert.equal(proposeStoryChoice(state, "lin-3", "我不想再坐十分钟")?.choiceId, "leave_at_closing");
  state["lin-3"] = chooseStory(state, "lin-3", "come_another_day", 170).chapter;
  assert.equal(state["lin-3"].completed, true);
  assert.equal(state["lin-3"].decisions.includes("stay_ten_minutes"), false);
  assert.deepEqual(storyView("lin-3", state).options, []);
  for (const [chapterId, stages] of Object.entries(STORY_OPTIONS)) {
    for (const [index, options] of stages.entries()) {
      assert.ok(options.some(option => /leave|come_another_day/.test(option.id)), `${chapterId} stage ${index} needs an exit`);
    }
  }
  const earlySecond = { "lin-1": state["lin-1"] };
  earlySecond["lin-2"] = startStory(earlySecond, "lin-2", 180);
  assert.equal(chooseStory(earlySecond, "lin-2", "leave_before_menu", 190).chapter.completed, true);
  const afterStay = { "lin-1": state["lin-1"], "lin-2": state["lin-2"] };
  afterStay["lin-3"] = startStory(afterStay, "lin-3", 200);
  afterStay["lin-3"] = chooseStory(afterStay, "lin-3", "stay_ten_minutes", 210).chapter;
  assert.equal(chooseStory(afterStay, "lin-3", "leave_after_staying", 220).chapter.completed, true);
  assert.equal(STORY_OPTIONS["lin-3"].length, 2);
  assert.match(enforceBoundary("我不要喝东西", "（端来一杯热可可）给你"), /不替你安排/);
  assert.match(enforceBoundary("不用喝东西", "给你一杯咖啡"), /不替你安排/);
});

test("Lin independently shops after the next open night and never fabricates shared events", () => {
  const first = Date.parse("2026-12-27T15:00:00Z"); // Sunday 23:00 in Shanghai
  const state = { "lin-1": { version: 2, completed: true, completedAt: first, decisions: ["decline_umbrella"] } };
  assert.equal(worldView(state, first).events.length, 0);
  assert.equal(worldView(state, Date.parse("2026-12-30T07:59:59Z")).events.length, 0);
  const after = worldView(state, Date.parse("2026-12-30T08:00:00Z"));
  assert.deepEqual(after.events.map(event => event.id), ["market_ingredients"]);
  assert.match(after.events[0].text, /独自/);
  assert.deepEqual(worldView(state, Date.parse("2026-12-31T08:00:00Z")).events.map(event => event.id), ["market_ingredients", "menu_revision"]);
  assert.match(worldView({}, Date.parse("2026-12-28T03:00:00Z")).status, /休息/);
  assert.match(worldView({}, Date.parse("2026-12-27T16:10:00Z")).status, /夜食营业中/);
});

test("daily chat remembers confirmed shared events without advancing chapter nodes", () => {
  const storyState = {
    "lin-1": { completed: true, decisions: ["sit_quietly", "decline_umbrella"] },
    "lin-2": { completed: true, decisions: ["avoid_menu", "no_food"] },
    world: { events: [{ text: "林晏独自去了菜市场。" }] }
  };
  const prompt = buildBaseSystemPrompt({ charId: "lin", chapterId: "", storyState });
  assert.match(prompt, /用户拒绝了伞；不曾借伞/);
  assert.match(prompt, /用户没有确认任何菜/);
  assert.match(prompt, /独自去了菜市场/);
  assert.match(prompt, /日期不详/);
  assert.doesNotMatch(prompt, /【当前剧情节点】/);
  assert.match(prompt, /在店外发来的站内消息，不算一次来店/);
  assert.doesNotMatch(prompt, /遗信|纸条/);
});

test("Lin daily messages use Shanghai shop time, not the chapter scene or the server timezone", () => {
  const promptAt = (time, chapterId = "", charId = "lin") => composeChatContext({
    charId, chapterId, now: Date.parse(time),
    messages: [{ role: "user", content: "今天店里有什么新鲜事？" }]
  }).messages[0].content;
  const morning = promptAt("2026-12-28T03:49:00Z");
  assert.match(morning, /UTC\+8 2026-12-28 11:49，店面休息或备餐中；今晚夜食休息；明晚夜食休息；下次夜食开门是UTC\+8 2026-12-30 19:00/);
  assert.match(morning, /歇业的明晚可以在家试菜，但别称作明晚的营业菜单/);
  assert.match(morning, /往事说清是昨晚还是更早/);
  assert.match(morning, /尚未到的时段只能说计划/);
  assert.match(morning, /没有新事件就聊当下/);
  assert.doesNotMatch(morning, /【林晏独自经历】|【当前剧情】/);
  assert.match(promptAt("2026-12-27T16:10:00Z"), /2026-12-28 00:10，夜食营业中 · 林晏掌勺（昨晚的夜食延续至00:30）；今晚夜食休息/);
  assert.match(promptAt("2026-12-27T16:30:00Z"), /00:30，店面休息/);
  assert.match(promptAt("2026-12-30T03:49:00Z"), /白天咖啡营业中 · 周禾照看；今晚夜食时段为19:00至次日00:30/);
  assert.match(promptAt("2026-12-28T14:12:00Z"), /今晚夜食休息；明晚夜食休息；下次夜食开门是UTC\+8 2026-12-30 19:00/);
  assert.match(promptAt("2026-12-29T14:12:00Z"), /今晚夜食休息；明晚夜食营业；下次夜食开门是UTC\+8 2026-12-30 19:00/);
  assert.match(promptAt("2026-12-30T10:59:00Z"), /今晚夜食时段为19:00至次日00:30；明晚夜食营业；下次夜食开门是UTC\+8 2026-12-30 19:00/);
  assert.match(promptAt("2026-12-30T11:00:00Z"), /下次夜食开门是UTC\+8 2026-12-31 19:00/);
  assert.deepEqual(shopClock(Date.parse("2026-12-27T16:10:00Z")).nextNight, "2026-12-30 19:00");
  assert.doesNotMatch(promptAt("2026-12-28T03:49:00Z", "lin-1"), /【店铺当地时间】|【日常消息】|下次夜食开门/);
  assert.doesNotMatch(promptAt("2026-12-28T03:49:00Z", "", "other"), /【店铺当地时间】/);
});

test("daily context dates independent events and excludes future ones even with a later snapshot", () => {
  const state = { "lin-1": { version: 2, completed: true, completedAt: Date.parse("2026-12-27T15:00:00Z"), decisions: [] } };
  const world = worldView(state, Date.parse("2026-12-31T08:00:00Z"));
  const prompt = composeChatContext({
    charId: "lin", storyState: { ...state, world }, now: Date.parse("2026-12-31T03:49:00Z"),
    messages: [{ role: "user", content: "今天店里有什么新鲜事？" }]
  }).messages[0].content;
  assert.match(prompt, /UTC\+8 2026-12-31 11:49/);
  assert.match(prompt, /2026-12-30 16:00：林晏独自去市场/);
  assert.match(prompt, /这些不是与用户共同发生的事/);
  assert.doesNotMatch(prompt, /重新写了夜食菜单/);
});

test("daily chat sends server shop time to the provider without starting the third visit", async () => {
  const calls = [];
  await withServer(async (baseUrl, dataDir) => {
    const headers = { "content-type": "application/json", cookie: cookie("client_daily_clock") };
    const post = async (path, body) => {
      const res = await fetch(baseUrl + path, { method: "POST", headers, body: JSON.stringify(body) });
      assert.equal(res.status, 200);
      return res.json();
    };
    for (const [chapterId, choices] of [["lin-1", ["sit_quietly", "decline_umbrella"]], ["lin-2", ["see_menu", "no_food"]]]) {
      await post("/api/story/visit", { chapterId });
      for (const choiceId of choices) await post("/api/story", { chapterId, choiceId });
      assert.equal((await post("/api/chapter/complete", { chapterId, readSeconds: 0 })).eligible, true);
    }
    const story = () => JSON.parse(readFileSync(join(dataDir, "usage.json"), "utf8")).story.client_daily_clock;
    const before = story();
    assert.equal(before["lin-2"].visitOrdinal, 2);
    assert.equal(before["lin-3"], undefined);
    const chat = await post("/api/chat", {
      charId: "lin", now: 0, storyState: { world: { status: "伪造营业状态" } },
      messages: [{ role: "user", content: "今天店里有什么新鲜事？" }]
    });
    assert.equal(chat.storyProposal, undefined);
    const system = calls[0].messages[0].content;
    assert.match(system, /【店铺当地时间】UTC\+8 \d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
    assert.doesNotMatch(system, /1970-01-01|伪造营业状态|【当前剧情节点】/);
    assert.deepEqual(story(), before);
  }, { calls });
});

test("typed refusal is not committed as a choice and bad model action is replaced", async () => {
  await withServer(async baseUrl => {
    const headers = { "content-type": "application/json", cookie: cookie("client_lin_refusal") };
    const visit = await fetch(`${baseUrl}/api/story/visit`, {
      method: "POST", headers, body: JSON.stringify({ chapterId: "lin-1" })
    });
    assert.equal(visit.status, 200);
    const chat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST", headers, body: JSON.stringify({ charId: "lin", chapterId: "lin-1", messages: [{ role: "user", content: "我不要喝东西，想安静坐会儿" }] })
    });
    const body = await chat.json();
    assert.equal(chat.status, 200);
    assert.match(body.text, /不替你安排/);
    assert.equal(body.storyProposal.choiceId, "sit_quietly");
    assert.equal(body.suggestions.some(text => /喝|吃/.test(text)), false);
    const before = await (await fetch(`${baseUrl}/api/story`, { headers })).json();
    assert.deepEqual(before.story["lin-1"].decisions, [], "proposal must require explicit confirmation");
    const confirm = await fetch(`${baseUrl}/api/story`, {
      method: "POST", headers, body: JSON.stringify({ chapterId: "lin-1", choiceId: body.storyProposal.choiceId })
    });
    assert.equal(confirm.status, 200);
    assert.deepEqual((await confirm.json()).state.decisions, ["sit_quietly"]);
  });
});

test("story and daily views keep separate histories and require intent confirmation", () => {
  const disk = new Map();
  const context = vm.createContext({
    console, Date, Math, URLSearchParams,
    localStorage: {
      getItem: key => disk.get(key) ?? null,
      setItem: (key, value) => disk.set(key, String(value)),
      removeItem: key => disk.delete(key)
    },
    sessionStorage: { getItem() { return null; }, setItem() {}, removeItem() {} },
    setTimeout(callback) { callback(); return 0; },
    fetch() { throw new Error("network not expected"); }
  });
  context.window = context;
  for (const file of ["data.js", "config.js", "valid.js", "store.js", "ai.js", "views.js"]) {
    vm.runInContext(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), context, { filename: file });
  }
  const result = vm.runInContext(`(() => {
    Store.load();
    Store.state.ageOk = true;
    Store.state.currentChapter.lin = "lin-1";
    Store.state.story["lin-1"] = { version: 2, stage: 0, startedAt: 123, decisions: [], completed: false,
      options: [{ id: "sit_quietly", label: "想安静坐会儿" }] };
    Store.addMessage("lin", "user", "想安静坐会儿");
    Store.state.storyProposal.lin = { chapterId: "lin-1", choiceId: "sit_quietly", label: "想安静坐会儿" };
    const story = Views.chat(["lin"]);
    Store.state.currentChapter.lin = "";
    Store.addMessage("lin", "char", "刚才那一幕，我听见了。", "lin-1");
    Store.addMessage("lin", "user", "我今天上班很忙");
    const daily = Views.chat(["lin"]);
    Store.state.currentChapter.lin = "lin-1";
    const storyAfterReply = Views.chat(["lin"]);
    return { story, daily, storyAfterReply, storyChapter: Store.chat("lin")[0].chapterId,
      dailyChapter: Store.chat("lin").find(m => m.text === "我今天上班很忙").chapterId };
  })()`, context);
  assert.match(result.story, /确认这个选择/);
  assert.match(result.story, /只是聊聊/);
  assert.match(result.story, /想安静坐会儿/);
  assert.doesNotMatch(result.daily, /想安静坐会儿/);
  assert.match(result.daily, /我今天上班很忙/);
  assert.doesNotMatch(result.daily, /刚才那一幕，我听见了/);
  assert.match(result.storyAfterReply, /刚才那一幕，我听见了/);
  assert.equal(result.storyChapter, "lin-1");
  assert.equal(result.dailyChapter, "");
  assert.equal(vm.runInContext('Store.isLinStoryChapter("lin-1")', context), true);
  assert.equal(vm.runInContext('Store.isLinStoryChapter("lin-1740000000")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("换个话题")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("不要喝东西，想安静坐会儿")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我想自由聊天")', context), true);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我们自由聊聊")', context), true);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我不想自由聊天，想安静坐会儿")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("不要自由聊天，换个话题")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我想和你自由聊天")', context), true);
  assert.equal(vm.runInContext('Store.wantsFreeChat("不要聊剧情，自由聊天吧")', context), true);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我不想和你自由聊天")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我不想现在自由聊天，想安静坐会儿")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我不想喝咖啡只想自由聊聊")', context), true);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我不想要自由聊天")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("自由聊天我不想，还是安静坐会儿")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("自由聊天算了，我想留在剧情里")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我想自由聊天不想做选择")', context), true);
  assert.equal(vm.runInContext('Store.wantsFreeChat("自由聊天就算了吧，我想安静坐会儿")', context), false);
  assert.equal(vm.runInContext('Store.wantsFreeChat("自由聊天你想不想呀")', context), true);
  assert.equal(vm.runInContext('Store.wantsFreeChat("我不想继续剧情")', context), true);
});

test("a published custom Lin chapter does not require the built-in story visit route", async () => {
  await withServer(async baseUrl => {
    const headers = { "content-type": "application/json", cookie: cookie("client_lin_custom") };
    const chapterId = "lin-private-custom";
    const custom = await fetch(`${baseUrl}/api/custom-chapters`, {
      method: "POST", headers, body: JSON.stringify({ chapterId, charId: "lin", no: 4, title: "新写的章节", price: 0,
        goal: { prompt: "告诉林晏自己的近况", keywords: ["近况"] } })
    });
    assert.equal(custom.status, 200);
    const chat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST", headers, body: JSON.stringify({ charId: "lin", chapterId,
        messages: [{ role: "user", content: "我想说说近况" }] })
    });
    assert.equal(chat.status, 200);
    assert.equal((await chat.json()).storyProposal, undefined);
  });
});

test("old demo choices and completions cannot unlock the new chapters; deletion clears archived data", async () => {
  await withServer(async (baseUrl, dataDir) => {
    const headers = { "content-type": "application/json", cookie: cookie("client_lin_legacy") };
    const before = await (await fetch(`${baseUrl}/api/story`, { headers })).json();
    assert.deepEqual(before.story["lin-1"].decisions, []);
    assert.equal(before.completions["lin-1"], undefined);
    assert.equal((await fetch(`${baseUrl}/api/story/visit`, {
      method: "POST", headers, body: JSON.stringify({ chapterId: "lin-2" })
    })).status, 409);
    assert.equal((await fetch(`${baseUrl}/api/story/visit`, {
      method: "POST", headers, body: JSON.stringify({ chapterId: "lin-1" })
    })).status, 200);
    const archived = JSON.parse(readFileSync(join(dataDir, "usage.json"), "utf8"));
    assert.deepEqual(archived.legacyStory.client_lin_legacy["lin-1"].decisions, ["mood_quiet", "drink_cocoa"]);
    const removed = await fetch(`${baseUrl}/api/account/data`, { method: "DELETE", headers });
    assert.equal(removed.status, 200);
    const data = readFileSync(join(dataDir, "usage.json"), "utf8");
    assert.equal(data.includes("client_lin_legacy"), false);
  }, { legacy: true });
});
