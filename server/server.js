const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { callProvider, rejectClientProvidedCredentials, resolveServerConnection } = require("./src/providers");
const { SEED_CHAPTER_CHAR, evaluateChapter } = require("./src/chapter-validation");
const { createStorage } = require("./src/storage");
const { createEventStore } = require("./src/events");
const { createUsageStore } = require("./src/usage");
const { buildDashboard, verifyAdminAccess } = require("./src/dashboard");
const { createMemoryStore, injectActiveMemoriesIntoMessages } = require("./src/memory");
const { createAccessGate } = require("./src/access-gate");

const projectRoot = path.resolve(__dirname, "..");
const configPath = path.join(__dirname, "config.json");
const packagePath = path.join(projectRoot, "package.json");

const BLOCKED_STATIC_DIRS = new Set(["server", "tests", "node_modules", "deliverables", "backups"]);
const BLOCKED_STATIC_FILES = new Set(["package.json", "package-lock.json", "HANDOFF.md", "README.md", "PACKAGE_MANIFEST.md", "DEPLOY_BETA.md"]);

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
  const envAccessCode = String(process.env.TEST_ACCESS_CODE || "").trim();
  const envProvider = String(process.env.AI_PROVIDER || "").trim();
  const envModel = String(process.env.AI_MODEL || "").trim();
  const envApiKey = String(process.env.AI_API_KEY || "").trim();
  const envFreeLimit = Number(process.env.FREE_DAILY_REQUEST_LIMIT);
  const envMemberLimit = Number(process.env.MEMBER_DAILY_REQUEST_LIMIT);
  const envGlobalLimit = Number(process.env.GLOBAL_DAILY_REQUEST_LIMIT);
  return {
    host: "127.0.0.1",
    adminAccessCode: "",
    testAccessCode: "",
    aiApiKey: "",
    ...fileConfig,
    ...(envHost ? { host: envHost } : {}),
    ...(Number.isInteger(envPort) && envPort > 0 ? { port: envPort } : {}),
    ...(envAdminCode ? { adminAccessCode: envAdminCode } : {}),
    ...(envAccessCode ? { testAccessCode: envAccessCode } : {}),
    ...(envProvider ? { provider: envProvider } : {}),
    ...(envModel ? { model: envModel } : {}),
    ...(envApiKey ? { aiApiKey: envApiKey } : {}),
    ...(Number.isInteger(envFreeLimit) && envFreeLimit > 0 ? { freeDailyRequestLimit: envFreeLimit } : {}),
    ...(Number.isInteger(envMemberLimit) && envMemberLimit > 0 ? { memberDailyRequestLimit: envMemberLimit } : {}),
    ...(Number.isInteger(envGlobalLimit) && envGlobalLimit > 0 ? { globalDailyRequestLimit: envGlobalLimit } : {}),
    ...overrides
  };
}

function sendJson(response, status, payload, extraHeaders = {}) {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "application/json; charset=utf-8",
    "x-content-type-options": "nosniff",
    ...extraHeaders
  });
  response.end(JSON.stringify(payload));
}

function sendHtml(response, status, html, extraHeaders = {}) {
  response.writeHead(status, {
    "cache-control": "no-store",
    "content-type": "text/html; charset=utf-8",
    "x-content-type-options": "nosniff",
    ...extraHeaders
  });
  response.end(html);
}

function publicConfig(config) {
  const freeDailyRequestLimit = Number(config.freeDailyRequestLimit) || Number(config.dailyRequestLimit) || 10;
  const memberDailyRequestLimit = Number(config.memberDailyRequestLimit) || 80;
  const {
    minReadSeconds,
    minValidTurns,
    maxOutputTokens,
    historyTurns,
    freeMemorySlots,
    memberMemorySlots
  } = config;
  return {
    minReadSeconds,
    minValidTurns,
    freeDailyRequestLimit,
    memberDailyRequestLimit,
    maxOutputTokens,
    historyTurns,
    freeMemorySlots,
    memberMemorySlots,
    accessGateEnabled: Boolean(config.testAccessCode && String(config.testAccessCode).trim())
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
  const accessGate = createAccessGate(config);

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");

    try {
      if (url.pathname === "/api/health") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        return sendJson(response, 200, { ok: true, service: "xinjian-intake", version });
      }

      if (url.pathname === "/api/auth/status") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        return sendJson(response, 200, {
          required: accessGate.enabled,
          authorized: accessGate.isAuthorized(request)
        });
      }

      if (url.pathname === "/api/auth/verify") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const body = await readBody(request);
        try {
          const verified = accessGate.verifyPasscode(request, body && body.accessCode);
          await eventStore.record({ type: "access_verified", clientId: "anonymous" });
          return sendJson(
            response,
            200,
            { ok: true },
            verified.cookieHeader ? { "set-cookie": verified.cookieHeader } : {}
          );
        } catch (authError) {
          await eventStore.record({
            type: "access_denied",
            clientId: "anonymous",
            meta: { status: authError.status || 401, errorCode: authError.code || "invalid_access_code" }
          });
          throw authError;
        }
      }

      if (url.pathname === "/api/auth/logout") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        return sendJson(response, 200, { ok: true }, { "set-cookie": accessGate.clearCookieHeader() });
      }

      if (url.pathname === "/api/dashboard") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        verifyAdminAccess(request, config);
        const dashboard = buildDashboard(eventStore.readAll(), config);
        return sendJson(response, 200, dashboard);
      }

      if (accessGate.enabled && !accessGate.isAuthorized(request)) {
        if (url.pathname.startsWith("/api/")) {
          return sendJson(response, 401, { error: "access_code_required", message: "请先输入内测访问口令" });
        }
        if ((request.method === "GET" || request.method === "HEAD") && (url.pathname === "/" || url.pathname === "/index.html")) {
          if (request.method === "HEAD") {
            response.writeHead(200, { "cache-control": "no-store", "content-type": "text/html; charset=utf-8" });
            return response.end();
          }
          return sendHtml(response, 200, accessGate.renderAccessGateHtml());
        }
        return sendJson(response, 401, { error: "access_code_required", message: "请先输入内测访问口令" });
      }

      if (url.pathname === "/api/config") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        return sendJson(response, 200, publicConfig(config));
      }

      if (url.pathname === "/api/events") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request);
        const body = await readBody(request);
        const items = body && Array.isArray(body.events) ? body.events : [body];
        const saved = await eventStore.recordClientEvents(clientId, items);
        return sendJson(response, 200, { ok: true, accepted: saved.length });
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

      if (url.pathname === "/api/chat") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const body = await readBody(request);
        rejectClientProvidedCredentials(body);
        const clientId = requireClientId(request);
        const messages = validateMessages(body.messages);
        const charId = String(body && body.charId || "").trim().slice(0, 80);
        const isMember = Boolean(body && body.isMember);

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

        const connection = resolveServerConnection(config, process.env);
        const freeLimit = Number(config.freeDailyRequestLimit) || Number(config.dailyRequestLimit) || 10;
        const memberLimit = Number(config.memberDailyRequestLimit) || 80;
        const userLimit = isMember ? memberLimit : freeLimit;
        const globalLimit = Number(config.globalDailyRequestLimit) || 2000;

        const quota = await usageStore.consumeDailyQuota(clientId, userLimit, globalLimit);
        if (!quota.allowed) {
          const errorCode = quota.reason === "global_limit_reached" ? "global_limit_reached" : "daily_limit_reached";
          await eventStore.record({
            type: "chat_rate_limited",
            clientId,
            day: quota.day,
            meta: {
              charId,
              provider: connection.provider.id,
              model: connection.model,
              member: isMember,
              ok: false,
              status: 429,
              errorCode
            }
          });
          return sendJson(response, 429, {
            error: errorCode,
            limit: userLimit,
            used: quota.used,
            remaining: quota.remaining,
            isMember
          });
        }

        const startedAt = Date.now();
        const effectiveMessages = (charId && memoryStore.hasAnyRecord(clientId, charId))
          ? injectActiveMemoriesIntoMessages(messages, memoryStore.listActive(clientId, charId))
          : messages;

        try {
          const result = await callProvider({
            ...connection,
            messages: effectiveMessages,
            maxTokens: config.maxOutputTokens,
            fetchImpl
          });
          const tokenCounts = extractTokenCounts(result.usage);
          await eventStore.record({
            type: "chat_request",
            clientId,
            day: quota.day,
            meta: {
              ...(charId ? { charId } : {}),
              provider: connection.provider.id,
              model: connection.model,
              member: isMember,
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
            usage: result.usage,
            quota: {
              used: quota.used,
              limit: userLimit,
              remaining: quota.remaining,
              isMember
            }
          });
        } catch (providerError) {
          await eventStore.record({
            type: "chat_request",
            clientId,
            day: quota.day,
            meta: {
              ...(charId ? { charId } : {}),
              provider: connection.provider.id,
              model: connection.model,
              member: isMember,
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

  server.locals = { storage, eventStore, usageStore, memoryStore, accessGate };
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
