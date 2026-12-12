import { RateLimitError } from "../errors.js";

export const RATE_LIMIT_BOUNDS = Object.freeze({
  authWindowMs: { default: 15 * 60 * 1000, min: 1_000, max: 24 * 60 * 60 * 1000 },
  authMax: { default: 10, min: 1, max: 500 },
  setupWindowMs: { default: 15 * 60 * 1000, min: 1_000, max: 24 * 60 * 60 * 1000 },
  setupMax: { default: 10, min: 1, max: 100 },
  apiWindowMs: { default: 60 * 1000, min: 1_000, max: 60 * 60 * 1000 },
  apiMax: { default: 400, min: 10, max: 10_000 },
  aiWindowMs: { default: 60 * 1000, min: 1_000, max: 60 * 60 * 1000 },
  aiMax: { default: 20, min: 1, max: 500 }
});

/**
 * Parses a positive finite integer rate-limiter setting, falling back cleanly
 * on undefined, empty, non-numeric, NaN, Infinity, or <= 0 values, and clamping
 * extreme positive finite numbers into [min, max].
 */
export function parseBoundedPositiveInt(rawValue, { default: fallback, min, max }) {
  if (rawValue === undefined || rawValue === null) return fallback;
  const str = String(rawValue).trim();
  if (!str) return fallback;
  const parsed = Number(str);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return fallback;
  }
  const truncated = Math.trunc(parsed);
  if (truncated <= 0) {
    return fallback;
  }
  return Math.min(max, Math.max(min, truncated));
}

export function parseRateLimitConfig(env = process.env) {
  return {
    authWindowMs: parseBoundedPositiveInt(env?.AUTH_RATE_LIMIT_WINDOW_MS, RATE_LIMIT_BOUNDS.authWindowMs),
    authMax: parseBoundedPositiveInt(env?.AUTH_RATE_LIMIT_MAX, RATE_LIMIT_BOUNDS.authMax),
    setupWindowMs: parseBoundedPositiveInt(env?.SETUP_RATE_LIMIT_WINDOW_MS, RATE_LIMIT_BOUNDS.setupWindowMs),
    setupMax: parseBoundedPositiveInt(env?.SETUP_RATE_LIMIT_MAX, RATE_LIMIT_BOUNDS.setupMax),
    apiWindowMs: parseBoundedPositiveInt(env?.API_RATE_LIMIT_WINDOW_MS, RATE_LIMIT_BOUNDS.apiWindowMs),
    apiMax: parseBoundedPositiveInt(env?.API_RATE_LIMIT_MAX, RATE_LIMIT_BOUNDS.apiMax),
    aiWindowMs: parseBoundedPositiveInt(env?.AI_RATE_LIMIT_WINDOW_MS, RATE_LIMIT_BOUNDS.aiWindowMs),
    aiMax: parseBoundedPositiveInt(env?.AI_RATE_LIMIT_MAX, RATE_LIMIT_BOUNDS.aiMax)
  };
}

/**
 * Single-process sliding-window rate-limiter store backed by an in-memory Map.
 *
 * LIMITATION:
 * Buckets live inside the memory of one Node.js worker process. Limits reset on restart
 * and are not synchronized across multiple horizontally scaled AppSail/container instances.
 *
 * SHARED-STORE UPGRADE PATH:
 * Pass a custom `store` implementing the same async-capable contract:
 *   consume(key, { windowMs, max }) => Promise<{ allowed, remaining, retryAfterSeconds }>
 *   reset(key) => Promise<void>
 * (e.g., Redis INCR/ZSET or a shared database table) to `createRateLimiter(...)` without
 * changing any Express route handler.
 */
export class InMemoryRateLimiterStore {
  constructor({ maxBuckets = 5000 } = {}) {
    this.buckets = new Map();
    this.maxBuckets = parseBoundedPositiveInt(maxBuckets, { default: 5000, min: 100, max: 100_000 });
  }

  consume(key, { windowMs, max }) {
    const now = Date.now();
    const cutoff = now - windowMs;
    if (this.buckets.size > this.maxBuckets) {
      for (const [bucketKey, stamps] of this.buckets.entries()) {
        const fresh = stamps.filter((ts) => ts > cutoff);
        if (fresh.length === 0) {
          this.buckets.delete(bucketKey);
        } else {
          this.buckets.set(bucketKey, fresh);
        }
      }
    }

    const existing = (this.buckets.get(key) || []).filter((ts) => ts > cutoff);
    if (existing.length >= max) {
      this.buckets.set(key, existing);
      const oldest = existing[0] || now;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds
      };
    }

    existing.push(now);
    this.buckets.set(key, existing);
    return {
      allowed: true,
      remaining: Math.max(0, max - existing.length),
      retryAfterSeconds: 0
    };
  }

  reset(key) {
    this.buckets.delete(key);
  }
}

export function createRateLimiter({ windowMs, max, store = new InMemoryRateLimiterStore() } = {}) {
  const safeWindowMs = parseBoundedPositiveInt(windowMs, { default: 60_000, min: 1_000, max: 24 * 60 * 60 * 1000 });
  const safeMax = parseBoundedPositiveInt(max, { default: 60, min: 1, max: 100_000 });

  if (!store || typeof store.consume !== "function" || typeof store.reset !== "function") {
    throw new TypeError("Rate limiter store must implement consume(key, options) and reset(key)");
  }

  return {
    windowMs: safeWindowMs,
    max: safeMax,
    async check(key, customMessage = "Too many requests; please try again later") {
      const outcome = await store.consume(String(key || "anonymous"), {
        windowMs: safeWindowMs,
        max: safeMax
      });
      if (!outcome || !outcome.allowed) {
        const retryAfter = parseBoundedPositiveInt(outcome?.retryAfterSeconds, {
          default: Math.max(1, Math.ceil(safeWindowMs / 1000)),
          min: 1,
          max: 86_400
        });
        throw new RateLimitError(customMessage, retryAfter);
      }
      return { remaining: Number(outcome.remaining ?? 0) };
    },
    async reset(key) {
      await store.reset(String(key || "anonymous"));
    }
  };
}
