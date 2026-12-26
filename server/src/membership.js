const MEMBERSHIP_FILE = "membership.json";

function defaultMembershipState() {
  return {
    schemaVersion: 1,
    updatedAt: 0,
    byClient: {},
    redeemedCodes: {}
  };
}

function splitList(value) {
  if (Array.isArray(value)) return value;
  return String(value || "").split(",").map(item => item.trim()).filter(Boolean);
}

function createMembershipStore(storage, options = {}) {
  const whitelist = new Set(splitList(options.whitelist).map(item => String(item).trim()).filter(Boolean));
  const rawCodes = Array.isArray(options.redemptionCodes)
    ? options.redemptionCodes
    : splitList(options.redemptionCodes).map(code => ({ code }));
  const durationDays = Number.isInteger(options.memberDurationDays) && options.memberDurationDays > 0
    ? options.memberDurationDays
    : 30;
  const codes = new Map();
  for (const item of rawCodes) {
    const code = typeof item === "string" ? item : (item && item.code);
    if (!code) continue;
    const clean = String(code).trim();
    if (!clean) continue;
    const days = item && Number.isInteger(item.days) && item.days > 0 ? item.days : durationDays;
    codes.set(clean, { code: clean, days });
  }

  const state = Object.assign(defaultMembershipState(), storage.readJsonSync(MEMBERSHIP_FILE, defaultMembershipState()));
  state.byClient = state.byClient && typeof state.byClient === "object" ? state.byClient : {};
  state.redeemedCodes = state.redeemedCodes && typeof state.redeemedCodes === "object" ? state.redeemedCodes : {};

  function recordFor(clientId) {
    return state.byClient[clientId] || null;
  }

  function isMember(clientId, now = Date.now()) {
    if (whitelist.has(clientId)) return true;
    const record = recordFor(clientId);
    if (!record || !record.member) return false;
    if (Number.isFinite(record.until) && record.until > 0 && record.until <= now) return false;
    return true;
  }

  function status(clientId, now = Date.now()) {
    const member = isMember(clientId, now);
    if (!member) return { member: false, until: 0, source: null };
    if (whitelist.has(clientId)) return { member: true, until: 0, source: "whitelist" };
    const record = recordFor(clientId);
    return { member: true, until: record.until || 0, source: record.source || "redeem" };
  }

  async function redeem(clientId, rawCode) {
    const code = String(rawCode || "").trim();
    if (!code) {
      throw Object.assign(new Error("请输入会员兑换码"), { status: 400, code: "invalid_member_code" });
    }
    const configured = codes.get(code);
    if (!configured) {
      throw Object.assign(new Error("会员兑换码无效"), { status: 400, code: "invalid_member_code" });
    }
    const usedBy = state.redeemedCodes[code];
    if (usedBy && usedBy.clientId !== clientId) {
      throw Object.assign(new Error("该会员兑换码已被使用"), { status: 409, code: "member_code_used" });
    }
    const existing = recordFor(clientId);
    if (existing && existing.member && existing.until > Date.now() && usedBy && usedBy.clientId === clientId) {
      return status(clientId);
    }
    const now = Date.now();
    const until = now + configured.days * 24 * 3600 * 1000;
    state.byClient[clientId] = {
      member: true,
      until,
      source: "redeem",
      code,
      updatedAt: now
    };
    state.redeemedCodes[code] = { clientId, redeemedAt: now };
    state.updatedAt = now;
    await storage.writeJsonAtomic(MEMBERSHIP_FILE, state);
    return status(clientId, now);
  }

  async function deleteClient(clientId) {
    delete state.byClient[clientId];
    for (const [code, claim] of Object.entries(state.redeemedCodes)) {
      if (claim.clientId === clientId) state.redeemedCodes[code] = { redeemedAt: claim.redeemedAt };
    }
    await storage.replaceJsonAndBackup(MEMBERSHIP_FILE, state);
  }

  return { isMember, status, redeem, deleteClient, whitelist, codeCount: codes.size };
}

module.exports = {
  MEMBERSHIP_FILE,
  createMembershipStore
};
