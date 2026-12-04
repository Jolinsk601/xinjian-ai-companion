const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { callProvider, publicProviders, validateConnection } = require("./src/providers");
const { evaluateChapter } = require("./src/chapter-validation");

const projectRoot = path.resolve(__dirname, "..");
const configPath = path.join(__dirname, "config.json");
const packagePath = path.join(projectRoot, "package.json");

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
  return {
    host: "127.0.0.1",
    ...fileConfig,
    ...(envHost ? { host: envHost } : {}),
    ...(Number.isInteger(envPort) && envPort > 0 ? { port: envPort } : {}),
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
  const dailyCounts = new Map();

  return http.createServer(async (request, response) => {
    const url = new URL(request.url, "http://localhost");

    try {

    if (url.pathname === "/api/health") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "method_not_allowed" });
        return;
      }
      sendJson(response, 200, { ok: true, service: "xinjian-intake", version });
      return;
    }

    if (url.pathname === "/api/config") {
      if (request.method !== "GET") {
        sendJson(response, 405, { error: "method_not_allowed" });
        return;
      }
      sendJson(response, 200, publicConfig(config));
      return;
    }

    if (url.pathname === "/api/providers") {
      if (request.method !== "GET") return sendJson(response, 405, { error: "method_not_allowed" });
      return sendJson(response, 200, { providers: publicProviders() });
    }

    if (url.pathname === "/api/chapter/complete") {
      if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
      const clientId = String(request.headers["x-client-id"] || "");
      if (!/^[A-Za-z0-9_-]{8,80}$/.test(clientId)) return sendJson(response, 400, { error: "invalid_client_id" });
      const body = await readBody(request);
      return sendJson(response, 200, evaluateChapter(body, config));
    }

    if (url.pathname === "/api/provider/test" || url.pathname === "/api/chat") {
      if (request.method !== "POST") return sendJson(response, 405, { error: "method_not_allowed" });
      const body = await readBody(request);
      const connection = validateConnection(body);
      const isTest = url.pathname === "/api/provider/test";
      const messages = isTest
        ? [{ role: "user", content: "请只回复：连接成功" }]
        : validateMessages(body.messages);

      if (!isTest) {
        const lastUser = [...messages].reverse().find(message => message.role === "user");
        const crisisWords = ["自杀", "不想活", "想死", "轻生", "自残", "结束生命", "活着没意思"];
        if (lastUser && crisisWords.some(word => lastUser.content.includes(word))) {
          return sendJson(response, 422, { error: "crisis_blocked", message: "该消息需要显示危机支持信息" });
        }
        const clientId = String(request.headers["x-client-id"] || "");
        if (!/^[A-Za-z0-9_-]{8,80}$/.test(clientId)) return sendJson(response, 400, { error: "invalid_client_id" });
        const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date());
        const key = `${day}:${clientId}`;
        const used = dailyCounts.get(key) || 0;
        if (used >= config.dailyRequestLimit) return sendJson(response, 429, { error: "daily_limit_reached", limit: config.dailyRequestLimit });
        dailyCounts.set(key, used + 1);
      }

      const result = await callProvider({
        ...connection,
        messages,
        maxTokens: isTest ? 16 : config.maxOutputTokens,
        fetchImpl
      });
      return sendJson(response, 200, {
        ok: true,
        provider: connection.provider.id,
        model: connection.model,
        text: result.text,
        usage: result.usage
      });
    }

    if (url.pathname.startsWith("/api/")) {
      sendJson(response, 404, { error: "api_not_found" });
      return;
    }

    serveStatic(request, response, url);
    } catch (error) {
      const status = error.status || 500;
      sendJson(response, status, { error: error.code || "internal_error", message: status >= 500 && !error.code ? "服务暂时不可用" : error.message });
    }
  });
}

if (require.main === module) {
  const config = loadConfig();
  const server = createAppServer({ config });
  server.listen(config.port, config.host, () => {
    console.log(`心笺内测服务已启动：http://${config.host}:${config.port}`);
  });
}

module.exports = { createAppServer, loadConfig, publicConfig, safeStaticPath, validateMessages };
