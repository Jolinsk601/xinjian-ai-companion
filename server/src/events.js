const crypto = require("node:crypto");

const EVENTS_FILE = "events.jsonl";

const ALLOWED_META_STRINGS = new Set([
  "charId",
  "chapterId",
  "prevChapterId",
  "creatorId",
  "provider",
  "model",
  "errorCode",
  "category",
  "action",
  "source"
]);

const ALLOWED_META_NUMBERS = new Set([
  "no",
  "price",
  "coins",
  "rmb",
  "minutes",
  "status",
  "latencyMs",
  "promptTokens",
  "completionTokens",
  "totalTokens",
  "validTurns",
  "readSeconds",
  "keywordCount"
]);

const ALLOWED_META_BOOLEANS = new Set([
  "ok",
  "eligible",
  "readMet",
  "goalMet",
  "member",
  "fallback"
]);

const FORBIDDEN_KEY_PATTERN = /^(?:api[_-]?key|key|secret|password|passcode|authorization|bearer|(?:admin|test)?[_-]?access[_-]?code|token|messages?|content|text|body|prompt|reply|user[_-]?turns|valid[_-]?texts|memor(?:y|ies)|memory[_-]?text|raw|input|output)$/i;
const SECRET_VALUE_PATTERN = /(?:Bearer\s+[A-Za-z0-9._:/-]+|sk-[A-Za-z0-9_-]{6,})/gi;

function shanghaiDay(timestamp = Date.now()) {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Shanghai" }).format(new Date(timestamp));
}

function scrubString(value, maxLength = 120) {
  return String(value || "")
    .replace(SECRET_VALUE_PATTERN, "[REDACTED]")
    .replace(/[\r\n\t]+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function sanitizeMeta(rawMeta = {}) {
  const clean = {};
  if (!rawMeta || typeof rawMeta !== "object" || Array.isArray(rawMeta)) return clean;

  for (const [key, value] of Object.entries(rawMeta)) {
    if (value === undefined || value === null) continue;
    if (FORBIDDEN_KEY_PATTERN.test(key)) continue;

    if (ALLOWED_META_STRINGS.has(key)) {
      const text = scrubString(value, 120);
      if (text) clean[key] = text;
    } else if (ALLOWED_META_NUMBERS.has(key)) {
      const num = Number(value);
      if (Number.isFinite(num)) clean[key] = Math.max(0, Math.round(num * 1000) / 1000);
    } else if (ALLOWED_META_BOOLEANS.has(key)) {
      clean[key] = Boolean(value);
    }
  }
  return clean;
}

function sanitizeEvent(input = {}) {
  const ts = Number.isInteger(input.ts) && input.ts > 0 ? input.ts : Date.now();
  const type = scrubString(input.type, 60);
  if (!/^[a-z0-9_:-]{2,60}$/.test(type)) {
    throw Object.assign(new Error("事件类型格式无效"), { status: 400, code: "invalid_event_type" });
  }
  const rawClientId = scrubString(input.clientId || "anonymous", 80);
  const clientId = /^[A-Za-z0-9_-]{3,80}$/.test(rawClientId) ? rawClientId : "anonymous";
  const day = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(String(input.day || "")) ? String(input.day) : shanghaiDay(ts);

  const metaSource = input.meta && typeof input.meta === "object" ? { ...input, ...input.meta } : input;
  const meta = sanitizeMeta(metaSource);

  return {
    id: `evt_${ts.toString(36)}_${crypto.randomBytes(4).toString("hex")}`,
    ts,
    day,
    type,
    clientId,
    meta
  };
}

function recomputeFromEvents(events = []) {
  const dailyRequests = {};
  const chapterCompletions = {};
  const providerStats = {};
  let crisisBlocked = 0;

  for (const event of Array.isArray(events) ? events : []) {
    if (!event || typeof event !== "object") continue;
    const { type, day, clientId, meta = {}, ts = 0 } = event;

    if (type === "chat_request" && day && clientId && clientId !== "anonymous") {
      dailyRequests[day] = dailyRequests[day] || {};
      dailyRequests[day][clientId] = (dailyRequests[day][clientId] || 0) + 1;
    }

    if (type === "chat_request") {
      const providerId = meta.provider || "unknown";
      const bucket = providerStats[providerId] || (providerStats[providerId] = {
        requests: 0,
        successes: 0,
        errors: 0,
        totalTokens: 0
      });
      bucket.requests += 1;
      if (meta.ok) bucket.successes += 1;
      else bucket.errors += 1;
      bucket.totalTokens += Number(meta.totalTokens) || 0;
    }

    if (type === "crisis_blocked") {
      crisisBlocked += 1;
    }

    if (type === "chapter_complete" && meta.eligible && clientId && meta.chapterId) {
      chapterCompletions[clientId] = chapterCompletions[clientId] || {};
      const existing = chapterCompletions[clientId][meta.chapterId];
      chapterCompletions[clientId][meta.chapterId] = {
        chapterId: meta.chapterId,
        ...(meta.charId ? { charId: meta.charId } : {}),
        eligible: true,
        readMet: Boolean(meta.readMet),
        goalMet: Boolean(meta.goalMet),
        validTurns: Number(meta.validTurns) || 0,
        readSeconds: Number(meta.readSeconds) || 0,
        completedAt: existing ? existing.completedAt : ts
      };
    }
  }

  return {
    totalEvents: Array.isArray(events) ? events.length : 0,
    dailyRequests,
    chapterCompletions,
    providerStats,
    crisisBlocked
  };
}

function createEventStore(storage) {
  return {
    async record(input) {
      const event = sanitizeEvent(input);
      await storage.appendJsonl(EVENTS_FILE, event);
      return event;
    },
    async recordClientEvents(clientId, rawItems) {
      const list = Array.isArray(rawItems) ? rawItems : [rawItems];
      if (!list.length || list.length > 20) {
        throw Object.assign(new Error("单次上报事件数量必须在 1–20 条之间"), { status: 400, code: "invalid_event_batch" });
      }
      const normalized = list.map(item => normalizeClientEvent(clientId, item));
      for (const event of normalized) {
        await storage.appendJsonl(EVENTS_FILE, event);
      }
      return normalized;
    },
    async deleteClient(clientId) {
      const retained = storage.readJsonlSync(EVENTS_FILE).filter(event => event.clientId !== clientId);
      await storage.replaceJsonlAndBackup(EVENTS_FILE, retained);
    },
    readAll() {
      return storage.readJsonlSync(EVENTS_FILE);
    },
    recompute() {
      return recomputeFromEvents(storage.readJsonlSync(EVENTS_FILE));
    }
  };
}

const CLIENT_EVENT_ALIASES = {
  unlock: "chapter_unlock",
  support: "creator_support"
};

const CLIENT_EVENT_TYPES = new Set([
  "visit",
  "age_confirm",
  "character_view",
  "chapter_read_start",
  "chapter_read_met",
  "chat_enter",
  "demo_chat_turn",
  "fallback_demo_turn",
  "message_source",
  "quota_to_member_click",
  "chapter_unlock",
  "creator_support",
  "subscribe",
  "unsubscribe",
  "recharge",
  "memory_add",
  "memory_edit",
  "memory_delete",
  "crisis_shown",
  "time_reminder",
  "creator_publish_character",
  "creator_publish_chapter"
]);

function normalizeClientEvent(clientId, rawInput = {}) {
  if (!rawInput || typeof rawInput !== "object" || Array.isArray(rawInput)) {
    throw Object.assign(new Error("事件格式无效"), { status: 400, code: "invalid_event" });
  }
  const rawType = scrubString(rawInput.type, 60);
  const mappedType = CLIENT_EVENT_ALIASES[rawType] || rawType;
  if (!CLIENT_EVENT_TYPES.has(mappedType)) {
    throw Object.assign(new Error("不支持的客户端事件类型"), { status: 400, code: "unsupported_event_type" });
  }
  return sanitizeEvent({
    ...rawInput,
    type: mappedType,
    clientId
  });
}

module.exports = {
  CLIENT_EVENT_TYPES,
  EVENTS_FILE,
  createEventStore,
  normalizeClientEvent,
  recomputeFromEvents,
  sanitizeEvent,
  shanghaiDay
};
