/**
 * Small in-memory sliding-window rate limiter.
 * Entries are pruned opportunistically — no background timers.
 */
export class RateLimiter {
  constructor({ windowMs, max }) {
    this.windowMs = windowMs;
    this.max = max;
    this.map = new Map();
    this.lastSweep = 0;
  }

  #sweep(now) {
    if (now - this.lastSweep < this.windowMs) return;
    this.lastSweep = now;
    for (const [k, v] of this.map) {
      if (v.resetAt <= now) this.map.delete(k);
    }
  }

  /** Consume one unit for `key`; returns allowed / retry info. */
  hit(key) {
    const now = Date.now();
    this.#sweep(now);
    let e = this.map.get(key);
    if (!e || e.resetAt <= now) {
      e = { count: 0, resetAt: now + this.windowMs };
      this.map.set(key, e);
    }
    e.count += 1;
    if (e.count > this.max) {
      return {
        allowed: false,
        remaining: 0,
        retryAfter: Math.max(1, Math.ceil((e.resetAt - now) / 1000)),
      };
    }
    return { allowed: true, remaining: this.max - e.count, retryAfter: 0 };
  }

  /** Clear the counter for `key` (e.g. after a successful login). */
  reset(key) {
    this.map.delete(key);
  }
}

/** Admin login attempts: 6 per 15 minutes, per IP (unchanged). */
export const loginLimiter = new RateLimiter({ windowMs: 15 * 60 * 1000, max: 6 });

/**
 * Submit gate — read-only checks, record only on success.
 *
 * Three sliding windows per IP, all enforced server-side:
 *   · short     3 successful posts per 10 minutes
 *   · daily    10 successful posts per 24 hours
 *   · cooldown minimum 15 s between two successful posts
 *
 * `peek()` never consumes quota, so invalid, rejected or too-fast requests
 * cost the user nothing; `record()` is called only after the row is safely
 * written. Entries are pruned opportunistically — no background timers,
 * O(1) per request, a few dozen bytes per active IP (same in-memory,
 * single-process architecture as the login limiter).
 */
export class SubmitGate {
  constructor({ windows, now = Date.now } = {}) {
    this.windows = windows || [
      { name: 'short', windowMs: 10 * 60 * 1000, max: 3 },
      { name: 'daily', windowMs: 24 * 60 * 60 * 1000, max: 10 },
      { name: 'cooldown', windowMs: 15 * 1000, max: 1 },
    ];
    this.now = now;
    this.map = new Map(); // ip -> { [scope]: { count, resetAt } }
    this.lastSweep = 0;
  }

  #sweep(now) {
    if (now - this.lastSweep < 60_000) return;
    this.lastSweep = now;
    for (const [k, scopes] of this.map) {
      let alive = false;
      for (const s of Object.values(scopes)) if (s.resetAt > now) { alive = true; break; }
      if (!alive) this.map.delete(k);
    }
  }

  /** Check all windows without consuming anything. */
  peek(key) {
    const now = this.now();
    const scopes = this.map.get(key);
    if (scopes) {
      for (const w of this.windows) {
        const s = scopes[w.name];
        if (s && s.resetAt > now && s.count >= w.max) {
          return {
            allowed: false,
            scope: w.name,
            retryAfter: Math.max(1, Math.ceil((s.resetAt - now) / 1000)),
          };
        }
      }
    }
    return { allowed: true };
  }

  /** Count one successful submission across every window. */
  record(key) {
    const now = this.now();
    this.#sweep(now);
    let scopes = this.map.get(key);
    if (!scopes) this.map.set(key, (scopes = {}));
    for (const w of this.windows) {
      const s = scopes[w.name];
      if (!s || s.resetAt <= now) scopes[w.name] = { count: 1, resetAt: now + w.windowMs };
      else s.count += 1;
    }
  }
}

export const submitGate = new SubmitGate();
