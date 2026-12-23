import { on } from '../router.js';
import { sendJson, readBody, parseJson, getClientIp, clamp, faDuration } from '../util.js';
import { config } from '../config.js';
import { db, q, one, run } from '../db.js';
import { sanitizeMessage, sanitizeNickname, sanitizeQuery, escapeLike } from '../sanitize.js';
import { submitGate } from '../ratelimit.js';
import { isSecureRequest } from '../security.js';
import { generateStar } from '../stars.js';
import { notifyNewMessage } from '../push.js';

const APPROCED_COLS = `
  id, star_x AS x, star_y AS y, star_size AS size,
  star_color AS color, star_twinkle AS twinkle
`;

/* ------------------------------ health ---------------------------- */

on('GET', '/api/health', ({ res }) => sendJson(res, 200, { ok: true }));

/* ------------------------------- sky ------------------------------ */

on('GET', '/api/sky', ({ res, query }) => {
  const offset = clamp(Number.parseInt(query.get('offset') ?? '0', 10) || 0, 0, 5_000_000);
  const limit = clamp(Number.parseInt(query.get('limit') ?? '500', 10) || 500, 1, 1000);

  const totalRow = one("SELECT COUNT(*) AS c FROM messages WHERE status = 'approved'");
  const stars = q(
    `SELECT ${APPROCED_COLS} FROM messages
      WHERE status = 'approved'
      ORDER BY id ASC
      LIMIT ? OFFSET ?`,
    limit,
    offset
  );

  sendJson(
    res,
    200,
    { total: totalRow.c, offset, limit, stars },
    { 'Cache-Control': 'public, max-age=30, stale-while-revalidate=60' }
  );
});

/* --------------------------- message feed ------------------------- */

function approvedMessage(id) {
  return one(
    `SELECT id, message, nickname, created_at, approved_at
       FROM messages WHERE id = ? AND status = 'approved'`,
    id
  );
}

on('GET', '/api/messages', ({ res, query }) => {
  const page = clamp(Number.parseInt(query.get('page') ?? '1', 10) || 1, 1, 100000);
  const limit = clamp(Number.parseInt(query.get('limit') ?? '12', 10) || 12, 1, 24);
  const rawQ = sanitizeQuery(query.get('q') || '');
  const hasQ = [...rawQ].length >= 2;

  const where = hasQ
    ? "status = 'approved' AND (message LIKE ? ESCAPE '\\' OR COALESCE(nickname, '') LIKE ? ESCAPE '\\')"
    : "status = 'approved'";
  const like = hasQ ? [`%${escapeLike(rawQ)}%`, `%${escapeLike(rawQ)}%`] : [];

  const totalRow = one(`SELECT COUNT(*) AS c FROM messages WHERE ${where}`, ...like);
  const total = totalRow.c;
  const pages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, pages);

  const items = q(
    `SELECT id, message, nickname, created_at, approved_at
       FROM messages WHERE ${where}
      ORDER BY approved_at DESC, id DESC
      LIMIT ? OFFSET ?`,
    ...like,
    limit,
    (safePage - 1) * limit
  );

  sendJson(
    res,
    200,
    { total, page: safePage, pages, items },
    { 'Cache-Control': 'public, max-age=30' }
  );
});

on('GET', '/api/messages/random', ({ res }) => {
  const item = one(
    `SELECT id, message, nickname, created_at, approved_at
       FROM messages WHERE status = 'approved'
      ORDER BY RANDOM() LIMIT 1`
  );
  if (!item) return sendJson(res, 404, { error: 'هنوز ستاره‌ای ثبت نشده است.' });
  sendJson(res, 200, item, { 'Cache-Control': 'no-store' });
});

on('GET', '/api/messages/:id', ({ res, params }) => {
  if (!/^\d+$/.test(params.id)) return sendJson(res, 404, { error: 'پیام پیدا نشد.' });
  const item = approvedMessage(Number(params.id));
  if (!item) return sendJson(res, 404, { error: 'پیام پیدا نشد.' });
  sendJson(res, 200, item, { 'Cache-Control': 'public, max-age=120' });
});

/* --------------------------- submission --------------------------- */

on('POST', '/api/messages', async ({ req, res }) => {
  const body = parseJson(await readBody(req, config.bodyLimit));
  if (!body) return sendJson(res, 400, { error: 'درخواست نامعتبر است.' });

  // honeypot: bots fill hidden fields — silently accept and drop
  if (typeof body.hp === 'string' && body.hp.trim() !== '') {
    return sendJson(res, 201, { ok: true, status: 'pending' });
  }

  if (body.consent !== true) {
    return sendJson(res, 400, { error: 'برای انتشار پیام، لطفاً موافقتت را تأیید کن.' });
  }

  // soft bot timing check (clock-skew safe: only rejects clearly-too-fast posts)
  const ts = Number(body.ts);
  const now = Date.now();
  if (!Number.isFinite(ts) || (ts > 0 && ts <= now && now - ts < 2500)) {
    return sendJson(res, 429, { error: 'خیلی سریع ارسال شد؛ لطفاً چند لحظه بعد دوباره تلاش کن.' });
  }

  const msg = sanitizeMessage(body.message);
  if (!msg.ok) return sendJson(res, 400, { error: msg.error });

  const nick = sanitizeNickname(body.nickname);
  if (!nick.ok) return sendJson(res, 400, { error: nick.error });

  // read-only gate (3 / 10 min, 10 / day, 15 s cooldown): nothing is
  // consumed unless the write succeeds, so invalid or rejected traffic
  // can never starve a real user's quota
  const ip = getClientIp(req, config.trustProxy);
  const gate = submitGate.peek(ip);
  if (!gate.allowed) {
    return sendJson(res, 429,
      {
        error: gateMessage(gate.scope, gate.retryAfter),
        scope: gate.scope,
        retryAfter: gate.retryAfter,
      },
      { 'Retry-After': String(gate.retryAfter) });
  }

  // publish immediately: message + star are created atomically, so the new
  // star is on the sky (and in the counter) the moment the response arrives
  const positions = q(
    "SELECT star_x AS x, star_y AS y FROM messages WHERE status = 'approved' AND star_x IS NOT NULL"
  );

  let id;
  let star;
  db.exec('BEGIN');
  try {
    // insert as pending first (the schema's CHECK demands a star on any
    // approved row), then light the star and publish — one transaction
    const info = run(
      'INSERT INTO messages (message, nickname, status, created_at) VALUES (?, ?, ?, ?)',
      msg.value,
      nick.value,
      'pending',
      now
    );
    id = Number(info.lastInsertRowid);
    star = generateStar(id, positions);
    run(
      `UPDATE messages
          SET status = 'approved', star_x = ?, star_y = ?, star_size = ?, star_color = ?,
              star_twinkle = ?, approved_at = ?, reviewed_at = ?
        WHERE id = ?`,
      star.x, star.y, star.size, star.color, star.twinkle, now, now, id
    );
    db.exec('COMMIT');
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch { /* ignore */ }
    throw err;
  }

  // tell the admin (fire-and-forget — a slow push service never delays this)
  notifyNewMessage({ id, message: msg.value, nickname: nick.value, createdAt: now })
    .catch((err) => console.warn('[push] notify failed:', err && err.message));

  // the write succeeded — only now is the submit quota consumed
  submitGate.record(ip);

  return sendJson(res, 201, { ok: true, status: 'approved', id, star });
});

/** Persian 429 copy with the remaining wait time spelled out. */
function gateMessage(scope, retryAfter) {
  const t = faDuration(retryAfter);
  if (scope === 'short') return `کمی آرام‌تر؛ ${t} دیگر می‌توانی پیام بعدی‌ات را بفرستی.`;
  if (scope === 'daily') return `سهمیه ارسال امروزت تمام شده؛ ${t} دیگر دوباره باز می‌شود.`;
  return `برای هر پیام ۱۵ ثانیه فاصله لازم است؛ ${t} دیگر می‌توانی بعدی را بفرستی.`;
}

/* --------------------------- SEO files ---------------------------- */

/** Absolute site base: PUBLIC_URL when configured, else a sanitized Host header. */
function baseUrl(req) {
  if (config.publicUrl) return config.publicUrl;
  const host = String(req.headers.host || '');
  // allow only host-shaped values (no slashes, spaces or control chars) so a
  // spoofed Host header can never inject markup into robots/sitemap output
  if (!/^[a-z0-9.-]+(:\d{1,5})?$/i.test(host)) return '';
  const proto = isSecureRequest(req) ? 'https' : 'http';
  return `${proto}://${host}`;
}

on('GET', '/robots.txt', ({ req, res }) => {
  let txt = 'User-agent: *\nAllow: /\nDisallow: /admin\nDisallow: /api/\n';
  const base = baseUrl(req);
  if (base) txt += `\nSitemap: ${base}/sitemap.xml\n`;
  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(txt);
});

on('GET', '/sitemap.xml', ({ req, res }) => {
  const base = baseUrl(req);
  if (!base) return sendJson(res, 404, { error: 'not found' });
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const xml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    `  <url><loc>${esc(base)}/</loc><changefreq>weekly</changefreq><priority>1.0</priority></url>\n` +
    '</urlset>\n';
  res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'no-cache' });
  res.end(xml);
});
