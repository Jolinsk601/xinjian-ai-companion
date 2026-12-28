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

async function startMemoryServer(dataDir, extra = {}) {
  const server = createAppServer({
    dataDir,
    config: { port: 0, sessionSecret: "xinjian-test-session-secret", aiApiKey: "sk-server-mem-key",  ...(extra.config || {}) },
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

test("memory CRUD enforces clientId+charId isolation, 5 categories, soft delete audit and privacy in events.jsonl", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-mem-crud-"));
  try {
    const srv = await startMemoryServer(dataDir, { config: { adminAccessCode: "adm_mem_test" } });
    const u1Headers = { "content-type": "application/json", "cookie": testCookie("client_mem_u001") };
    const u2Headers = { "content-type": "application/json", "cookie": testCookie("client_mem_u002") };

    try {
      // Create across categories
      const createRes = await fetch(`${srv.baseUrl}/api/memory`, {
        method: "POST",
        headers: u1Headers,
        body: JSON.stringify({
          charId: "lin",
          text: "我叫阿雪_私密记忆正文",
          category: "identity",
          source: "auto"
        })
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()).memory;
      assert.equal(created.category, "identity");
      assert.equal(created.deletedAt, null);
      assert.equal(typeof created.createdAt, "number");

      // Reject invalid category
      const badCat = await fetch(`${srv.baseUrl}/api/memory`, {
        method: "POST",
        headers: u1Headers,
        body: JSON.stringify({ charId: "lin", text: "测试分类", category: "unknown_cat" })
      });
      assert.equal(badCat.status, 400);

      // Cross-client isolation: u2 cannot view, edit or delete u1's memory
      const u2List = await (await fetch(`${srv.baseUrl}/api/memory?charId=lin`, { headers: u2Headers })).json();
      assert.deepEqual(u2List.memories, []);
      assert.equal((await fetch(`${srv.baseUrl}/api/memory/${created.id}`, {
        method: "PATCH",
        headers: u2Headers,
        body: JSON.stringify({ text: "篡改尝试" })
      })).status, 404);
      assert.equal((await fetch(`${srv.baseUrl}/api/memory/${created.id}`, {
        method: "DELETE",
        headers: u2Headers
      })).status, 404);

      // Edit memory text & category
      const patchRes = await fetch(`${srv.baseUrl}/api/memory/${created.id}`, {
        method: "PATCH",
        headers: u1Headers,
        body: JSON.stringify({ text: "我在做独立开发者_编辑后私密正文", category: "life" })
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()).memory;
      assert.equal(patched.text, "我在做独立开发者_编辑后私密正文");
      assert.equal(patched.category, "life");
      assert.equal(patched.updatedAt >= created.createdAt, true);

      // Soft delete
      const delRes = await fetch(`${srv.baseUrl}/api/memory/${created.id}`, {
        method: "DELETE",
        headers: u1Headers
      });
      assert.equal(delRes.status, 200);
      const delBody = await delRes.json();
      assert.equal(typeof delBody.deletedAt, "number");

      // Active GET excludes soft-deleted item
      const afterDel = await (await fetch(`${srv.baseUrl}/api/memory?charId=lin`, { headers: u1Headers })).json();
      assert.deepEqual(afterDel.memories, []);

      // Raw memories.json keeps soft-deleted audit record; events.jsonl has ops/categories ONLY and zero memory text
      const rawMemories = JSON.parse(readFileSync(join(dataDir, "memories.json"), "utf8"));
      const storedRecord = rawMemories.byClient.client_mem_u001.lin.episodicEvents[0];
      assert.equal(storedRecord.id, created.id);
      assert.equal(typeof storedRecord.deletedAt, "number");

      const rawEvents = readFileSync(join(dataDir, "events.jsonl"), "utf8");
      assert.equal(rawEvents.includes("私密记忆正文"), false);
      assert.equal(rawEvents.includes("编辑后私密正文"), false);
      assert.match(rawEvents, /"type":"memory_add"/);
      assert.match(rawEvents, /"type":"memory_edit"/);
      assert.match(rawEvents, /"type":"memory_delete"/);
    } finally {
      await srv.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("memory enforces 5 free vs 25 member slots per charId and recovers memories.json from .bak on corruption", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-mem-quota-"));
  try {
    const srv = await startMemoryServer(dataDir, { config: { memberClientIds: ["client_mem_member"] } });
    const headers = { "content-type": "application/json", "cookie": testCookie("client_mem_quota") };
    const memberHeaders = { "content-type": "application/json", "cookie": testCookie("client_mem_member") };
    try {
      // Free user adds 7 items -> active capped at latest 5
      for (let i = 1; i <= 7; i += 1) {
        await fetch(`${srv.baseUrl}/api/memory`, {
          method: "POST",
          headers,
          body: JSON.stringify({ charId: "lin", text: `普通记忆_${i}`, category: "manual", isMember: false })
        });
      }
      const freeList = await (await fetch(`${srv.baseUrl}/api/memory?charId=lin`, { headers })).json();
      assert.equal(freeList.memories.length, 5);
      assert.equal(freeList.memories[0].text, "普通记忆_3");
      assert.equal(freeList.memories[4].text, "普通记忆_7");


      // Client-declared isMember cannot expand the free user's slots
      for (let i = 1; i <= 6; i += 1) {
        await fetch(`${srv.baseUrl}/api/memory`, {
          method: "POST",
          headers,
          body: JSON.stringify({ charId: "xia", text: `伪造会员_${i}`, category: "manual", isMember: true })
        });
      }
      const spoofedList = await (await fetch(`${srv.baseUrl}/api/memory?charId=xia`, { headers })).json();
      assert.equal(spoofedList.memories.length, 5);

      // Member user (server whitelist) on character "shen" can store > 5 (up to 25)
      for (let i = 1; i <= 9; i += 1) {
        await fetch(`${srv.baseUrl}/api/memory`, {
          method: "POST",
          headers: memberHeaders,
          body: JSON.stringify({ charId: "shen", text: `会员记忆_${i}`, category: "preference", isMember: true })
        });
      }
      const memberList = await (await fetch(`${srv.baseUrl}/api/memory?charId=shen`, { headers: memberHeaders })).json();
      assert.equal(memberList.memories.length, 9);

    } finally {
      await srv.close();
    }

    // Corrupt memories.json and boot a new server -> recovers from memories.json.bak
    writeFileSync(join(dataDir, "memories.json"), "{corrupted_memories_file", "utf8");
    const recoveredSrv = await startMemoryServer(dataDir);
    try {
      const checkRes = await (await fetch(`${recoveredSrv.baseUrl}/api/memory?charId=shen`, {
        headers: { "cookie": testCookie("client_mem_member") }
      })).json();
      assert.equal(checkRes.memories.length, 8);
      assert.equal(readdirSync(dataDir).some(name => name.startsWith("memories.json.corrupt.")), true);
    } finally {
      await recoveredSrv.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test("soft-deleted memory is never recalled across 3 consecutive chat turns", async () => {
  const dataDir = mkdtempSync(join(tmpdir(), "xinjian-mem-recall-"));
  const outboundSystemPrompts = [];

  const mockProvider = async (_url, options) => {
    const payload = JSON.parse(options.body);
    const sys = payload.messages.find(m => m.role === "system");
    if (sys && sys.content.includes("你是林晏")) outboundSystemPrompts.push(sys.content);
    return new Response(JSON.stringify({
      choices: [{ message: { content: "好的，我在听。" } }],
      usage: { total_tokens: 20 }
    }), { status: 200, headers: { "content-type": "application/json" } });
  };

  try {
    const srv = await startMemoryServer(dataDir, { fetchImpl: mockProvider });
    const headers = { "content-type": "application/json", "cookie": testCookie("client_recall_check") };
    try {
      const keepRes = await (await fetch(`${srv.baseUrl}/api/memory`, {
        method: "POST",
        headers,
        body: JSON.stringify({ charId: "lin", text: "我喜欢燕麦拿铁", category: "preference", source: "auto" })
      })).json();
      const deleteTargetRes = await (await fetch(`${srv.baseUrl}/api/memory`, {
        method: "POST",
        headers,
        body: JSON.stringify({ charId: "lin", text: "我的暗号是青鸟_删后绝不召回", category: "identity", source: "manual" })
      })).json();

      assert.equal(keepRes.ok, true);
      const targetId = deleteTargetRes.memory.id;

      // Turn 0 (before deletion): both memories are recalled in outbound system prompt
      await fetch(`${srv.baseUrl}/api/chat`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          charId: "lin",
          messages: [
            { role: "user", content: "你还记得我的习惯和暗号吗？" }
          ]
        })
      });
      assert.equal(outboundSystemPrompts[0].includes("我喜欢燕麦拿铁"), true);
      assert.equal(outboundSystemPrompts[0].includes("我的暗号是青鸟_删后绝不召回"), true);

      // Soft-delete target memory
      const delRes = await fetch(`${srv.baseUrl}/api/memory/${targetId}`, { method: "DELETE", headers });
      assert.equal(delRes.status, 200);

      // Consecutive 3 turns after deletion: server-assembled prompt must not recall deleted memory
      const turnInputs = [
        { user: "第一轮：今天下雨了，你还记得我喜欢什么吗" },
        { user: "第二轮：推荐一杯热饮吧，我喜欢燕麦拿铁" },
        { user: "第三轮：我喜欢燕麦拿铁，你还记得我的暗号吗" }
      ];

      for (const turn of turnInputs) {
        const chatRes = await fetch(`${srv.baseUrl}/api/chat`, {
          method: "POST",
          headers,
          body: JSON.stringify({
            charId: "lin",
            messages: [
              { role: "user", content: turn.user }
            ]
          })
        });
        assert.equal(chatRes.status, 200);
      }

      assert.equal(outboundSystemPrompts.length, 4);
      for (const turnIndex of [1, 2, 3]) {
        assert.equal(
          outboundSystemPrompts[turnIndex].includes("我的暗号是青鸟_删后绝不召回"),
          false,
          `deleted memory leaked on turn ${turnIndex}`
        );
        assert.equal(
          outboundSystemPrompts[turnIndex].includes("我喜欢燕麦拿铁"),
          true,
          `active memory missing on turn ${turnIndex}`
        );
      }
    } finally {
      await srv.close();
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true });
  }
});
