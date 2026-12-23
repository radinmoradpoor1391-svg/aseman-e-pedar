import { createHash, timingSafeEqual } from 'node:crypto';

/** Send a JSON response (security headers are applied earlier by the dispatcher). */
export function sendJson(res, status, payload, extraHeaders = {}) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8');
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(body.length),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

/** Read a request body with a hard size limit. */
export function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    req.on('data', (c) => {
      if (settled) return;
      size += c.length;
      if (size > limit) {
        settled = true;
        const err = new Error('payload too large');
        err.code = 'LIMIT';
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!settled) { settled = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (e) => { if (!settled) { settled = true; reject(e); } });
  });
}

/** Parse a JSON body; returns null when invalid. */
export function parseJson(buf) {
  if (!buf || buf.length === 0) return null;
  try {
    const v = JSON.parse(buf.toString('utf8'));
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** Client IP, honouring X-Forwarded-For only when TRUST_PROXY is enabled. */
export function getClientIp(req, trustProxy) {
  if (trustProxy) {
    const x = req.headers['x-forwarded-for'];
    if (x) {
      const first = String(Array.isArray(x) ? x[0] : x).split(',')[0].trim();
      if (first) return first;
    }
  }
  return req.socket.remoteAddress || 'unknown';
}

/** Parse the Cookie header into a plain object. */
export function parseCookies(header) {
  const out = Object.create(null);
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

/** Append a Set-Cookie header without clobbering existing ones. */
export function appendSetCookie(res, cookieStr) {
  const cur = res.getHeader('Set-Cookie');
  if (!cur) res.setHeader('Set-Cookie', [cookieStr]);
  else if (Array.isArray(cur)) res.setHeader('Set-Cookie', [...cur, cookieStr]);
  else res.setHeader('Set-Cookie', [String(cur), cookieStr]);
}

export function sha256hex(str) {
  return createHash('sha256').update(str).digest('hex');
}

/** Constant-time string comparison. */
export function safeEqual(a, b) {
  const ba = Buffer.from(String(a), 'utf8');
  const bb = Buffer.from(String(b), 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export function clamp(n, min, max) {
  return Math.min(max, Math.max(min, n));
}

/** Latin digits → Persian digits (۰-۹). */
export function faDigits(n) {
  return String(n).replace(/\d/g, (d) => '۰۱۲۳۴۵۶۷۸۹'[d]);
}

/**
 * Human-readable remaining time in Persian, e.g.
 *   45 → «۴۵ ثانیه» · 450 → «۷ دقیقه و ۳۰ ثانیه» · 12600 → «۳ ساعت و ۳ دقیقه»
 */
export function faDuration(totalSec) {
  const sec = Math.max(1, Math.round(totalSec));
  if (sec < 60) return `${faDigits(sec)} ثانیه`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (sec < 3600) return s ? `${faDigits(m)} دقیقه و ${faDigits(s)} ثانیه` : `${faDigits(m)} دقیقه`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (sec < 86400) return mm ? `${faDigits(h)} ساعت و ${faDigits(mm)} دقیقه` : `${faDigits(h)} ساعت`;
  const d = Math.floor(h / 24);
  const hh = h % 24;
  return hh ? `${faDigits(d)} روز و ${faDigits(hh)} ساعت` : `${faDigits(d)} روز`;
}
