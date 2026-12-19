function createRateLimiter(options = {}) {
  const nowFn = typeof options.now === "function" ? options.now : () => Date.now();
  const buckets = new Map();
  let lastSweep = nowFn();

  function sweep(current) {
    if (current - lastSweep < 60000) return;
    lastSweep = current;
    for (const [key, timestamps] of buckets.entries()) {
      const recent = timestamps.filter(ts => current - ts < 60000);
      if (recent.length) buckets.set(key, recent);
      else buckets.delete(key);
    }
  }

  function hit(key, limit, windowMs = 60000) {
    const current = nowFn();
    sweep(current);
    const max = Number.isInteger(limit) && limit > 0 ? limit : 60;
    const recent = (buckets.get(key) || []).filter(ts => current - ts < windowMs);
    if (recent.length >= max) {
      buckets.set(key, recent);
      const retryAfterMs = Math.max(0, windowMs - (current - recent[0]));
      return { allowed: false, remaining: 0, retryAfterMs };
    }
    recent.push(current);
    buckets.set(key, recent);
    return { allowed: true, remaining: Math.max(0, max - recent.length), retryAfterMs: 0 };
  }

  return { hit, buckets };
}

module.exports = { createRateLimiter };
