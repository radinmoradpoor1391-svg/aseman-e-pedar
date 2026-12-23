import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { config } from './config.js';
import { one, run } from './db.js';
import { sha256hex } from './util.js';

/* ------------------------------------------------------------------ */
/* Admin password: verified with scrypt (constant-time).               */
/*                                                                     */
/* Preferred: ADMIN_PASSWORD_HASH — a self-describing scrypt hash,     */
/*   scrypt$<N>$<r>$<p>$<salt-base64>$<hash-base64>                    */
/* so the clear-text password never has to be stored in any file.      */
/* Fallback (development): ADMIN_PASSWORD, hashed in memory at startup */
/* with a per-process random salt and never written anywhere.          */
/* ------------------------------------------------------------------ */

const HASH_RE = /^scrypt\$(\d{1,7})\$(\d{1,3})\$(\d{1,3})\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/;

function parseStoredHash(raw) {
  const m = String(raw).match(HASH_RE);
  if (!m) {
    console.error('[auth] ADMIN_PASSWORD_HASH is malformed — expected scrypt$N$r$p$salt$hash. Logins will fail.');
    return null;
  }
  const N = Number(m[1]);
  const r = Number(m[2]);
  const p = Number(m[3]);
  const salt = Buffer.from(m[4], 'base64');
  const hash = Buffer.from(m[5], 'base64');
  // bounds: keep the KDF cost sane no matter what the env says
  if (!(N >= 1024 && N <= 2 ** 20 && r >= 1 && r <= 32 && p >= 1 && p <= 16)
      || salt.length < 8 || hash.length < 32 || hash.length > 128) {
    console.error('[auth] ADMIN_PASSWORD_HASH parameters out of range. Logins will fail.');
    return null;
  }
  return { N, r, p, salt, hash };
}

const storedHash = config.adminPasswordHash ? parseStoredHash(config.adminPasswordHash) : null;

const ADMIN_SALT = storedHash ? null : randomBytes(16);
const ADMIN_HASH = storedHash ? null : scryptSync(config.adminPassword, ADMIN_SALT, 64);

export function verifyPassword(candidate) {
  if (typeof candidate !== 'string' || candidate.length === 0 || candidate.length > 256) return false;
  try {
    if (storedHash) {
      const h = scryptSync(candidate, storedHash.salt, storedHash.hash.length, {
        N: storedHash.N,
        r: storedHash.r,
        p: storedHash.p,
        maxmem: 256 * 1024 * 1024,
      });
      return timingSafeEqual(h, storedHash.hash);
    }
    const h = scryptSync(candidate, ADMIN_SALT, 64);
    return timingSafeEqual(h, ADMIN_HASH);
  } catch {
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Sessions: only the SHA-256 hash of the token is stored.             */
/* ------------------------------------------------------------------ */

export function createSession() {
  const token = randomBytes(32).toString('base64url');
  const now = Date.now();
  run('DELETE FROM sessions WHERE expires_at < ?', now); // opportunistic prune
  run(
    'INSERT INTO sessions (token_hash, created_at, expires_at) VALUES (?, ?, ?)',
    sha256hex(token),
    now,
    now + config.sessionTtlMs
  );
  return token;
}

export function getSessionByToken(token) {
  if (!token || typeof token !== 'string') return null;
  const hash = sha256hex(token);
  const row = one('SELECT token_hash, expires_at FROM sessions WHERE token_hash = ?', hash);
  if (!row) return null;
  if (row.expires_at < Date.now()) {
    run('DELETE FROM sessions WHERE token_hash = ?', hash);
    return null;
  }
  return row;
}

export function destroySession(token) {
  if (!token || typeof token !== 'string') return;
  run('DELETE FROM sessions WHERE token_hash = ?', sha256hex(token));
}

/** Set the session cookie on the response. */
export function setSessionCookie(res, token, secure) {
  const attrs = [
    `sid=${token}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(config.sessionTtlMs / 1000)}`,
  ];
  if (secure) attrs.push('Secure');
  appendCookie(res, attrs.join('; '));
}

function appendCookie(res, str) {
  const cur = res.getHeader('Set-Cookie');
  if (!cur) res.setHeader('Set-Cookie', [str]);
  else if (Array.isArray(cur)) res.setHeader('Set-Cookie', [...cur, str]);
  else res.setHeader('Set-Cookie', [String(cur), str]);
}

export function clearSessionCookie(res, secure) {
  const attrs = ['sid=', 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) attrs.push('Secure');
  appendCookie(res, attrs.join('; '));
}
