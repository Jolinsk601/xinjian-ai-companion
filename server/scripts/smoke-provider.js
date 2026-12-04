const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createAppServer } = require("../server");

async function main() {
  const provider = String(process.env.PROVIDER || "deepseek").trim();
  const model = String(process.env.MODEL || "").trim();
  const apiKey = String(process.env.API_KEY || "").trim();

  if (!apiKey || !model) {
    console.error("用法：PROVIDER=deepseek MODEL=deepseek-chat API_KEY=sk-... npm run smoke:provider");
    console.error("说明：密钥仅在当前进程内存中使用，不会写入任何文件或日志。");
    process.exit(1);
  }

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "xinjian-smoke-"));
  const server = createAppServer({ dataDir, config: { port: 0 } });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const baseUrl = `http://127.0.0.1:${server.address().port}`;

  try {
    const t0 = Date.now();
    const testRes = await fetch(`${baseUrl}/api/provider/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ provider, model, apiKey })
    });
    const testBody = await testRes.json();
    if (!testRes.ok) {
      throw new Error(`连接测试失败 (${testRes.status}): ${testBody.message || testBody.error}`);
    }

    const t1 = Date.now();
    const chatRes = await fetch(`${baseUrl}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-client-id": "client_smoke_check" },
      body: JSON.stringify({
        provider,
        model,
        apiKey,
        charId: "lin",
        messages: [
          { role: "system", content: "你是林晏，深夜咖啡馆店长，说话温和简短，不超过30字。" },
          { role: "user", content: "今晚下雨了，有热可可吗？" }
        ]
      })
    });
    const chatBody = await chatRes.json();
    if (!chatRes.ok) {
      throw new Error(`对话冒烟失败 (${chatRes.status}): ${chatBody.message || chatBody.error}`);
    }

    console.log(JSON.stringify({
      ok: true,
      provider: chatBody.provider,
      model: chatBody.model,
      testLatencyMs: t1 - t0,
      chatLatencyMs: Date.now() - t1,
      usage: chatBody.usage,
      sampleReplyLength: String(chatBody.text || "").length
    }, null, 2));
  } finally {
    await new Promise(resolve => server.close(resolve));
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
}

main().catch(error => {
  console.error(error.message || "真实模型冒烟失败");
  process.exit(1);
});
