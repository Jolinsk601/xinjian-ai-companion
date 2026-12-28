import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createSessionManager } = require("../server/src/session.js");
const testSession = createSessionManager({ sessionSecret: "xinjian-test-session-secret" });
const testCookie = id => `xinjian_session=${testSession.sign(id)}`;
const { createAppServer } = require("../server/server.js");
const { createStorage } = require("../server/src/storage.js");
const { createEventStore, sanitizeEvent } = require("../server/src/events.js");
const { createUsageStore } = require("../server/src/usage.js");

async function startServerOnDir(dataDir, extra = {}) {
  const server = createAppServer({
    dataDir,
    config: { port: 0, sessionSecret: "xinjian-test-session-secret", aiApiKey: "sk-server-persist-key",  ...(extra.config || {}) },
    fetchImpl: extra.fetchImpl
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const { port } = server.address();
  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  };
}

test("daily free/member/global quota, chapter completions and custom chapter goals survive server restart with clientId isolation", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-persist-"));
  const mockProvider = async () => new Response(JSON.stringify({
    choices: [{ message: { content: "好的，一起去吃拉面！" } }],
    usage: { prompt_tokens: 18, completion_tokens: 12, total_tokens: 30 }
  }), { status: 200, headers: { "content-type": "application/json" } });

  try {
    const first = await startServerOnDir(dataDir, {
      config: { freeDailyRequestLimit: 2, memberDailyRequestLimit: 4, globalDailyRequestLimit: 10 },
      fetchImpl: mockProvider
    });
    const creatorHeaders = { "content-type": "application/json", "cookie": testCookie("client_creator_01") };

    // 1. Register custom chapter goal under client_creator_01
    const upsertRes = await fetch(`${first.baseUrl}/api/custom-chapters`, {
      method: "POST",
      headers: creatorHeaders,
      body: JSON.stringify({
        chapterId: "u100-1",
        charId: "u100",
        no: 1,
        title: "天台星光",
        price: 0,
        goal: { prompt: "回应看星星的邀请", keywords: ["星光", "天台", "一起看"] }
      })
    });
    assert.equal(upsertRes.status, 200);

    // Reject overriding built-in seed chapter
    const seedOverride = await fetch(`${first.baseUrl}/api/custom-chapters`, {
      method: "POST",
      headers: creatorHeaders,
      body: JSON.stringify({
        chapterId: "lin-1",
        charId: "lin",
        no: 1,
        title: "覆盖尝试",
        price: 0,
        goal: { prompt: "非法覆盖", keywords: ["测试"] }
      })
    });
    assert.equal(seedOverride.status, 400);

    // 2. Complete built-in chapter + custom chapter
    const completeSeed = await fetch(`${first.baseUrl}/api/chapter/complete`, {
      method: "POST",
      headers: creatorHeaders,
      body: JSON.stringify({ chapterId: "xia-1", readSeconds: 45, userTurns: ["好呀，我们一起去吃拉面"] })
    });
    assert.equal((await completeSeed.json()).eligible, true);

    const completeCustom = await fetch(`${first.baseUrl}/api/chapter/complete`, {
      method: "POST",
      headers: creatorHeaders,
      body: JSON.stringify({ chapterId: "u100-1", readSeconds: 45, userTurns: ["今晚去天台一起看吧"] })
    });
    const customEval = await completeCustom.json();
    assert.equal(customEval.eligible, true);
    assert.equal(customEval.goalMet, true);

    // 3. Exhaust 2 daily BYOK requests
    const chatPayload = {
      charId: "xia",
      messages: [{ role: "user", content: "中午去吃什么好呢" }]
    };
    assert.equal((await fetch(`${first.baseUrl}/api/chat`, { method: "POST", headers: creatorHeaders, body: JSON.stringify(chatPayload) })).status, 200);
    assert.equal((await fetch(`${first.baseUrl}/api/chat`, { method: "POST", headers: creatorHeaders, body: JSON.stringify(chatPayload) })).status, 200);
    assert.equal((await fetch(`${first.baseUrl}/api/chat`, { method: "POST", headers: creatorHeaders, body: JSON.stringify(chatPayload) })).status, 429);

    // Zero-error recomputation check before restart
    const recomputed = first.server.locals.eventStore.recompute();
    const persistedUsage = JSON.parse(readFileSync(join(dataDir, "usage.json"), "utf8"));
    assert.deepEqual(recomputed.dailyRequests, persistedUsage.dailyRequests);
    assert.deepEqual(
      Object.keys(recomputed.chapterCompletions.client_creator_01).sort(),
      Object.keys(persistedUsage.chapterCompletions.client_creator_01).sort()
    );
    assert.equal(recomputed.providerStats.deepseek.totalTokens, 60);

    await first.close();

    // 4. Start a fresh server instance on the same dataDir (simulating process restart)
    const second = await startServerOnDir(dataDir, {
      config: { freeDailyRequestLimit: 2, memberDailyRequestLimit: 4, globalDailyRequestLimit: 10 },
      fetchImpl: mockProvider
    });
    try {
      // Quota remains exhausted after restart
      const afterRestartChat = await fetch(`${second.baseUrl}/api/chat`, {
        method: "POST",
        headers: creatorHeaders,
        body: JSON.stringify(chatPayload)
      });
      assert.equal(afterRestartChat.status, 429);

      // Completions remain persisted after restart
      const completionsRes = await fetch(`${second.baseUrl}/api/chapter/completions`, { headers: creatorHeaders });
      const { completions } = await completionsRes.json();
      assert.equal(completions["xia-1"].eligible, true);
      assert.equal(completions["u100-1"].eligible, true);

      // Custom chapter goal still works for creator, but is isolated from other clientIds
      const creatorRecheck = await fetch(`${second.baseUrl}/api/chapter/complete`, {
        method: "POST",
        headers: creatorHeaders,
        body: JSON.stringify({ chapterId: "u100-1", readSeconds: 45, userTurns: ["今夜星光真好"] })
      });
      assert.equal((await creatorRecheck.json()).eligible, true);

      const otherClientRes = await fetch(`${second.baseUrl}/api/chapter/complete`, {
        method: "POST",
        headers: { "content-type": "application/json", "cookie": testCookie("client_stranger_02") },
        body: JSON.stringify({ chapterId: "u100-1", readSeconds: 45, userTurns: ["今夜星光真好"] })
      });
      assert.equal(otherClientRes.status, 400);
    } finally {
      await second.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("persisted files never contain API keys, chat messages, crisis text, userTurns or memory content", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-privacy-"));
  const secretKey = "sk-ultra-secret-do-not-log-987654";
  const secretChat = "这是绝密聊天正文_不应该落盘";
  const secretCrisis = "活着没意思_绝密危机原文";
  const secretTurn = "好呀我们一起去吃拉面_绝密章节原文";

  const mockProvider = async () => new Response(JSON.stringify({
    choices: [{ message: { content: "这是角色私密回复正文_不应该落盘" } }],
    usage: { total_tokens: 15 }
  }), { status: 200, headers: { "content-type": "application/json" } });

  try {
    const instance = await startServerOnDir(dataDir, { fetchImpl: mockProvider });
    const headers = { "content-type": "application/json", "cookie": testCookie("client_privacy_01") };
    try {
      await fetch(`${instance.baseUrl}/api/provider/test`, {
        method: "POST",
        headers,
        body: JSON.stringify({ provider: "deepseek", model: "deepseek-chat", apiKey: secretKey })
      });
      await fetch(`${instance.baseUrl}/api/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          provider: "deepseek",
          model: "deepseek-chat",
          apiKey: secretKey,
          charId: "lin",
          messages: [{ role: "user", content: secretChat }]
        })
      });
      await fetch(`${instance.baseUrl}/api/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          provider: "deepseek",
          model: "deepseek-chat",
          apiKey: secretKey,
          charId: "lin",
          messages: [{ role: "user", content: secretCrisis }]
        })
      });
      await fetch(`${instance.baseUrl}/api/chapter/complete`, {
        method: "POST",
        headers,
        body: JSON.stringify({ chapterId: "xia-1", readSeconds: 50, userTurns: [secretTurn] })
      });

      const directSanitized = sanitizeEvent({
        type: "memory_op",
        clientId: "client_privacy_01",
        apiKey: secretKey,
        adminAccessCode: "admin-top-secret",
        text: "我叫小明_绝密记忆正文",
        memoryText: "我喜欢拿铁_绝密记忆正文",
        messages: [{ role: "user", content: secretChat }],
        model: `Bearer ${secretKey}`
      });
      assert.equal(JSON.stringify(directSanitized).includes(secretKey), false);
      assert.equal(JSON.stringify(directSanitized).includes("admin-top-secret"), false);
      assert.equal(JSON.stringify(directSanitized).includes("绝密记忆正文"), false);
      assert.equal(directSanitized.meta.model, "[REDACTED]");
    } finally {
      await instance.close();
    }

    for (const file of readdirSync(dataDir)) {
      const content = readFileSync(join(dataDir, file), "utf8");
      for (const forbidden of [secretKey, secretChat, secretCrisis, secretTurn, "这是角色私密回复正文_不应该落盘"]) {
        assert.equal(content.includes(forbidden), false, `leaked sensitive content in ${file}`);
      }
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("storage enforces event capacity, recovers from corrupted JSON via .bak and limits custom chapters", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-atomic-"));
  try {
    const storage = createStorage({ dataDir, maxEvents: 5, maxEventBytes: 1024 * 1024 });
    const eventStore = createEventStore(storage);
    const usageStore = createUsageStore(storage, { maxCustomChaptersPerClient: 2 });

    // 12 concurrent event appends -> serialized cleanly and trimmed to latest 5
    await Promise.all(
      Array.from({ length: 12 }, (_, index) => eventStore.record({
        type: "visit",
        clientId: `client_seq_${String(index).padStart(2, "0")}`
      }))
    );
    await storage.flush();

    const events = eventStore.readAll();
    assert.equal(events.length, 5);
    assert.equal(readdirSync(dataDir).some(name => name.endsWith(".tmp")), false);

    // Two writes create usage.json + usage.json.bak; corrupting usage.json auto-recovers from .bak
    await usageStore.consumeDailyQuota("client_bak_test", 10, "2026-12-04");
    await usageStore.consumeDailyQuota("client_bak_test", 10, "2026-12-04");
    writeFileSync(join(dataDir, "usage.json"), "{broken-json", "utf8");

    const recoveredUsage = createUsageStore(storage, { maxCustomChaptersPerClient: 2 });
    assert.equal(recoveredUsage.getDailyUsed("client_bak_test", "2026-12-04"), 1);
    assert.equal(readdirSync(dataDir).some(name => name.startsWith("usage.json.corrupt.")), true);

    // Custom chapter per-client capacity limit
    await usageStore.upsertCustomChapter("client_cap_01", {
      chapterId: "c1", charId: "u1", no: 1, title: "一", price: 0,
      goal: { prompt: "目标一", keywords: ["词一"] }
    });
    await usageStore.upsertCustomChapter("client_cap_01", {
      chapterId: "c2", charId: "u1", no: 2, title: "二", price: 10,
      goal: { prompt: "目标二", keywords: ["词二"] }
    });
    await assert.rejects(
      () => usageStore.upsertCustomChapter("client_cap_01", {
        chapterId: "c3", charId: "u1", no: 3, title: "三", price: 10,
        goal: { prompt: "目标三", keywords: ["词三"] }
      }),
      error => error.code === "custom_chapter_limit_reached"
    );
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
