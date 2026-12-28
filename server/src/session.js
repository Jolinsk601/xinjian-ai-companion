const crypto = require("node:crypto");

const SESSION_COOKIE_NAME = "xinjian_session";
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

function base64url(input) {
  return Buffer.from(input, "utf8").toString("base64url");
}

function fromBase64url(input) {
  return Buffer.from(String(input || ""), "base64url").toString("utf8");
}

function constantTimeEquals(a, b) {
  const left = Buffer.from(String(a || ""), "utf8");
  const right = Buffer.from(String(b || ""), "utf8");
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

function parseCookies(cookieHeader) {
  const cookies = {};
  for (const part of String(cookieHeader || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) cookies[key] = value;
  }
  return cookies;
}

function deriveSecret(config = {}, env = process.env) {
  const explicit = String((env && env.SESSION_SECRET) || config.sessionSecret || "").trim();
  if (explicit) return explicit;
  const material = [
    String(config.testAccessCode || "").trim(),
    String(config.adminAccessCode || "").trim()
  ].filter(Boolean).join("|");
  if (material) {
    return crypto.createHash("sha256").update(`xinjian-session-v1|${material}`, "utf8").digest("hex");
  }
  return crypto.randomBytes(32).toString("hex");
}

function createSessionManager(config = {}, env = process.env) {
  const secret = deriveSecret(config, env);
  const trustProxy = Boolean(config.trustProxy);

  function sign(clientId, now = Date.now()) {
    const payload = base64url(JSON.stringify({
      cid: String(clientId),
      exp: now + SESSION_TTL_MS
    }));
    const signature = crypto.createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
    return `${payload}.${signature}`;
  }

  function verify(token, now = Date.now()) {
    const [payload, signature] = String(token || "").split(".");
    if (!payload || !signature) return null;
    const expected = crypto.createHmac("sha256", secret).update(payload, "utf8").digest("base64url");
    if (!constantTimeEquals(signature, expected)) return null;
    try {
      const data = JSON.parse(fromBase64url(payload));
      if (!data || typeof data.cid !== "string" || !data.cid) return null;
      if (!Number.isFinite(data.exp) || data.exp <= now) return null;
      return { clientId: data.cid, expiresAt: data.exp };
    } catch {
      return null;
    }
  }

  function cookieHeader(clientId, request) {
    const isHttps = trustProxy && String(request && request.headers && request.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
    return [
      `${SESSION_COOKIE_NAME}=${sign(clientId)}`,
      "Path=/",
      `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
      "HttpOnly",
      "SameSite=Lax",
      ...(isHttps ? ["Secure"] : [])
    ].join("; ");
  }

  function resolve(request) {
    const cookies = parseCookies(request.headers.cookie);
    const existing = verify(cookies[SESSION_COOKIE_NAME]);
    return existing ? { clientId: existing.clientId } : { clientId: "" };
  }

  function issue(request, response, forceNew = false) {
    const existing = resolve(request);
    if (!forceNew && existing.clientId) return existing.clientId;
    const clientId = `client_${crypto.randomBytes(24).toString("base64url")}`;
    response.setHeader("set-cookie", cookieHeader(clientId, request));
    return clientId;
  }

  function clearCookieHeader() {
    return `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
  }

  return { sign, verify, resolve, issue, cookieHeader, clearCookieHeader, secret };
}

module.exports = {
  SESSION_COOKIE_NAME,
  SESSION_TTL_MS,
  createSessionManager,
  parseCookies
};
