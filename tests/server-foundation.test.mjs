import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createAppServer } = require("../server/server.js");

async function withServer(run) {
  const server = createAppServer({ config: { port: 0 } });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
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
    assert.equal(body.minReadSeconds, 45);
    assert.equal(body.minValidTurns, 3);
    assert.equal(body.dailyRequestLimit, 40);
    assert.equal(body.model, "deepseek-chat");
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

test("provider list exposes presets without endpoint URLs", async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/providers`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body.providers.map(provider => provider.id), ["deepseek", "openai"]);
    assert.equal(body.providers.some(provider => "endpoint" in provider), false);
  });
});

test("connection test normalizes a provider response without exposing the key", async () => {
  const fetchImpl = async (_url, options) => {
    assert.match(options.headers.authorization, /^Bearer sk-test/);
    return new Response(JSON.stringify({ choices: [{ message: { content: "连接成功" } }], usage: { total_tokens: 3 } }), {
      status: 200,
      headers: { "content-type": "application/json" }
    });
  };
  const server = createAppServer({ config: { port: 0 }, fetchImpl });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  const { port } = server.address();
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/provider/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "deepseek", model: "deepseek-chat", apiKey: "sk-test-secret" })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.text, "连接成功");
    assert.equal(JSON.stringify(body).includes("sk-test-secret"), false);
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});

test("chapter completion enforces reading plus goal or valid-turn threshold", async () => {
  await withServer(async baseUrl => {
    const headers = { "content-type": "application/json", "x-client-id": "client_test_123" };
    const tooShort = await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST", headers,
      body: JSON.stringify({ chapterId: "lin-1", readSeconds: 44, userTurns: ["我今天有点累"] })
    });
    assert.equal((await tooShort.json()).eligible, false);

    const goalComplete = await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST", headers,
      body: JSON.stringify({ chapterId: "lin-1", readSeconds: 45, userTurns: ["我今天有点累"] })
    });
    const result = await goalComplete.json();
    assert.equal(result.eligible, true);
    assert.equal(result.goalMet, true);

    const turnsComplete = await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST", headers,
      body: JSON.stringify({ chapterId: "lin-1", readSeconds: 45, userTurns: ["第一条有效内容", "第二条有效内容", "第三条有效内容"] })
    });
    assert.equal((await turnsComplete.json()).eligible, true);
  });
});
