import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createAppServer, loadConfig } = require("../server/server.js");

async function withServer(run, extraOptions = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-srv-"));
  const server = createAppServer({ config: { port: 0 }, dataDir, ...extraOptions });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  try {
    await run(`http://127.0.0.1:${port}`, { dataDir, server });
  } finally {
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
    assert.equal(body.minReadSeconds, 45);
    assert.equal(body.minValidTurns, 3);
    assert.equal(body.dailyRequestLimit, 40);
    assert.equal(body.model, "deepseek-chat");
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

test("provider list exposes presets without endpoint URLs", async () => {
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/providers`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.deepEqual(body.providers.map(provider => provider.id), ["deepseek", "openai", "siliconflow"]);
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
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/provider/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "deepseek", model: "deepseek-chat", apiKey: "sk-test-secret" })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.text, "连接成功");
    assert.equal(JSON.stringify(body).includes("sk-test-secret"), false);
  }, { fetchImpl });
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

test("siliconflow preset routes to its fixed endpoint without exposing apiKey", async () => {
  let calledUrl = "";
  const fetchImpl = async (url, options) => {
    calledUrl = String(url);
    assert.equal(options.headers.authorization, "Bearer sk-sf-secret");
    return new Response(JSON.stringify({
      choices: [{ message: { content: "连接成功" } }],
      usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };
  await withServer(async baseUrl => {
    const response = await fetch(`${baseUrl}/api/provider/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider: "siliconflow", model: "deepseek-ai/DeepSeek-V3", apiKey: "sk-sf-secret" })
    });
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(calledUrl, "https://api.siliconflow.cn/v1/chat/completions");
    assert.equal(body.provider, "siliconflow");
    assert.equal(JSON.stringify(body).includes("sk-sf-secret"), false);
  }, { fetchImpl });
});

test("static file serving blocks server internals, data files and dotfiles", async () => {
  await withServer(async baseUrl => {
    for (const blocked of ["/server/config.json", "/server/data/events.jsonl", "/.gitignore", "/package.json", "/HANDOFF.md"]) {
      const response = await fetch(`${baseUrl}${blocked}`);
      assert.equal(response.status, 404, `expected 404 for ${blocked}`);
    }
  });
});
