import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createSessionManager } = require("../server/src/session.js");
const testSession = createSessionManager({ sessionSecret: "xinjian-test-session-secret" });
const testCookie = id => `xinjian_session=${testSession.sign(id)}`;
const { createAppServer } = require("../server/server.js");
const { buildDashboard } = require("../server/src/dashboard.js");

async function withDashboardServer(run, extra = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-dash-"));
  const server = createAppServer({
    dataDir,
    config: { port: 0, sessionSecret: "xinjian-test-session-secret", aiApiKey: "sk-server-dash-key", freeDailyRequestLimit: 1, memberDailyRequestLimit: 5,  ...(extra.config || {}) },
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

test("dashboard endpoint enforces admin passcode and never leaks adminAccessCode in /api/config", async () => {
  await withDashboardServer(async baseUrl => {
    const res = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(res.status, 503);
  });

  await withDashboardServer(async baseUrl => {
    const cfg = await (await fetch(`${baseUrl}/api/config`)).json();
    assert.equal("adminAccessCode" in cfg, false);

    const noHeader = await fetch(`${baseUrl}/api/dashboard`);
    assert.equal(noHeader.status, 401);

    const wrongHeader = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { "x-admin-code": "wrong-passcode" }
    });
    assert.equal(wrongHeader.status, 401);

    const okRes = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { "x-admin-code": "adm_secret_2026" }
    });
    assert.equal(okRes.status, 200);
  }, { config: { adminAccessCode: "adm_secret_2026" } });
});

test("POST /api/events rejects server-only types and strips sensitive fields", async () => {
  await withDashboardServer(async (baseUrl, { dataDir }) => {
    const headers = { "content-type": "application/json", "cookie": testCookie("client_sec_0001") };

    const spoofAttempt = await fetch(`${baseUrl}/api/events`, {
      method: "POST",
      headers,
      body: JSON.stringify({ type: "chapter_complete", eligible: true, chapterId: "lin-1" })
    });
    assert.equal(spoofAttempt.status, 400);

    const accepted = await fetch(`${baseUrl}/api/events`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        type: "quota_to_member_click",
        provider: "deepseek",
        model: "deepseek-chat",
        apiKey: "sk-never-persist-this-123456",
        adminAccessCode: "adm_secret_2026",
        text: "绝密对话正文"
      })
    });
    assert.equal(accepted.status, 200);

    const rawJsonl = readFileSync(join(dataDir, "events.jsonl"), "utf8");
    assert.equal(rawJsonl.includes("sk-never-persist-this-123456"), false);
    assert.equal(rawJsonl.includes("adm_secret_2026"), false);
    assert.equal(rawJsonl.includes("绝密对话正文"), false);
  }, { config: { adminAccessCode: "adm_secret_2026" } });
});

test("dashboard computes all 14 core metrics and valid-only creator earnings with 0 recomputation error", async () => {
  const mockProvider = async () => new Response(JSON.stringify({
    choices: [{ message: { content: "今晚燕麦拿铁刚好。" } }],
    usage: { prompt_tokens: 30, completion_tokens: 20, total_tokens: 50 }
  }), { status: 200, headers: { "content-type": "application/json" } });

  await withDashboardServer(async (baseUrl, { dataDir }) => {
    const postClientEvents = (clientId, events) => fetch(`${baseUrl}/api/events`, {
      method: "POST",
      headers: { "content-type": "application/json", "cookie": testCookie(clientId) },
      body: JSON.stringify({ events })
    });

    // User 1: Full funnel + demo -> BYOK + real chat + goal complete + valid unlock + support + subscribe + memory ops
    await postClientEvents("client_u1_full", [
      { type: "visit" },
      { type: "character_view", charId: "lin", creatorId: "c1" },
      { type: "chapter_read_start", chapterId: "lin-1", charId: "lin", no: 1 },
      { type: "chapter_read_met", chapterId: "lin-1", charId: "lin", readSeconds: 45 },
      { type: "chat_enter", charId: "lin", chapterId: "lin-1" },
      { type: "memory_add", charId: "lin", category: "identity" },
      { type: "memory_add", charId: "lin", category: "preference" },
      { type: "memory_delete", charId: "lin", category: "preference" }
    ]);
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "cookie": testCookie("client_u1_full") },
      body: JSON.stringify({
        charId: "lin",
        messages: [{ role: "user", content: "我想喝一杯燕麦拿铁" }]
      })
    });
    // User 1 hits free daily limit (1), then subscribes -> counts toward quotaToMemberUsers
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "cookie": testCookie("client_u1_full") },
      body: JSON.stringify({ charId: "lin", messages: [{ role: "user", content: "再来一句" }] })
    });
    assert.equal((await fetch(`${baseUrl}/api/story/visit`, {
      method: "POST", headers: { "content-type": "application/json", "cookie": testCookie("client_u1_full") },
      body: JSON.stringify({ chapterId: "lin-1" })
    })).status, 200);
    for (const choiceId of ["talk_today", "decline_umbrella"]) {
      const choice = await fetch(`${baseUrl}/api/story`, {
        method: "POST",
        headers: { "content-type": "application/json", "cookie": testCookie("client_u1_full") },
        body: JSON.stringify({ chapterId: "lin-1", choiceId })
      });
      assert.equal(choice.status, 200);
    }
    await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST",
      headers: { "content-type": "application/json", "cookie": testCookie("client_u1_full") },
      body: JSON.stringify({ chapterId: "lin-1", readSeconds: 46, userTurns: ["我想喝一杯燕麦拿铁"] })
    });
    await postClientEvents("client_u1_full", [
      { type: "unlock", chapterId: "lin-2", prevChapterId: "lin-1", charId: "lin", creatorId: "c1", coins: 30 },
      { type: "support", creatorId: "c1", coins: 180 },
      { type: "subscribe", rmb: 30 }
    ]);

    // User 2: Completes xia-1 via 3 valid turns (no keyword goal), stays in demo, no paid unlock
    await postClientEvents("client_u2_turns", [
      { type: "visit" },
      { type: "character_view", charId: "xia", creatorId: "c3" },
      { type: "chapter_read_start", chapterId: "xia-1", charId: "xia", no: 1 },
      { type: "chat_enter", charId: "xia", chapterId: "xia-1" },
    ]);
    // User 1 hits free daily limit (1), then subscribes -> counts toward quotaToMemberUsers
    await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "cookie": testCookie("client_u1_full") },
      body: JSON.stringify({ charId: "lin", messages: [{ role: "user", content: "再来一句" }] })
    });
    await fetch(`${baseUrl}/api/chapter/complete`, {
      method: "POST",
      headers: { "content-type": "application/json", "cookie": testCookie("client_u2_turns") },
      body: JSON.stringify({
        chapterId: "xia-1",
        readSeconds: 45,
        userTurns: ["今天天气真不错呀", "这边的办公环境很好", "下午还有很多事情做"]
      })
    });

    // User 3: Views shen, attempts forged unlock of shen-2 without completing shen-1
    await postClientEvents("client_u3_forged", [
      { type: "visit" },
      { type: "character_view", charId: "shen", creatorId: "c2" },
      { type: "unlock", chapterId: "shen-2", prevChapterId: "shen-1", charId: "shen", creatorId: "c2", coins: 30 }
    ]);

    // User 4: Bounces after visit
    await postClientEvents("client_u4_bounce", [{ type: "visit" }]);

    const res = await fetch(`${baseUrl}/api/dashboard`, {
      headers: { "x-admin-code": "adm_secret_2026" }
    });
    assert.equal(res.status, 200);
    const dash = await res.json();

    // Recompute directly from raw events.jsonl on disk and verify 0 discrepancy
    const rawEvents = readFileSync(join(dataDir, "events.jsonl"), "utf8")
      .trim()
      .split("\n")
      .map(line => JSON.parse(line));
    const recomputed = buildDashboard(rawEvents, { minValidTurns: 3 });

    assert.deepEqual(dash.funnel, recomputed.funnel);
    assert.deepEqual(dash.quotaAndCost, recomputed.quotaAndCost);
    assert.deepEqual(dash.models, recomputed.models);
    assert.deepEqual(dash.memory, recomputed.memory);
    assert.deepEqual(dash.monetization, recomputed.monetization);

    // Check exact 14 metric numbers
    assert.equal(dash.funnel.visitors, 4);
    assert.equal(dash.funnel.characterViewRate, 75);
    assert.equal(dash.funnel.readStartRate, 50);
    assert.equal(dash.funnel.read45sRate, 50);
    assert.equal(dash.funnel.chatEnterRate, 50);
    assert.equal(dash.funnel.goalMetRate, 25);
    assert.equal(dash.funnel.threeValidTurnsRate, 25);
    assert.equal(dash.funnel.validChapterCompleteRate, 50);
    assert.equal(dash.funnel.nextChapterUnlockRate, 25);
    assert.equal(dash.quotaAndCost.freeQuotaExhaustedUsers, 1);
    assert.equal(dash.quotaAndCost.quotaToMemberUsers, 1);
    assert.equal(dash.quotaAndCost.quotaToMemberRate, 100);
    assert.equal(dash.quotaAndCost.activeModelUsers, 1);
    assert.equal(dash.quotaAndCost.avgCostPerUserRmb > 0, true);
    assert.equal(dash.models.totalCalls, 1);
    assert.equal(dash.models.successRate, 100);
    assert.equal(dash.models.totalTokens, 50);
    assert.deepEqual(
      { add: dash.memory.additions, edit: dash.memory.edits, del: dash.memory.deletions },
      { add: 2, edit: 0, del: 1 }
    );
    assert.equal(dash.monetization.membershipRate, 25);
    assert.equal(dash.monetization.validUnlocks, 1);
    assert.equal(dash.monetization.invalidUnlocks, 1);
    assert.equal(dash.monetization.supportRate, 25);

    const c1Earnings = dash.monetization.creatorEarnings.find(item => item.creatorId === "c1");
    const c2Earnings = dash.monetization.creatorEarnings.find(item => item.creatorId === "c2");
    assert.equal(c1Earnings.shareRmb, 16.5);
    assert.equal(c2Earnings, undefined);
  }, { config: { adminAccessCode: "adm_secret_2026" }, fetchImpl: mockProvider });
});
