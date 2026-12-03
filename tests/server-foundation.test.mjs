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
