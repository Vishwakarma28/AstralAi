const buckets = new Map();

function getClientIp(req) {
  const fwd = req.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim();
  }
  return req.socket?.remoteAddress || 'unknown';
}

const cleanupTimer = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of buckets.entries()) {
    if (now >= entry.resetAt) buckets.delete(key);
  }
}, 60_000);
if (cleanupTimer.unref) cleanupTimer.unref();

function checkRateLimit(req, keyPrefix, { windowMs = 15 * 60 * 1000, max = 10 } = {}) {
  const ip = getClientIp(req);
  const key = `${keyPrefix}:${ip}`;
  const now = Date.now();
  let entry = buckets.get(key);
  if (!entry || now >= entry.resetAt) {
    entry = { count: 0, resetAt: now + windowMs };
    buckets.set(key, entry);
  }
  entry.count += 1;
  if (entry.count > max) {
    const retryAfterSec = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
    return { allowed: false, retryAfterSec, retryAfter: retryAfterSec };
  }
  return { allowed: true };
}

function createRateLimiter({ windowMs, max, message }) {
  return function limit(keyPrefix, req) {
    const res = checkRateLimit(req, keyPrefix, { windowMs, max });
    return res.allowed ? res : { ...res, message };
  };
}

module.exports = { createRateLimiter, checkRateLimit };
