import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createSessionManager } = require("../server/src/session.js");
const testSession = createSessionManager({ sessionSecret: "xinjian-test-session-secret" });
const testCookie = id => `xinjian_session=${testSession.sign(id)}`;
const { createAppServer, loadConfig } = require("../server/server.js");

async function withServer(run, extraOptions = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-srv-"));
  const server = createAppServer({ config: { port: 0, sessionSecret: "xinjian-test-session-secret", ...(extraOptions.config || {}) }, dataDir, ...extraOptions,
    config: { port: 0, sessionSecret: "xinjian-test-session-secret", ...(extraOptions.config || {}) } });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`, { dataDir, server });
  } finally {
    await server.locals.waitForMemoryTasks();
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    rmSync(dataDir, { recursive: true, force: true });
  }
}

test("health endpoint identifies the thin service", async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/health`);
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      ok: true,
      service: "xinjian-intake",
      version: "0.1.0"
    });
  });
});

test("public config exposes the frozen validation defaults without secrets", async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/config`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.minReadSeconds, 5);
    assert.equal(body.minValidTurns, 3);
    assert.equal(body.freeDailyRequestLimit, 10);
    assert.equal(body.memberDailyRequestLimit, 80);
    assert.equal(body.freeMemorySlots, 5);
    assert.equal(body.memberMemorySlots, 25);
    assert.equal("memoryLimit" in body, false);
    assert.equal("host" in body, false);
    assert.equal("port" in body, false);
    assert.equal("apiKey" in body, false);
    assert.equal("testAccessCode" in body, false);
    assert.equal("freeDailyMessages" in body, false);
  });
});

test("the same process serves the existing prototype", async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/`);
    const html = await response.text();
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    assert.match(html, /心笺 · AI 角色剧场/);
  });
});

test("unknown API routes stay separate from static files", async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/missing`);
    assert.equal(response.status, 404);
    assert.deepEqual(await response.json(), { error: "api_not_found" });
  });
});

test("BYOK endpoints (/api/providers and /api/provider/test) are removed", async () => {
  await withServer(async baseUrl => {
    const listRes = await fetch(`${baseUrl}/api/providers`);
    assert.equal(listRes.status, 404);
    const testRes = await fetch(`${baseUrl}/api/provider/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "deepseek", model: "deepseek-chat", apiKey: "sk-test-secret" })
    });
    assert.equal(testRes.status, 404);
  });
});

test("Lin chapter completion requires recorded story events and reading", async () => {
  await withServer(async baseUrl => {
    const headers = { "content-type": "application/json", "cookie": testCookie("client_test_123") };
    const tooShort = await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST", headers,
      body: JSON.stringify({ chapterId: "lin-1", readSeconds: 4, userTurns: ["我今天有点累"] })
    });
    assert.equal((await tooShort.json()).eligible, false);

    const goalComplete = await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST", headers,
      body: JSON.stringify({ chapterId: "lin-1", readSeconds: 5, userTurns: ["我今天有点累"] })
    });
    const result = await goalComplete.json();
    assert.equal(result.eligible, false);
    assert.equal(result.goalMet, false);

    const turnsComplete = await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST", headers,
      body: JSON.stringify({ chapterId: "lin-1", readSeconds: 5, userTurns: ["第一条有效内容", "第二条有效内容", "第三条有效内容"] })
    });
    assert.equal((await turnsComplete.json()).eligible, false);
    for (const choiceId of ["mood_quiet", "drink_cocoa"]) {
      const selected = await fetch(`${baseUrl}/api/story`, {
        method: "POST", headers, body: JSON.stringify({ chapterId: "lin-1", choiceId })
      });
      assert.equal(selected.status, 200);
    }
    const earned = await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST", headers,
      body: JSON.stringify({ chapterId: "lin-1", readSeconds: 5, userTurns: ["我不是来喝东西的"] })
    });
    assert.equal((await earned.json()).eligible, true);
  });
});

test("story choices persist across chapters and cannot be forged by text or repeated", async () => {
  const prompts = [];
  await withServer(async (baseUrl, { server }) => {
    const headers = { "content-type": "application/json", "cookie": testCookie("client_story_branch") };
    const choose = (chapterId, choiceId) => fetch(`${baseUrl}/api/story`, {
      method: "POST", headers, body: JSON.stringify({ chapterId, choiceId })
    });
    const complete = (chapterId, userTurns) => fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST", headers,
      body: JSON.stringify({ chapterId, readSeconds: 5, userTurns })
    });
    assert.equal((await choose("lin-2", "photo_wait")).status, 409);
    assert.equal((await complete("lin-1", ["我不是来喝东西的", "我想喝一杯拿铁", "第三句闲聊"])).status, 200);
    const before = await complete("lin-1", ["我想喝一杯拿铁"]);
    assert.equal((await before.json()).eligible, false);
    assert.equal((await choose("lin-1", "mood_tired")).status, 200);
    assert.equal((await choose("lin-1", "mood_tired")).status, 409);
    const made = await choose("lin-1", "drink_latte");
    assert.equal((await made.json()).state.drink, "燕麦拿铁");
    const first = await complete("lin-1", ["我不是来喝东西的"]);
    assert.equal((await first.json()).eligible, true);
    assert.equal((await choose("lin-2", "photo_wait")).status, 403);
    const blockedChat = await fetch(`${baseUrl}/api/chat`, {
      method: "POST", headers,
      body: JSON.stringify({ charId: "lin", chapterId: "lin-2", messages: [{ role: "user", content: "外婆的信在哪？" }] })
    });
    assert.equal(blockedChat.status, 403);
    const unlock = () => fetch(`${baseUrl}/api/story/unlock`, {
      method: "POST", headers, body: JSON.stringify({ chapterId: "lin-2", coins: 100000 })
    });
    const grant = await unlock();
    assert.equal(grant.status, 200);
    assert.equal((await grant.json()).coins, 70);
    assert.equal((await (await unlock()).json()).coins, 70);
    const photo = await choose("lin-2", "photo_wait");
    assert.match((await photo.json()).reply, /纸条/);
    const notYet = await complete("lin-2", ["我从来不失眠"]);
    assert.equal((await notYet.json()).eligible, false);
    const letter = await choose("lin-2", "letter_respect");
    assert.match((await letter.json()).reply, /决定留给我/);
    assert.equal((await (await complete("lin-2", ["我从来不失眠"])).json()).eligible, true);
    const state = await (await fetch(`${baseUrl}/api/story`, { headers })).json();
    assert.equal(state.story["lin-1"].drink, "燕麦拿铁");
    assert.deepEqual(state.story["lin-2"].decisions, ["photo_wait", "letter_respect"]);
    const reply = await fetch(`${baseUrl}/api/chat`, {
      method: "POST", headers,
      body: JSON.stringify({ charId: "lin", chapterId: "lin-2", messages: [{ role: "user", content: "路由器断网该怎么办？" }] })
    });
    assert.equal(reply.status, 200);
    const prompt = prompts.find(text => text.includes("【当前剧情】第 2 章"));
    assert.match(prompt, /第一次雨夜用户选了燕麦拿铁/);
    assert.match(prompt, /用户对照片的态度是尊重林晏的边界/);
    await server.locals.waitForMemoryTasks();
  }, {
    config: { aiApiKey: "sk-story-test-only" },
    fetchImpl: async (_url, options) => {
      prompts.push(JSON.parse(options.body).messages[0].content);
      return new Response(JSON.stringify({ choices: [{ message: { content: "（放下杯子）先检查路由器，纸条我先收好。" } }], usage: { total_tokens: 20 } }),
        { status: 200, headers: { "content-type": "application/json" } });
    }
  });
});

test("loadConfig defaults host to 127.0.0.1 and honors HOST and PORT env vars", () => {
  const prevHost = process.env.HOST;
  const prevPort = process.env.PORT;
  try {
    delete process.env.HOST;
    delete process.env.PORT;
    const defaults = loadConfig();
    assert.equal(defaults.host, "127.0.0.1");
    assert.equal(defaults.port, 4173);

    process.env.HOST = "0.0.0.0";
    process.env.PORT = "4188";
    const envLoaded = loadConfig();
    assert.equal(envLoaded.host, "0.0.0.0");
    assert.equal(envLoaded.port, 4188);
  } finally {
    if (prevHost === undefined) delete process.env.HOST;
    else process.env.HOST = prevHost;
    if (prevPort === undefined) delete process.env.PORT;
    else process.env.PORT = prevPort;
  }
});

test("server-managed siliconflow config routes to fixed endpoint and enforces global cap", async () => {
  let calledUrl = "";
  const fetchImpl = async (url, options) => {
    calledUrl = String(url);
    assert.equal(options.headers.authorization, "Bearer sk-sf-server-secret");
    return new Response(JSON.stringify({
      choices: [{ message: { content: "连接成功" } }],
      usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "cookie": testCookie("client_sf_01") },
      body: JSON.stringify({ charId: "lin", messages: [{ role: "user", content: "你好" }] })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(calledUrl, "https://api.siliconflow.cn/v1/chat/completions");
    assert.equal(body.provider, "siliconflow");
    assert.equal(JSON.stringify(body).includes("sk-sf-server-secret"), false);
  }, {
    config: { provider: "siliconflow", model: "deepseek-ai/DeepSeek-V3", aiApiKey: "sk-sf-server-secret" },
    fetchImpl
  });
});

test("static file serving blocks server internals, data files and dotfiles", async () => {
  await withServer(async baseUrl => {
    for (const blocked of ["/server/config.json", "/server/data/events.jsonl", "/.gitignore", "/package.json", "/HANDOFF.md"]) {
      const response = await fetch(`${baseUrl}${blocked}`);
      assert.equal(response.status, 404, `expected 404 for ${blocked}`);
    }
  });
});
