const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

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
  const envPort = Number(process.env.PORT);
  return {
    ...fileConfig,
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
    minValidTurns,
    freeDailyMessages,
    dailyRequestLimit,
    model,
    maxOutputTokens,
    historyTurns,
    memoryLimit
  } = config;
  return {
    minReadSeconds,
    minValidTurns,
    freeDailyMessages,
    dailyRequestLimit,
    model,
    maxOutputTokens,
    historyTurns,
    memoryLimit
  };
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

  return http.createServer((request, response) => {
    const url = new URL(request.url, "http://localhost");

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

    if (url.pathname.startsWith("/api/")) {
      sendJson(response, 404, { error: "api_not_found" });
      return;
    }

    serveStatic(request, response, url);
  });
}

if (require.main === module) {
  const config = loadConfig();
  const server = createAppServer({ config });
  server.listen(config.port, "127.0.0.1", () => {
    console.log(`心笺内测服务已启动：http://127.0.0.1:${config.port}`);
  });
}

module.exports = { createAppServer, loadConfig, publicConfig, safeStaticPath };
