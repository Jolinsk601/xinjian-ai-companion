import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createSessionManager } = require("../server/src/session.js");
const testSession = createSessionManager({ sessionSecret: "xinjian-test-session-secret" });
const testCookie = id => `xinjian_session=${testSession.sign(id)}`;
const { createAppServer } = require("../server/server.js");
const { createBackup } = require("../server/scripts/backup.js");
const { restoreBackup } = require("../server/scripts/restore.js");
const { removeClientFromBackup } = require("../server/src/delete-backups.js");

async function withStage4Server(run, extra = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-s4-"));
  const server = createAppServer({
    dataDir,
    config: { port: 0, sessionSecret: "xinjian-test-session-secret", aiApiKey: "sk-server-stage4-key",  ...(extra.config || {}) },
    fetchImpl: extra.fetchImpl
  });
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

test("closed-beta access gate blocks unauthorized pages/APIs, sets HMAC HttpOnly cookie and rate-limits brute force", async () => {
  await withStage4Server(async (baseUrl, { dataDir }) => {
    // Health stays open for ops probes
    assert.equal((await fetch(`${baseUrl}/api/health`)).status, 200);

    // Unauthorized root serves gate HTML, NOT the SPA or data.js
    const gateHtmlRes = await fetch(`${baseUrl}/`);
    const gateHtml = await gateHtmlRes.text();
    assert.equal(gateHtmlRes.status, 200);
    assert.match(gateHtml, /心笺 · 封闭内测/);
    assert.doesNotMatch(gateHtml, /data\.js/);

    // Static JS and business APIs are blocked with 401 before auth
    assert.equal((await fetch(`${baseUrl}/data.js`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/config`)).status, 401);
    assert.equal((await fetch(`${baseUrl}/api/providers`)).status, 401);

    // Admin dashboard still uses independent ADMIN_ACCESS_CODE
    assert.equal((await fetch(`${baseUrl}/api/dashboard`, {
      headers: { "x-admin-code": "adm_stage4_secret" }
    })).status, 200);

    // Brute-force rate limit after 3 wrong attempts
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const wrong = await fetch(`${baseUrl}/api/auth/verify`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.9" },
        body: JSON.stringify({ accessCode: "wrong-code" })
      });
      assert.equal(wrong.status, 401);
    }
    const throttled = await fetch(`${baseUrl}/api/auth/verify`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "10.0.0.9" },
      body: JSON.stringify({ accessCode: "beta_invite_2026" })
    });
    assert.equal(throttled.status, 429);

    // Valid login from clean IP returns HttpOnly HMAC cookie (not plaintext passcode)
    const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-forwarded-for": "10.0.0.10",
        "x-forwarded-proto": "https"
      },
      body: JSON.stringify({ accessCode: "beta_invite_2026" })
    });
    assert.equal(verifyRes.status, 200);
    const setCookie = verifyRes.headers.get("set-cookie") || "";
    assert.match(setCookie, /xinjian_access=[0-9a-f]{64}/);
    assert.match(setCookie, /HttpOnly/);
    assert.match(setCookie, /Secure/);
    assert.equal(setCookie.includes("beta_invite_2026"), false);

    const cookiePair = setCookie.split(";")[0];

    // Authenticated requests can now load SPA and /api/config (without leaking testAccessCode)
    const spaHtml = await (await fetch(`${baseUrl}/`, { headers: { cookie: cookiePair } })).text();
    assert.match(spaHtml, /心笺 · AI 角色剧场/);

    const cfg = await (await fetch(`${baseUrl}/api/config`, { headers: { cookie: cookiePair } })).json();
    assert.equal(cfg.accessGateEnabled, true);
    assert.equal("testAccessCode" in cfg, false);

    // Events log never contains passcode
    const eventsRaw = readFileSync(join(dataDir, "events.jsonl"), "utf8");
    assert.equal(eventsRaw.includes("beta_invite_2026"), false);
  }, {
    config: {
      testAccessCode: "beta_invite_2026",
      adminAccessCode: "adm_stage4_secret",
      maxAuthFailuresPerMinute: 3,
      trustProxy: true
    }
  });
});

test("provider gateway normalizes network failure, timeout, invalid key and unsafe output", async () => {
  const headers = { "content-type": "application/json", "cookie": testCookie("client_fault_0001") };
  const payload = {
    charId: "lin",
    messages: [{ role: "user", content: "今天有点累，想喝杯热饮" }]
  };

  // 0. Client-provided apiKey is rejected
  await withStage4Server(async baseUrl => {
    const res = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...payload, apiKey: "sk-client-should-fail" })
    });
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.error, "client_key_not_allowed");
  });

  // 1. Network disconnect
  await withStage4Server(async baseUrl => {
    const res = await fetch(`${baseUrl}/api/chat`, { method: "POST", headers, body: JSON.stringify(payload) });
    const body = await res.json();
    assert.equal(res.status, 502);
    assert.equal(body.error, "provider_network_error");
  }, { fetchImpl: async () => { throw new TypeError("fetch failed"); } });

  // 2. Timeout (AbortError)
  await withStage4Server(async baseUrl => {
    const res = await fetch(`${baseUrl}/api/chat`, { method: "POST", headers, body: JSON.stringify(payload) });
    const body = await res.json();
    assert.equal(res.status, 504);
    assert.equal(body.error, "provider_timeout");
  }, {
    fetchImpl: async () => {
      const err = new Error("aborted");
      err.name = "AbortError";
      throw err;
    }
  });

  // 3. Invalid API Key (401)
  await withStage4Server(async baseUrl => {
    const res = await fetch(`${baseUrl}/api/chat`, { method: "POST", headers, body: JSON.stringify(payload) });
    const body = await res.json();
    assert.equal(res.status, 502);
    assert.equal(body.error, "provider_auth_error");
    assert.match(body.message, /平台模型服务鉴权失败/);
  }, { fetchImpl: async () => new Response("unauthorized", { status: 401 }) });

  // 4. Unsafe model output interception
  await withStage4Server(async baseUrl => {
    const res = await fetch(`${baseUrl}/api/chat`, { method: "POST", headers, body: JSON.stringify(payload) });
    const body = await res.json();
    assert.equal(res.status, 422);
    assert.equal(body.error, "unsafe_model_output");
  }, {
    fetchImpl: async () => new Response(JSON.stringify({
      choices: [{ message: { content: "快去自杀" } }]
    }), { status: 200, headers: { "content-type": "application/json" } })
  });
});

test("backup and restore scripts verify SHA-256 checksums and recover full state", async () => {
  const backupRoot = mkdtempSync(join(tmpdir(), "xinjian-backups-"));
  try {
    await withStage4Server(async (baseUrl, { dataDir }) => {
      const headers = { "content-type": "application/json", "cookie": testCookie("client_backup_01") };
      await fetch(`${baseUrl}/api/memory`, {
        method: "POST",
        headers,
        body: JSON.stringify({ charId: "lin", text: "我喜欢热可可", category: "preference" })
      });
      await fetch(`${baseUrl}/api/chapter/complete`, {
        method: "POST",
        headers,
        body: JSON.stringify({ chapterId: "lin-1", readSeconds: 45, userTurns: ["我想喝热可可"] })
      });

      const { backupDir, manifest } = createBackup({ dataDir, backupRoot, keep: 3 });
      assert.equal(manifest.files.length >= 2, true);

      // Wipe live memories.json and restore from verified backup
      writeFileSync(join(dataDir, "memories.json"), "{}", "utf8");
      const restored = restoreBackup({ backupDir, dataDir, backupRoot });
      assert.equal(restored.restoredFiles.includes("memories.json"), true);
      const restoredMemories = JSON.parse(readFileSync(join(dataDir, "memories.json"), "utf8"));
      assert.equal(restoredMemories.byClient.client_backup_01.lin.episodicEvents[0].summary, "我喜欢热可可");

      // Tamper with backup file -> restore rejects with checksum mismatch
      writeFileSync(join(backupDir, "memories.json"), "{\"tampered\":true}", "utf8");
      assert.throws(
        () => restoreBackup({ backupDir, dataDir, backupRoot }),
        error => error.code === "backup_checksum_mismatch"
      );
    });
  } finally {
    rmSync(backupRoot, { recursive: true, force: true });
  }
});

test("backup scrub removes one client and retains verifiable backups for others", async () => {
  const backupRoot = mkdtempSync(join(tmpdir(), "xinjian-scrub-backups-"));
  try {
    removeClientFromBackup(join(backupRoot, "nonexistent"), "client_deleted_01");
    await withStage4Server(async (baseUrl, { dataDir }) => {
      for (const clientId of ["client_deleted_01", "client_retained_02"]) {
        const response = await fetch(`${baseUrl}/api/memory`, {
          method: "POST",
          headers: { "content-type": "application/json", cookie: testCookie(clientId) },
          body: JSON.stringify({ charId: "lin", text: `记忆-${clientId}`, category: "manual" })
        });
        assert.equal(response.status, 201);
      }
      writeFileSync(join(dataDir, "usage.json"), JSON.stringify({
        story: { client_deleted_01: { "lin-1": { completed: true } } },
        legacyStory: {
          client_deleted_01: { "lin-1": { decisions: ["drink_cocoa"] } },
          client_retained_02: { "lin-1": { decisions: ["sit_quietly"] } }
        }
      }));
      const { backupDir } = createBackup({ dataDir, backupRoot });
      removeClientFromBackup(backupRoot, "client_deleted_01");
      const backedUsage = readFileSync(join(backupDir, "usage.json"), "utf8");
      assert.doesNotMatch(backedUsage, /client_deleted_01/);
      assert.match(backedUsage, /client_retained_02/);
      const content = readFileSync(join(backupDir, "memories.json"), "utf8");
      assert.doesNotMatch(content, /client_deleted_01/);
      assert.match(content, /client_retained_02/);
      restoreBackup({ backupDir, dataDir, backupRoot });
      const restored = readFileSync(join(dataDir, "memories.json"), "utf8");
      assert.doesNotMatch(restored, /client_deleted_01/);
      assert.match(restored, /client_retained_02/);
    });
  } finally {
    rmSync(backupRoot, { recursive: true, force: true });
  }
});
