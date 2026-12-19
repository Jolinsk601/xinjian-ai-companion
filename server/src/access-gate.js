const crypto = require("node:crypto");

const ACCESS_COOKIE_NAME = "xinjian_access";
const COOKIE_MAX_AGE_SECONDS = 7 * 24 * 3600;

function sha256Buffer(value) {
  return crypto.createHash("sha256").update(String(value || ""), "utf8").digest();
}

function constantTimeEquals(a, b) {
  if (!a || !b) return false;
  return crypto.timingSafeEqual(sha256Buffer(a), sha256Buffer(b));
}

function deriveCookieToken(accessCode) {
  return crypto
    .createHmac("sha256", String(accessCode))
    .update("xinjian-closed-beta-cookie-v1", "utf8")
    .digest("hex");
}

function parseCookies(cookieHeader) {
  const cookies = {};
  for (const part of String(cookieHeader || "").split(";")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) cookies[key] = val;
  }
  return cookies;
}

function clientAddress(request, trustProxy = false) {
  const socketAddress = (request.socket && request.socket.remoteAddress) || "unknown";
  if (!trustProxy) return socketAddress;
  const forwarded = String(request.headers["x-forwarded-for"] || "").split(",")[0].trim();
  return forwarded || socketAddress;
}

function renderAccessGateHtml() {
  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>心笺 · 封闭内测入口</title>
<style>
  :root{--bg:#FAF7F2;--card:#FFFFFF;--tint:#F3EAE1;--ink:#1F1A2E;--soft:#5A5368;--muted:#8A8396;--accent:#C4562B;--line:#E8DFD6;--warn:#B4442A}
  *{box-sizing:border-box}
  body{margin:0;min-height:100vh;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:20px;background:var(--bg);color:var(--ink);font-family:-apple-system,"PingFang SC","Noto Sans SC",sans-serif;line-height:1.6}
  .box{background:var(--card);border-radius:20px;padding:24px;max-width:420px;width:100%;box-shadow:0 4px 20px rgba(31,26,46,.08)}
  h1{font-size:22px;margin:0 0 8px}
  p{margin:0 0 10px;font-size:14px;color:var(--soft)}
  .note{font-size:12px;background:var(--tint);border-radius:10px;padding:10px 12px;color:var(--soft);margin:12px 0}
  label{display:block;font-size:13px;color:var(--soft);margin:12px 0 6px}
  input{width:100%;padding:11px 14px;border-radius:10px;border:1px solid var(--line);font-size:16px}
  button{width:100%;margin-top:14px;padding:11px 18px;border-radius:999px;border:none;background:var(--accent);color:#fff;font-size:15px;font-weight:600;cursor:pointer}
  button:disabled{opacity:.5;cursor:not-allowed}
  .err{color:var(--warn);font-size:13px;margin-top:8px;min-height:20px}
</style>
</head>
<body>
  <main class="box">
    <h1>心笺 · 封闭内测</h1>
    <p>欢迎参与心笺 7 天封闭内测。请输入受邀测试口令后进入。</p>
    <div class="note">本产品仅面向 18 周岁以上成年人。所有角色均由 AI 扮演；AI 对话由平台统一提供，每日享免费体验额度；站内金币与会员均为模拟体验数据，不涉及真实扣款。</div>
    <form id="gateForm">
      <label for="accessCode">内测访问口令</label>
      <input id="accessCode" name="accessCode" type="password" required autocomplete="off" placeholder="请输入邀请口令">
      <button id="submitBtn" type="submit">验证并进入心笺</button>
      <div id="errMsg" class="err" role="alert"></div>
    </form>
  </main>
  <script>
    document.getElementById("gateForm").addEventListener("submit", async function (event) {
      event.preventDefault();
      var input = document.getElementById("accessCode");
      var btn = document.getElementById("submitBtn");
      var err = document.getElementById("errMsg");
      err.textContent = "";
      btn.disabled = true;
      btn.textContent = "正在验证…";
      try {
        var res = await fetch("/api/auth/verify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ accessCode: input.value.trim() })
        });
        var body = await res.json().catch(function () { return {}; });
        if (!res.ok) throw new Error(body.message || "口令验证失败");
        location.replace("/");
      } catch (caught) {
        err.textContent = caught.message || "口令验证失败";
        btn.disabled = false;
        btn.textContent = "验证并进入心笺";
      }
    });
  </script>
</body>
</html>`;
}

function createAccessGate(config = {}) {
  const accessCode = String(config.testAccessCode || "").trim();
  const trustProxy = Boolean(config.trustProxy);
  const enabled = accessCode.length > 0;
  const expectedToken = enabled ? deriveCookieToken(accessCode) : "";
  const maxFailedPerMinute = Number.isInteger(config.maxAuthFailuresPerMinute) && config.maxAuthFailuresPerMinute > 0
    ? config.maxAuthFailuresPerMinute
    : 10;

  const failedByIp = new Map();

  function isRateLimited(ip, now = Date.now()) {
    const recent = (failedByIp.get(ip) || []).filter(ts => now - ts < 60000);
    if (recent.length) failedByIp.set(ip, recent);
    else failedByIp.delete(ip);
    return recent.length >= maxFailedPerMinute;
  }

  function recordFailure(ip, now = Date.now()) {
    const recent = (failedByIp.get(ip) || []).filter(ts => now - ts < 60000);
    recent.push(now);
    failedByIp.set(ip, recent);
  }

  function isAuthorized(request) {
    if (!enabled) return true;
    const headerCode = String(request.headers["x-access-code"] || "").trim();
    if (headerCode && constantTimeEquals(headerCode, accessCode)) return true;

    const cookies = parseCookies(request.headers.cookie);
    const token = cookies[ACCESS_COOKIE_NAME] || "";
    if (token && constantTimeEquals(token, expectedToken)) return true;

    return false;
  }

  function verifyPasscode(request, candidate) {
    if (!enabled) return { ok: true, cookieHeader: "" };
    const ip = clientAddress(request, trustProxy);
    if (isRateLimited(ip)) {
      throw Object.assign(new Error("口令尝试过于频繁，请 1 分钟后再试"), { status: 429, code: "too_many_attempts" });
    }
    const cleanCandidate = String(candidate || "").trim();
    if (!cleanCandidate || !constantTimeEquals(cleanCandidate, accessCode)) {
      recordFailure(ip);
      throw Object.assign(new Error("内测访问口令不正确"), { status: 401, code: "invalid_access_code" });
    }
    failedByIp.delete(ip);
    const isHttps = trustProxy && String(request.headers["x-forwarded-proto"] || "").toLowerCase() === "https";
    const cookieHeader = [
      `${ACCESS_COOKIE_NAME}=${expectedToken}`,
      "Path=/",
      `Max-Age=${COOKIE_MAX_AGE_SECONDS}`,
      "HttpOnly",
      "SameSite=Lax",
      ...(isHttps ? ["Secure"] : [])
    ].join("; ");
    return { ok: true, cookieHeader };
  }

  function clearCookieHeader() {
    return `${ACCESS_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`;
  }

  return {
    enabled,
    isAuthorized,
    verifyPasscode,
    clearCookieHeader,
    renderAccessGateHtml
  };
}

module.exports = {
  ACCESS_COOKIE_NAME,
  createAccessGate,
  renderAccessGateHtml
};
