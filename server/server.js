const fs = require("node:fs");
const crypto = require("node:crypto");
const http = require("node:http");
const path = require("node:path");
const { callProvider, rejectClientProvidedCredentials, resolveServerConnection } = require("./src/providers");
const { SEED_CHAPTER_CHAR, evaluateChapter } = require("./src/chapter-validation");
const { createStorage } = require("./src/storage");
const { createEventStore } = require("./src/events");
const { createUsageStore } = require("./src/usage");
const { STORY_OPTIONS, enforceBoundary, proposeStoryChoice } = require("./src/story");
const { buildDashboard, verifyAdminAccess } = require("./src/dashboard");
const {
  createMemoryStore,
  buildExtractionPrompt,
  buildRollingSummaryPrompt,
  extractMemoriesWithRules,
  parseExtractionOutput,
  summarizeRoundsWithRules
} = require("./src/memory");
const { createAccessGate } = require("./src/access-gate");
const { createMembershipStore } = require("./src/membership");
const { createSessionManager } = require("./src/session");
const { removeClientFromBackup } = require("./src/delete-backups");
const { createRateLimiter } = require("./src/rate-limit");
const { detectCrisis } = require("./src/safety");
const {
  composeChatContext,
  finalizeChatSuggestions,
  getSeedChapter,
  loadSeedData,
  normalizeCustomChapter,
  parseChatReply
} = require("./src/prompt");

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

function splitEnvList(value) {
  return String(value || "").split(",").map(item => item.trim()).filter(Boolean);
}

function parseBooleanEnv(value) {
  const raw = String(value || "").trim().toLowerCase();
  if (!raw) return undefined;
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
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
  const envSessionSecret = String(process.env.SESSION_SECRET || "").trim();
  const envMemberClientIds = splitEnvList(process.env.MEMBER_CLIENT_IDS);
  const envMemberRedemptionCodes = splitEnvList(process.env.MEMBER_REDEMPTION_CODES);
  const envTrustProxy = parseBooleanEnv(process.env.TRUST_PROXY);
  return {
    host: "127.0.0.1",
    adminAccessCode: "",
    testAccessCode: "",
    aiApiKey: "",
    sessionSecret: "",
    memberClientIds: [],
    memberRedemptionCodes: [],
    memberDurationDays: 30,
    trustProxy: false,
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
    ...(envSessionSecret ? { sessionSecret: envSessionSecret } : {}),
    ...(envMemberClientIds.length ? { memberClientIds: envMemberClientIds } : {}),
    ...(envMemberRedemptionCodes.length ? { memberRedemptionCodes: envMemberRedemptionCodes } : {}),
    ...(envTrustProxy !== undefined ? { trustProxy: envTrustProxy } : {}),
    ...overrides
  };
}

function isLoopbackHost(host) {
  const value = String(host || "").trim().toLowerCase();
  return value === "127.0.0.1" || value === "localhost" || value === "::1" || value === "[::1]";
}

function assertSafeExposure(config) {
  if (isLoopbackHost(config.host)) return;
  if (String(config.testAccessCode || "").trim()) return;
  throw Object.assign(
    new Error(`拒绝在公网地址 ${config.host} 上无口令启动：请设置 TEST_ACCESS_CODE（或改回 HOST=127.0.0.1）`),
    { code: "test_access_code_required" }
  );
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
  if (!Array.isArray(messages) || !messages.length || messages.length > 121) {
    throw Object.assign(new Error("对话历史格式无效"), { status: 400, code: "invalid_messages" });
  }
  return messages.map(message => {
    const role = message && message.role;
    const content = String(message && message.content || "").trim();
    if (role === "system") {
      throw Object.assign(new Error("客户端不能传入 system 消息，角色设定与安全规则由服务端统一组装"), {
        status: 400,
        code: "client_system_not_allowed"
      });
    }
    if (!["user", "assistant"].includes(role) || !content || content.length > 2400) {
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
  assertSafeExposure(config);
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
  const membershipStore = createMembershipStore(storage, {
    whitelist: config.memberClientIds,
    redemptionCodes: config.memberRedemptionCodes,
    memberDurationDays: config.memberDurationDays
  });
  const secretPath = storage.resolveFile("session-secret");
  if (!config.sessionSecret && !process.env.SESSION_SECRET) {
    try { fs.writeFileSync(secretPath, crypto.randomBytes(32).toString("hex"), { flag: "wx", mode: 0o600 }); }
    catch (error) { if (error.code !== "EEXIST") throw error; }
  }
  const sessionManager = createSessionManager({
    ...config, sessionSecret: config.sessionSecret || (!process.env.SESSION_SECRET ? fs.readFileSync(secretPath, "utf8").trim() : "")
  }, process.env);
  const revokedState = storage.readJsonSync("revoked-sessions.json", { hashes: [] });
  const revoked = new Set(Array.isArray(revokedState.hashes) ? revokedState.hashes : []);
  const deleting = new Set();
  const activeWrites = new Map();
  const sessionHash = id => crypto.createHmac("sha256", sessionManager.secret).update(id).digest("hex");
  const rateLimiter = createRateLimiter();
  const seedData = loadSeedData();
  const rateLimits = Object.assign({
    eventsPerMinute: 60,
    memoryWritesPerMinute: 60,
    chapterCompletePerMinute: 30,
    membershipRedeemPerMinute: 10
  }, config.rateLimits || {});

  function requireClientId(request) {
    const clientId = sessionManager.resolve(request).clientId;
    if (!clientId || !/^[A-Za-z0-9_-]{8,80}$/.test(clientId) || revoked.has(sessionHash(clientId)) || deleting.has(clientId)) {
      throw Object.assign(new Error("请先建立安全会话"), { status: 401, code: "session_required" });
    }
    return clientId;
  }

  function enforceRateLimit(kind, clientId, request, limit) {
    const ip = (request.socket && request.socket.remoteAddress) || "unknown";
    const verdict = rateLimiter.hit(`${kind}:${clientId}:${ip}`, limit);
    if (!verdict.allowed) {
      throw Object.assign(new Error("操作过于频繁，请稍后再试"), {
        status: 429,
        code: "rate_limited",
        retryAfterMs: verdict.retryAfterMs
      });
    }
  }

  let memoryQueue = Promise.resolve();

  function scheduleMemoryTask(task) {
    const run = memoryQueue.then(task, task);
    memoryQueue = run.catch(() => {});
    return run;
  }

  async function requestExtractionOperations(connection, { memoryState, userTexts, chapterId }) {
    const result = await callProvider({
      ...connection,
      messages: buildExtractionPrompt({ memoryState, userTexts, chapterId }),
      maxTokens: 900,
      temperature: 0.2,
      responseFormat: { type: "json_object" },
      fetchImpl
    });
    return parseExtractionOutput(result.text);
  }

  async function requestRollingSummary(connection, plan, maxTokens = 400) {
    const result = await callProvider({
      ...connection,
      messages: buildRollingSummaryPrompt({
        previousSummary: plan.previousSummary,
        rounds: plan.rounds,
        maxTokens
      }),
      maxTokens: 700,
      temperature: 0.2,
      fetchImpl
    });
    return String(result.text || "").trim();
  }

  async function runMemoryUpdate({ clientId, charId, messages, chapterId, connection }) {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(charId)) return;
    const userMessages = (Array.isArray(messages) ? messages : [])
      .filter(message => message && message.role === "user")
      .map(message => String(message.content || "").trim())
      .filter(Boolean);
    if (!userMessages.length) return;
    if (userMessages.some(text => detectCrisis(text))) return;
    const lastUserText = userMessages[userMessages.length - 1];
    const turnInfo = memoryStore.recordUserTurn(clientId, charId, {
      historyRounds: userMessages.length,
      lastUserText
    });
    try {
      const summaryPlan = memoryStore.planRollingSummary(clientId, charId, { messages });
      if (summaryPlan) {
        let summaryText = "";
        if (connection) {
          try {
            summaryText = await requestRollingSummary(connection, summaryPlan, 400);
          } catch (error) {
            summaryText = "";
          }
        }
        if (!summaryText) {
          summaryText = summarizeRoundsWithRules(summaryPlan.rounds, summaryPlan.previousSummary, 400);
        }
        await memoryStore.applyRollingSummary(clientId, charId, {
          summaryText,
          summarizedUpToTurn: summaryPlan.cutoff
        });
      }

      if (turnInfo.shouldExtract) {
        const memoryState = memoryStore.getPromptMemoryState(clientId, charId);
        let operations = null;
        if (connection) {
          try {
            operations = await requestExtractionOperations(connection, {
              memoryState,
              userTexts: userMessages.slice(-8),
              chapterId
            });
          } catch (error) {
            operations = null;
          }
        }
        if (!Array.isArray(operations)) {
          operations = extractMemoriesWithRules(userMessages.slice(-8), memoryStore.getBucketSnapshot(clientId, charId), {
            chapterId
          });
        }
        await memoryStore.applyOperations(clientId, charId, operations, {
          source: "auto",
          chapterId,
          isMember: membershipStore.isMember(clientId)
        });
        await memoryStore.markExtractionTurn(clientId, charId, turnInfo.totalUserTurns);
      }
    } finally {
      try {
        await memoryStore.persist();
      } catch (error) {
        /* 异步记忆更新失败不影响主对话响应 */
      }
    }
  }

  function scheduleMemoryUpdate(args) {
    // 主聊天响应后异步触发；队列串行化，且不消耗用户主对话配额。
    const task = scheduleMemoryTask(() => {
      if (deleting.has(args.clientId) || revoked.has(sessionHash(args.clientId))) return;
      return runMemoryUpdate(args);
    });
    task.catch(() => {});
    return task;
  }

  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");
    let releaseWrite;

    // 校验与登记之间不能让出执行权；直到整次写入（包括后续事件）完成才释放。
    function beginWrite(admittedClientId) {
      const clientId = admittedClientId || requireClientId(request);
      if (deleting.has(clientId) || revoked.has(sessionHash(clientId))) {
        throw Object.assign(new Error("会话已删除"), { status: 401, code: "session_required" });
      }
      const writes = activeWrites.get(clientId) || new Set();
      let done;
      const pending = new Promise(resolve => { done = resolve; });
      writes.add(pending);
      activeWrites.set(clientId, writes);
      releaseWrite = () => {
        writes.delete(pending);
        if (!writes.size) activeWrites.delete(clientId);
        done();
        releaseWrite = null;
      };
      return clientId;
    }

    async function readWriteBody() {
      const body = await readBody(request);
      beginWrite();
      return body;
    }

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

      if (url.pathname === "/api/session") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        const existingId = sessionManager.resolve(request).clientId;
        const clientId = sessionManager.issue(request, response, Boolean(existingId && revoked.has(sessionHash(existingId))));
        return sendJson(response, 200, { ok: true, clientId });
      }

      if (url.pathname === "/api/account/data") {
        if (request.method !== "DELETE") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request);
        deleting.add(clientId);
        try {
          await Promise.all(activeWrites.get(clientId) || []);
          await memoryQueue;
          await storage.flush();
          await memoryStore.deleteClient(clientId);
          await usageStore.deleteClient(clientId);
          await membershipStore.deleteClient(clientId);
          await eventStore.deleteClient(clientId);
          removeClientFromBackup(path.join(projectRoot, "backups"), clientId);
          revoked.add(sessionHash(clientId));
          await storage.replaceJsonAndBackup("revoked-sessions.json", { hashes: [...revoked] });
          return sendJson(response, 200, { ok: true }, { "set-cookie": sessionManager.clearCookieHeader() });
        } finally {
          deleting.delete(clientId);
        }
      }

      if (url.pathname === "/api/config") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        return sendJson(response, 200, publicConfig(config));
      }

      if (url.pathname === "/api/membership/status") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request, response);
        return sendJson(response, 200, { ok: true, ...membershipStore.status(clientId) });
      }

      if (url.pathname === "/api/membership/redeem") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request, response);
        enforceRateLimit("membership", clientId, request, rateLimits.membershipRedeemPerMinute);
        const body = await readWriteBody();
        const status = await membershipStore.redeem(clientId, body && body.code);
        await eventStore.record({
          type: "member_redeem",
          clientId,
          meta: { action: "membership", source: status.source || "redeem" }
        });
        return sendJson(response, 200, { ok: true, ...status });
      }

      if (url.pathname === "/api/events") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request, response);
        enforceRateLimit("events", clientId, request, rateLimits.eventsPerMinute);
        const body = await readWriteBody();
        const items = body && Array.isArray(body.events) ? body.events : [body];
        const saved = await eventStore.recordClientEvents(clientId, items);
        return sendJson(response, 200, { ok: true, accepted: saved.length });
      }

      if (url.pathname === "/api/memory") {
        const clientId = requireClientId(request, response);
        if (request.method === "GET") {
          const charId = url.searchParams.get("charId");
          if (charId !== null && charId.trim() !== "") {
            const trimmed = charId.trim();
            const state = memoryStore.getCharState(clientId, trimmed);
            return sendJson(response, 200, {
              charId: trimmed,
              memories: memoryStore.listActive(clientId, trimmed),
              coreProfile: state.coreProfile,
              episodicEvents: state.episodicEvents,
              rollingSummary: state.rollingSummary
            });
          }
          return sendJson(response, 200, {
            byChar: memoryStore.listAllByClient(clientId),
            states: memoryStore.listAllStates(clientId)
          });
        }
        if (request.method === "POST") {
          enforceRateLimit("memory", clientId, request, rateLimits.memoryWritesPerMinute);
          const body = await readWriteBody();
          const member = membershipStore.isMember(clientId);
          if (body && typeof body === "object") body.isMember = member;
          const result = await memoryStore.addMemory(clientId, body);
          if (result.created) {
            await eventStore.record({
              type: "memory_add",
              clientId,
              meta: {
                charId: result.memory.charId,
                category: result.memory.category,
                source: result.memory.source,
                member
              }
            });
          }
          return sendJson(response, result.created ? 201 : 200, { ok: true, ...result });
        }
        return sendJson(response, 405, { error: "method_not_allowed" });
      }

      if (url.pathname === "/api/memory/profile") {
        if (request.method !== "PATCH" && request.method !== "POST") {
          return sendJson(response, 405, { error: "method_not_allowed" });
        }
        const clientId = requireClientId(request, response);
        enforceRateLimit("memory", clientId, request, rateLimits.memoryWritesPerMinute);
        const body = await readWriteBody();
        const charId = String(body && body.charId || "").trim();
        const patch = body && body.patch && typeof body.patch === "object" ? body.patch : body;
        const coreProfile = await memoryStore.updateCoreProfile(clientId, charId, patch, { source: "manual" });
        await eventStore.record({
          type: "memory_edit",
          clientId,
          meta: { charId, category: "manual", source: "manual" }
        });
        return sendJson(response, 200, { ok: true, coreProfile });
      }

      const memoryMatch = url.pathname.match(/^\/api\/memory\/([A-Za-z0-9_-]{2,80})$/);
      if (memoryMatch) {
        const clientId = requireClientId(request, response);
        const memoryId = memoryMatch[1];
        if (request.method === "PATCH") {
          enforceRateLimit("memory", clientId, request, rateLimits.memoryWritesPerMinute);
          const body = await readWriteBody();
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
          enforceRateLimit("memory", clientId, request, rateLimits.memoryWritesPerMinute);
          beginWrite();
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
        const clientId = requireClientId(request, response);
        if (request.method === "GET") {
          return sendJson(response, 200, { chapters: usageStore.listCustomChapters(clientId) });
        }
        if (request.method === "POST") {
          const body = await readWriteBody();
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

      if (url.pathname === "/api/story/visit") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request);
        const body = await readWriteBody();
        const state = await usageStore.beginStoryChapter(clientId, String(body.chapterId || ""));
        return sendJson(response, 200, { ok: true, state, world: usageStore.getWorld(clientId) });
      }

      if (url.pathname === "/api/story/unlock") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request);
        const body = await readWriteBody();
        const entitlement = await usageStore.unlockStoryChapter(clientId, String(body.chapterId || ""));
        return sendJson(response, 200, { ok: true, ...entitlement });
      }

      if (url.pathname === "/api/story") {
        const clientId = requireClientId(request);
        if (request.method === "GET") {
          return sendJson(response, 200, { story: usageStore.getStory(clientId), world: usageStore.getWorld(clientId), completions: usageStore.getChapterCompletions(clientId), entitlement: usageStore.storyEntitlement(clientId) });
        }
        if (request.method === "POST") {
          const body = await readWriteBody();
          const chapterId = String(body.chapterId || "");
          const choiceId = String(body.choiceId || "");
          const result = await usageStore.selectStoryChoice(clientId, chapterId, choiceId);
          return sendJson(response, 200, { ok: true, ...result });
        }
        return sendJson(response, 405, { error: "method_not_allowed" });
      }

      if (url.pathname === "/api/chapter/completions") {
        if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request, response);
        return sendJson(response, 200, { completions: usageStore.getChapterCompletions(clientId) });
      }

      if (url.pathname === "/api/chapter/complete") {
        if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
        const clientId = requireClientId(request, response);
        enforceRateLimit("chapter", clientId, request, rateLimits.chapterCompletePerMinute);
        const body = await readWriteBody();
        const chapterId = String(body && body.chapterId || "").trim();
        const customChapter = usageStore.getCustomChapter(clientId, chapterId);
        const evaluation = evaluateChapter(
          { ...body, chapterId },
          config,
          customChapter && customChapter.goal ? customChapter.goal.keywords : null
        );
        if (chapterId === "lin-1" || chapterId === "lin-2" || chapterId === "lin-3") {
          const story = usageStore.getStory(clientId, chapterId);
          evaluation.goalMet = story.completed;
          evaluation.validTurns = story.decisions.length;
          evaluation.eligible = story.completed;
        }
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
        const body = await readBody(request, config.maxChatBodyBytes || 131072);
        rejectClientProvidedCredentials(body);
        const clientId = beginWrite();
        const messages = validateMessages(body.messages);
        const charId = String(body && body.charId || "").trim().slice(0, 80);
        const chapterId = String(body && body.chapterId || "").trim().slice(0, 80);
        if (Object.hasOwn(STORY_OPTIONS, chapterId) && charId !== "lin") {
          throw Object.assign(new Error("章节角色不匹配"), { status: 400, code: "story_character_mismatch" });
        }
        if ((chapterId === "lin-2" || chapterId === "lin-3") && !usageStore.getStory(clientId, chapterId)?.startedAt) {
          throw Object.assign(new Error("请先完成上一章并进入这次来店"), { status: 403, code: "story_chapter_locked" });
        }
        const isMember = membershipStore.isMember(clientId);

        const userMessages = messages.filter(message => message.role === "user");
        if (userMessages.some(message => detectCrisis(message.content))) {
          await eventStore.record({
            type: "crisis_blocked",
            clientId,
            meta: { charId, source: "server" }
          });
          return sendJson(response, 422, { error: "crisis_blocked", message: "该消息需要显示危机支持信息" });
        }

        let connection;
        try {
          connection = resolveServerConnection(config, process.env);
        } catch (connectionError) {
          if (connectionError && connectionError.code === "ai_service_unavailable") {
            // 无 API Key 时仍按规则异步抽取记忆，随后由外层返回 503 并走本地演示回复。
            scheduleMemoryUpdate({ clientId, charId, messages, chapterId, connection: null });
          }
          throw connectionError;
        }
        const freeLimit = Number(config.freeDailyRequestLimit) || Number(config.dailyRequestLimit) || 10;
        const memberLimit = Number(config.memberDailyRequestLimit) || 80;
        const userLimit = isMember ? memberLimit : freeLimit;
        const globalLimit = Number(config.globalDailyRequestLimit) || 2000;

        const quota = await usageStore.consumeDailyQuota(clientId, userLimit, globalLimit);
        if (deleting.has(clientId)) {
          if (quota.allowed) await usageStore.refundDailyQuota(clientId, quota.day);
          throw Object.assign(new Error("会话已删除"), { status: 401, code: "session_required" });
        }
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
        const chapterInfo = getSeedChapter(seedData, chapterId) || normalizeCustomChapter(body.chapter);
        const completions = chapterId ? usageStore.getChapterCompletions(clientId) : {};
        const chapterCompleted = Boolean(chapterId && (
          (completions[chapterId] && completions[chapterId].eligible)

        ));
        const memoryState = /^[A-Za-z0-9_-]{1,80}$/.test(charId)
          ? memoryStore.getPromptMemoryState(clientId, charId)
          : null;
        const context = composeChatContext({
          charId,
          character: body.character,
          chapterId,
          chapter: body.chapter,
          chapterCompleted,
          messages,
          memoryState,
          seedData,
          now: startedAt,
          storyState: charId === "lin" ? { ...usageStore.getStory(clientId), world: usageStore.getWorld(clientId, startedAt) } : null,
          maxTokens: config.contextTokenBudget || 4000
        });
        const effectiveMessages = context.messages;
        if (memoryState && context.recalledIds.length) {
          memoryStore.markRecalled(clientId, charId, context.recalledIds).catch(() => {});
        }

        try {
          // 等待上游时不阻塞账户删除；收到结果后重新申请写入。
          releaseWrite();
          const result = await callProvider({
            ...connection,
            messages: effectiveMessages,
            maxTokens: config.maxOutputTokens,
            fetchImpl
          });
          beginWrite(clientId);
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
          const parsedReply = parseChatReply(result.text);
          const boundaryReply = charId === "lin" ? enforceBoundary(userMessages.at(-1)?.content, parsedReply.reply) : null;
          const suggestions = finalizeChatSuggestions({
            modelSuggestions: parsedReply.suggestions,
            chapter: chapterInfo,
            userMessages: userMessages.map(message => message.content)
          });
          sendJson(response, 200, {
            ok: true,
            provider: connection.provider.id,
            model: connection.model,
            text: boundaryReply || parsedReply.reply || "……",
            suggestions: boundaryReply ? ["想安静坐会儿", "先聊点别的", "今天先走了"] : suggestions,
            ...(Object.hasOwn(STORY_OPTIONS, chapterId) ? { storyProposal: proposeStoryChoice(usageStore.getStory(clientId), chapterId, userMessages.at(-1)?.content) } : {}),
            usage: result.usage,
            quota: {
              used: quota.used,
              limit: userLimit,
              remaining: quota.remaining,
              isMember
            },
            context: {
              tokens: context.breakdown.totalTokens,
              budget: context.breakdown.maxTokens,
              historyRounds: context.breakdown.historyRounds
            }
          });
          scheduleMemoryUpdate({ clientId, charId, messages, chapterId, connection });
          return;
        } catch (providerError) {
          const deleted = deleting.has(clientId) || revoked.has(sessionHash(clientId));
          if (providerError.code !== "session_required") {
            try {
              await usageStore.refundDailyQuota(clientId, quota.day, deleted);
            } catch (refundError) {
              /* 退款失败不覆盖上游错误，下一次额度判断会继续受持久化状态约束 */
            }
          }
          if (deleted || deleting.has(clientId) || revoked.has(sessionHash(clientId))) {
            throw Object.assign(new Error("会话已删除"), { status: 401, code: "session_required" });
          }
          if (!releaseWrite) beginWrite(clientId);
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
    } finally {
      releaseWrite?.();
    }
  });

  server.locals = {
    storage,
    eventStore,
    usageStore,
    memoryStore,
    accessGate,
    membershipStore,
    sessionManager,
    rateLimiter,
    waitForMemoryTasks: () => memoryQueue
  };
  return server;
}

if (require.main === module) {
  try {
    const config = loadConfig();
    const server = createAppServer({ config });
    server.listen(config.port, config.host, () => {
      console.log(`心笺内测服务已启动：http://${config.host}:${config.port}`);
    });
  } catch (error) {
    console.error(`启动失败：${error.message}`);
    process.exit(1);
  }
}

module.exports = {
  assertSafeExposure,
  createAppServer,
  loadConfig,
  publicConfig,
  safeStaticPath,
  validateMessages
};
