const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { callProvider, publicProviders, validateConnection } = require("./src/providers");
const { SEED_CHAPTER_CHAR, evaluateChapter } = require("./src/chapter-validation");
const { createStorage } = require("./src/storage");
const { createEventStore } = require("./src/events");
const { createUsageStore } = require("./src/usage");
const { buildDashboard, verifyAdminAccess } = require("./src/dashboard");
const { createMemoryStore, injectActiveMemoriesIntoMessages } = require("./src/memory");

const projectRoot = path.resolve(__dirname, "..");
const configPath = path.join(__dirname, "config.json");
const packagePath = path.join(projectRoot, "package.json");

const BLOCKED_STATIC_DIRS = new Set(["server", "tests", "node_modules", "deliverables"]);
const BLOCKED_STATIC_FILES = new Set(["package.json", "package-lock.json", "HANDOFF.md", "README.md", "PACKAGE_MANIFEST.md"]);

const mimeTypes = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml"
};

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

function loadConfig(overrides = {}) {
  const fileConfig = readJson(configPath);
  const envHost = String(process.env.HOST || "").trim();
  const envPort = Number(process.env.PORT);
  const envAdminCode = String(process.env.ADMIN_ACCESS_CODE || "").trim();
  return {
    host: "127.0.0.1",
    adminAccessCode: "",
    ...fileConfig,
    ...(envHost ? { host: envHost } : {}),
    ...(Number.isInteger(envPort) && envPort > 0 ? { port: envPort } : {}),
    ...(envAdminCode ? { adminAccessCode: envAdminCode } : {}),
    ...overrides
  };
}

function sendJson(response, status, payload) {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff"
  });
  response.end(JSON.stringify(payload));
}

function publicConfig(config) {
  const {
    minReadSeconds,
    demoTurnsPerCharacter,
    minValidTurns,
    dailyRequestLimit,
    model,
    maxOutputTokens,
    historyTurns,
    freeMemorySlots,
    memberMemorySlots
  } = config;
  return {
    minReadSeconds,
    demoTurnsPerCharacter,
    minValidTurns,
    dailyRequestLimit,
    model,
    maxOutputTokens,
    historyTurns,
    freeMemorySlots,
    memberMemorySlots
  };
}

function requireClientId(request) {
  const clientId = String(request.headers["x-client-id"] || "").trim();
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(clientId)) {
    throw Object.assign(new Error("客户端标识无效"), { status: 400, code: "invalid_client_id" });
  }
  return clientId;
}

function extractTokenCounts(usage) {
  if (!usage || typeof usage !== "object") {
    return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }
  const promptTokens = Math.max(0, Number(usage.prompt_tokens) || 0);
  const completionTokens = Math.max(0, Number(usage.completion_tokens) || 0);
  const totalTokens = Math.max(0, Number(usage.total_tokens ?? (promptTokens + completionTokens)) || 0);
  return { promptTokens, completionTokens, totalTokens };
}

function readBody(request, limit = 20000) {
  return new Promise((resolve, reject) => {
    let raw = "";
    request.setEncoding("utf8");
    request.on("data", chunk => {
      raw += chunk;
      if (raw.length > limit) {
        reject(Object.assign(new Error("请求内容过大"), { status: 413, code: "payload_too_large" }));
        request.destroy();
      }
    });
    request.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); }
      catch { reject(Object.assign(new Error("请求格式无效"), { status: 400, code: "invalid_json" })); }
    });
    request.on("error", reject);
  });
}

function validateMessages(messages) {
  if (!Array.isArray(messages) || !messages.length || messages.length > 17) {
    throw Object.assign(new Error("对话历史格式无效"), { status: 400, code: "invalid_messages" });
  }
  return messages.map(message => {
    const role = message && message.role;
    const content = String(message && message.content || "").trim();
    if (!["system", "user", "assistant"].includes(role) || !content || content.length > 2400) {
      throw Object.assign(new Error("对话内容格式无效"), { status: 400, code: "invalid_message" });
    }
    return { role, content };
  });
}

function safeStaticPath(urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }
  const requested = decoded === "/" ? "index.html" : decoded.replace(/^\/+/, "");
  const absolute = path.resolve(projectRoot, requested);
  if (absolute !== projectRoot && !absolute.startsWith(projectRoot + path.sep)) return null;

  const relative = path.relative(projectRoot, absolute);
  const segments = relative.split(path.sep).filter(Boolean);
  if (!segments.length) return null;
  if (segments.some(segment => segment.startsWith("."))) return null;
  if (BLOCKED_STATIC_DIRS.has(segments[0])) return null;
  if (segments.length === 1 && BLOCKED_STATIC_FILES.has(segments[0])) return null;

  return absolute;
}

function serveStatic(request, response, url) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    sendJson(response, 405, { error: "method_not_allowed" });
    return;
  }

  const filePath = safeStaticPath(url.pathname);
  if (!filePath || !fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    sendJson(response, 404, { error: "not_found" });
    return;
  }

  response.writeHead(200, {
    "cache-control": "no-cache",
    "content-type": mimeTypes[path.extname(filePath).toLowerCase()] || "application/octet-stream",
    "x-content-type-options": "nosniff"
  });
  if (request.method === "HEAD") response.end();
  else fs.createReadStream(filePath).pipe(response);
}

function createAppServer(options = {}) {
  const config = loadConfig(options.config);
  const version = readJson(packagePath).version;
  const fetchImpl = options.fetchImpl || fetch;
  const storage = createStorage({
    dataDir: options.dataDir || config.dataDir || path.join(__dirname, "data"),
    maxEvents: config.maxEvents,
    maxEventBytes: config.maxEventBytes
  });
  const eventStore = createEventStore(storage);
  const usageStore = createUsageStore(storage, {
    maxCustomChaptersPerClient: config.maxCustomChaptersPerClient
  });
  const memoryStore = createMemoryStore(storage, {
    freeMemorySlots: config.freeMemorySlots,
    memberMemorySlots: config.memberMemorySlots
  });

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");

    try {
      if (url.pathname === "/api/health") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        return sendJson(response, 200, { ok: true, service: "xinjian-intake", version });
      }

      if (url.pathname === "/api/config") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        return sendJson(response, 200, publicConfig(config));
      }

      if (url.pathname === "/api/providers") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        return sendJson(response, 200, { providers: publicProviders() });
      }

      if (url.pathname === "/api/events") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request);
        const body = await readBody(request);
        const items = body && Array.isArray(body.events) ? body.events : [body];
        const saved = await eventStore.recordClientEvents(clientId, items);
        return sendJson(response, 200, { ok: true, accepted: saved.length });
      }

      if (url.pathname === "/api/dashboard") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        verifyAdminAccess(request, config);
        const dashboard = buildDashboard(eventStore.readAll(), config);
        return sendJson(response, 200, dashboard);
      }

      if (url.pathname === "/api/memory") {
        const clientId = requireClientId(request);
        if (request.method === "GET") {
          const charId = url.searchParams.get("charId");
          if (charId !== null && charId.trim() !== "") {
            const trimmed = charId.trim();
            return sendJson(response, 200, { charId: trimmed, memories: memoryStore.listActive(clientId, trimmed) });
          }
          return sendJson(response, 200, { byChar: memoryStore.listAllByClient(clientId) });
        }
        if (request.method === "POST") {
          const body = await readBody(request);
          const result = await memoryStore.addMemory(clientId, body);
          if (result.created) {
            await eventStore.record({
              type: "memory_add",
              clientId,
              meta: {
                charId: result.memory.charId,
                category: result.memory.category,
                source: result.memory.source,
                member: Boolean(body && body.isMember)
              }
            });
          }
          return sendJson(response, result.created ? 201 : 200, { ok: true, ...result });
        }
        return sendJson(response, 405, { error: "method_not_allowed" });
      }

      const memoryMatch = url.pathname.match(/^\/api\/memory\/([A-Za-z0-9_-]{2,80})$/);
      if (memoryMatch) {
        const clientId = requireClientId(request);
        const memoryId = memoryMatch[1];
        if (request.method === "PATCH") {
          const body = await readBody(request);
          const memory = await memoryStore.updateMemory(clientId, memoryId, body);
          await eventStore.record({
            type: "memory_edit",
            clientId,
            meta: {
              charId: memory.charId,
              category: memory.category
            }
          });
          return sendJson(response, 200, { ok: true, memory });
        }
        if (request.method === "DELETE") {
          const memory = await memoryStore.softDeleteMemory(clientId, memoryId);
          await eventStore.record({
            type: "memory_delete",
            clientId,
            meta: {
              charId: memory.charId,
              category: memory.category
            }
          });
          return sendJson(response, 200, {
            ok: true,
            deletedId: memory.id,
            deletedAt: memory.deletedAt
          });
        }
        return sendJson(response, 405, { error: "method_not_allowed" });
      }

      if (url.pathname === "/api/custom-chapters") {
        const clientId = requireClientId(request);
        if (request.method === "GET") {
          return sendJson(response, 200, { chapters: usageStore.listCustomChapters(clientId) });
        }
        if (request.method === "POST") {
          const body = await readBody(request);
          const chapter = await usageStore.upsertCustomChapter(clientId, body);
          await eventStore.record({
            type: "custom_chapter_upsert",
            clientId,
            meta: {
              chapterId: chapter.chapterId,
              charId: chapter.charId,
              no: chapter.no,
              price: chapter.price,
              keywordCount: chapter.goal.keywords.length
            }
          });
          return sendJson(response, 200, { ok: true, chapter });
        }
        return sendJson(response, 405, { error: "method_not_allowed" });
      }

      if (url.pathname === "/api/chapter/completions") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request);
        return sendJson(response, 200, { completions: usageStore.getChapterCompletions(clientId) });
      }

      if (url.pathname === "/api/chapter/complete") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request);
        const body = await readBody(request);
        const chapterId = String(body && body.chapterId || "").trim();
        const customChapter = usageStore.getCustomChapter(clientId, chapterId);
        const evaluation = evaluateChapter(
          { ...body, chapterId },
          config,
          customChapter && customChapter.goal ? customChapter.goal.keywords : null
        );
        const charId = SEED_CHAPTER_CHAR[chapterId] || (customChapter && customChapter.charId) || "";
        if (evaluation.eligible) {
          await usageStore.recordChapterCompletion(clientId, chapterId, evaluation, { charId });
        }
        await eventStore.record({
          type: "chapter_complete",
          clientId,
          meta: {
            chapterId,
            charId,
            eligible: evaluation.eligible,
            readMet: evaluation.readMet,
            goalMet: evaluation.goalMet,
            validTurns: evaluation.validTurns,
            readSeconds: evaluation.readSeconds
          }
        });
        return sendJson(response, 200, evaluation);
      }

      if (url.pathname === "/api/provider/test" || url.pathname === "/api/chat") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const body = await readBody(request);
        const connection = validateConnection(body);
        const isTest = url.pathname === "/api/provider/test";
        const messages = isTest
          ? [{ role: "user", content: "请只回复：连接成功" }]
          : validateMessages(body.messages);
        const rawClientId = String(request.headers["x-client-id"] || "").trim();
        const clientId = isTest
          ? (/^[A-Za-z0-9_-]{8,80}$/.test(rawClientId) ? rawClientId : "anonymous")
          : requireClientId(request);
        const charId = String(body && body.charId || "").trim().slice(0, 80);

        let quota = null;
        if (!isTest) {
          const lastUser = [...messages].reverse().find(message => message.role === "user");
          const crisisWords = ["自杀", "不想活", "想死", "轻生", "自残", "结束生命", "活着没意思"];
          if (lastUser && crisisWords.some(word => lastUser.content.includes(word))) {
            await eventStore.record({
              type: "crisis_blocked",
              clientId,
              meta: { charId, source: "server" }
            });
            return sendJson(response, 422, { error: "crisis_blocked", message: "该消息需要显示危机支持信息" });
          }

          quota = await usageStore.consumeDailyQuota(clientId, config.dailyRequestLimit);
          if (!quota.allowed) {
            await eventStore.record({
              type: "chat_rate_limited",
              clientId,
              day: quota.day,
              meta: {
                charId,
                provider: connection.provider.id,
                model: connection.model,
                ok: false,
                status: 429,
                errorCode: "daily_limit_reached"
              }
            });
            return sendJson(response, 429, { error: "daily_limit_reached", limit: config.dailyRequestLimit });
          }
        }

        const startedAt = Date.now();
        const effectiveMessages = (!isTest && charId && memoryStore.hasAnyRecord(clientId, charId))
          ? injectActiveMemoriesIntoMessages(messages, memoryStore.listActive(clientId, charId))
          : messages;

        try {
          const result = await callProvider({
            ...connection,
            messages: effectiveMessages,
            maxTokens: isTest ? 16 : config.maxOutputTokens,
            fetchImpl
          });
          const tokenCounts = extractTokenCounts(result.usage);
          await eventStore.record({
            type: isTest ? "provider_test" : "chat_request",
            clientId,
            ...(quota ? { day: quota.day } : {}),
            meta: {
              ...(charId ? { charId } : {}),
              provider: connection.provider.id,
              model: connection.model,
              ok: true,
              status: 200,
              latencyMs: Date.now() - startedAt,
              ...tokenCounts
            }
          });
          return sendJson(response, 200, {
            ok: true,
            provider: connection.provider.id,
            model: connection.model,
            text: result.text,
            usage: result.usage
          });
        } catch (providerError) {
          await eventStore.record({
            type: isTest ? "provider_test" : "chat_request",
            clientId,
            ...(quota ? { day: quota.day } : {}),
            meta: {
              ...(charId ? { charId } : {}),
              provider: connection.provider.id,
              model: connection.model,
              ok: false,
              status: providerError.status || 502,
              errorCode: providerError.code || "provider_error",
              latencyMs: Date.now() - startedAt
            }
          });
          throw providerError;
        }
      }

      if (url.pathname.startsWith("/api/")) {
        return sendJson(response, 404, { error: "api_not_found" });
      }

      return serveStatic(request, response, url);
    } catch (error) {
      const status = error.status || 500;
      return sendJson(response, status, {
        error: error.code || "internal_error",
        message: status >= 500 && !error.code ? "服务暂时不可用" : error.message
      });
    }
  });

  server.locals = { storage, eventStore, usageStore, memoryStore };
  return server;
}

if (require.main === module) {
  const config = loadConfig();
  const server = createAppServer({ config });
  server.listen(config.port, config.host, () => {
    console.log(`心笺内测服务已启动：http://${config.host}:${config.port}`);
  });
}

module.exports = { createAppServer, loadConfig, publicConfig, safeStaticPath, validateMessages };
