import { on } from '../router.js';
import { sendJson, readBody, parseJson, getClientIp, clamp } from '../util.js';
import { config } from '../config.js';
import { isSecureRequest } from '../security.js';
import { db, q, one, run } from '../db.js';
import { sanitizeQuery, escapeLike } from '../sanitize.js';
import { loginLimiter } from '../ratelimit.js';
import {
  verifyPassword, createSession, getSessionByToken,
  destroySession, setSessionCookie, clearSessionCookie,
} from '../auth.js';
import { generateStar } from '../stars.js';
import {
  VAPID_PUBLIC_KEY, saveSubscription, removeSubscription,
  subscriptionCount, validateSubscription,
} from '../push.js';

/* ------------------------------ helpers --------------------------- */

function requireAuth(ctx) {
  const session = getSessionByToken(ctx.cookies.sid);
  if (!session) {
    sendJson(ctx.res, 401, { error: 'unauthorized' });
    return null;
  }
  return session;
}

function parseId(raw) {
  return /^\d+$/.test(raw) ? Number(raw) : null;
}

function loadApprovedPositions() {
  return q("SELECT star_x AS x, star_y AS y FROM messages WHERE status = 'approved' AND star_x IS NOT NULL");
}

/* ------------------------------ login ----------------------------- */

on('POST', '/api/admin/login', async ({ req, res }) => {
  const ip = getClientIp(req, config.trustProxy);
  const lim = loginLimiter.hit(ip);
  if (!lim.allowed) {
    return sendJson(res, 429,
      { error: 'تلاش‌ها بیش از حد مجاز است. کمی بعد دوباره تلاش کن.' },
      { 'Retry-After': String(lim.retryAfter) });
  }

  const body = parseJson(await readBody(req, config.bodyLimit));
  if (!body || typeof body.password !== 'string') {
    return sendJson(res, 400, { error: 'درخواست نامعتبر است.' });
  }

  if (!verifyPassword(body.password)) {
    console.warn(`[auth] failed login attempt from ${ip}`);
    return sendJson(res, 401, { error: 'رمز عبور نادرست است.' });
  }

  loginLimiter.reset(ip);
  const token = createSession();
  setSessionCookie(res, token, isSecureRequest(req));
  console.log(`[auth] admin login from ${ip}`);
  return sendJson(res, 200, { ok: true });
});

on('POST', '/api/admin/logout', ({ req, res }) => {
  destroySession(parseCookiesSafe(req).sid);
  clearSessionCookie(res, isSecureRequest(req));
  return sendJson(res, 200, { ok: true });
});

function parseCookiesSafe(req) {
  const out = Object.create(null);
  const header = req.headers.cookie;
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

/* ------------------------- session probe -------------------------- */

on('GET', '/api/admin/me', (ctx) => {
  if (!requireAuth(ctx)) return;
  sendJson(ctx.res, 200, { authenticated: true });
});

/* ------------------------------ stats ----------------------------- */

on('GET', '/api/admin/stats', (ctx) => {
  if (!requireAuth(ctx)) return;
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const row = one(`
    SELECT
      COALESCE(SUM(CASE WHEN status = 'pending'  THEN 1 ELSE 0 END), 0) AS pending,
      COALESCE(SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END), 0) AS approved,
      COALESCE(SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END), 0) AS rejected,
      COUNT(*) AS total,
      COALESCE(SUM(CASE WHEN created_at >= ? THEN 1 ELSE 0 END), 0) AS last24h
    FROM messages
  `, since);
  sendJson(ctx.res, 200, row);
});

/* --------------------------- moderation --------------------------- */

on('GET', '/api/admin/messages', (ctx) => {
  if (!requireAuth(ctx)) return;
  const { res, query } = ctx;

  const rawStatus = query.get('status') || 'pending';
  const status = ['pending', 'approved', 'rejected', 'all'].includes(rawStatus) ? rawStatus : 'pending';
  const rawQ = sanitizeQuery(query.get('q') || '');
  const hasQ = [...rawQ].length >= 2;
  const page = clamp(Number.parseInt(query.get('page') ?? '1', 10) || 1, 1, 100000);
  const limit = clamp(Number.parseInt(query.get('limit') ?? '20', 10) || 20, 1, 50);

  const conds = [];
  const args = [];
  if (status !== 'all') { conds.push('status = ?'); args.push(status); }
  if (hasQ) {
    conds.push("(message LIKE ? ESCAPE '\\' OR COALESCE(nickname, '') LIKE ? ESCAPE '\\')");
    const like = `%${escapeLike(rawQ)}%`;
    args.push(like, like);
  }
  const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';

  const total = one(`SELECT COUNT(*) AS c FROM messages ${where}`, ...args).c;
  const pages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, pages);

  const items = q(
    `SELECT id, message, nickname, status, star_x, star_y, star_size, star_color,
            created_at, approved_at, reviewed_at
       FROM messages ${where}
      ORDER BY created_at DESC, id DESC
      LIMIT ? OFFSET ?`,
    ...args,
    limit,
    (safePage - 1) * limit
  );

  sendJson(res, 200, { total, page: safePage, pages, items });
});

on('POST', '/api/admin/messages/:id/approve', (ctx) => {
  if (!requireAuth(ctx)) return;
  const id = parseId(ctx.params.id);
  if (!id) return sendJson(ctx.res, 404, { error: 'پیام پیدا نشد.' });

  const msg = one('SELECT id, status FROM messages WHERE id = ?', id);
  if (!msg) return sendJson(ctx.res, 404, { error: 'پیام پیدا نشد.' });
  if (msg.status === 'approved') return sendJson(ctx.res, 200, { ok: true, status: 'approved' });

  const now = Date.now();
  const star = generateStar(id, loadApprovedPositions());

  db.exec('BEGIN');
  try {
    run(
      `UPDATE messages
          SET status = 'approved', star_x = ?, star_y = ?, star_size = ?,
              star_color = ?, star_twinkle = ?, approved_at = ?, reviewed_at = ?
        WHERE id = ?`,
      star.x, star.y, star.size, star.color, star.twinkle, now, now, id
    );
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }

  return sendJson(ctx.res, 200, { ok: true, status: 'approved', star });
});

on('POST', '/api/admin/messages/:id/reject', (ctx) => {
  if (!requireAuth(ctx)) return;
  const id = parseId(ctx.params.id);
  if (!id) return sendJson(ctx.res, 404, { error: 'پیام پیدا نشد.' });

  const msg = one('SELECT id FROM messages WHERE id = ?', id);
  if (!msg) return sendJson(ctx.res, 404, { error: 'پیام پیدا نشد.' });

  run(
    `UPDATE messages
        SET status = 'rejected', reviewed_at = ?, star_x = NULL, star_y = NULL,
            star_size = NULL, star_color = NULL, star_twinkle = 0, approved_at = NULL
      WHERE id = ?`,
    Date.now(),
    id
  );
  return sendJson(ctx.res, 200, { ok: true, status: 'rejected' });
});

on('DELETE', '/api/admin/messages/:id', (ctx) => {
  if (!requireAuth(ctx)) return;
  const id = parseId(ctx.params.id);
  if (!id) return sendJson(ctx.res, 404, { error: 'پیام پیدا نشد.' });
  const info = run('DELETE FROM messages WHERE id = ?', id);
  if (!info.changes) return sendJson(ctx.res, 404, { error: 'پیام پیدا نشد.' });
  return sendJson(ctx.res, 200, { ok: true });
});

/* --------------------- browser notifications -------------------- */

// Only the VAPID *public* key leaves the server (it is public by design);
// the private half stays in DATA_DIR/vapid.json, outside every response.
on('GET', '/api/admin/push/config', (ctx) => {
  if (!requireAuth(ctx)) return;
  sendJson(ctx.res, 200, {
    publicKey: VAPID_PUBLIC_KEY,
    subscriptions: subscriptionCount(),
  });
});

on('POST', '/api/admin/push/subscribe', async (ctx) => {
  if (!requireAuth(ctx)) return;
  const body = parseJson(await readBody(ctx.req, config.bodyLimit));
  const v = validateSubscription(body);
  if (!v.ok) return sendJson(ctx.res, 400, { error: v.error });
  saveSubscription(v.value);
  console.log(`[push] subscription registered (${subscriptionCount()} total)`);
  return sendJson(ctx.res, 200, { ok: true, subscriptions: subscriptionCount() });
});

on('POST', '/api/admin/push/unsubscribe', async (ctx) => {
  if (!requireAuth(ctx)) return;
  const body = parseJson(await readBody(ctx.req, config.bodyLimit));
  const endpoint = body && typeof body.endpoint === 'string' ? body.endpoint : '';
  if (!endpoint) return sendJson(ctx.res, 400, { error: 'درخواست نامعتبر است.' });
  removeSubscription(endpoint);
  return sendJson(ctx.res, 200, { ok: true, subscriptions: subscriptionCount() });
});
