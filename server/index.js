import http from 'node:http';
import { randomBytes } from 'node:crypto';
import { config } from './config.js';
import { sendJson, parseCookies, safeEqual, appendSetCookie } from './util.js';
import { applySecurityHeaders, isSecureRequest, validOrigin } from './security.js';
import { dispatch } from './router.js';
import { serveStatic, notFoundPage } from './static.js';
import { db } from './db.js';

// register API routes (side-effect imports)
import './routes/public.js';
import './routes/admin.js';

const CSRF_COOKIE = 'sky_csrf';
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

function ensureCsrfCookie(req, res) {
  const cookies = parseCookies(req.headers.cookie);
  let token = cookies[CSRF_COOKIE];
  if (!token || token.length < 20 || token.length > 128) {
    token = randomBytes(24).toString('base64url');
    const attrs = [`${CSRF_COOKIE}=${token}`, 'Path=/', 'SameSite=Lax', 'Max-Age=2592000'];
    if (isSecureRequest(req)) attrs.push('Secure');
    appendSetCookie(res, attrs.join('; '));
  }
  return token;
}

const server = http.createServer(async (req, res) => {
  const t0 = Date.now();
  let pathname = '/';
  try {
    applySecurityHeaders(req, res);

    let url;
    try {
      url = new URL(req.url, 'http://internal');
    } catch {
      return sendJson(res, 400, { error: 'bad request' });
    }
    try {
      pathname = decodeURIComponent(url.pathname);
    } catch {
      return sendJson(res, 400, { error: 'bad request' });
    }

    const csrf = ensureCsrfCookie(req, res);

    // CSRF: double-submit token + origin check on every state-changing API call
    if (UNSAFE.has(req.method) && pathname.startsWith('/api/')) {
      if (!validOrigin(req)) return sendJson(res, 403, { error: 'origin mismatch' });
      const header = req.headers['x-csrf-token'];
      if (!header || !safeEqual(String(header), csrf)) {
        return sendJson(res, 403, { error: 'درخواست نامعتبر است. صفحه را تازه‌سازی کنید.' });
      }
    }

    const match = dispatch(req, res, pathname, url.searchParams);
    if (match) {
      await match.handler({
        req,
        res,
        params: match.params,
        query: url.searchParams,
        cookies: parseCookies(req.headers.cookie),
      });
    } else if (pathname.startsWith('/api/')) {
      sendJson(res, 404, { error: 'not found' });
    } else if (req.method === 'GET' || req.method === 'HEAD') {
      const served = serveStatic(req, res, pathname);
      if (!served) {
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
        res.end(notFoundPage());
      }
    } else {
      sendJson(res, 405, { error: 'method not allowed' });
    }

    if (pathname.startsWith('/api/')) {
      console.log(`${req.method} ${pathname} -> ${res.statusCode} (${Date.now() - t0}ms)`);
    }
  } catch (err) {
    console.error(`[error] ${req.method} ${req.url}:`, err);
    if (!res.headersSent) {
      const status = err && err.code === 'LIMIT' ? 413 : 500;
      sendJson(res, status, { error: status === 413 ? 'payload too large' : 'خطای داخلی سرور' });
    } else {
      try { res.end(); } catch { /* ignore */ }
    }
  }
});

server.listen(config.port, config.host, () => {
  const shown = config.host === '0.0.0.0' ? 'localhost' : config.host;
  console.log('');
  console.log('  ✦ آسمان پدر — Aseman-e Pedar');
  console.log(`  ➜ http://${shown}:${config.port}`);
  console.log(`  ➜ http://${shown}:${config.port}/admin  (moderation)`);
  console.log(`  mode: ${config.isProd ? 'production' : 'development'} | db: ${config.dataDir}`);
  if (config.generatedPassword) {
    console.log('');
    console.log('  ! No admin credentials configured — a random password was generated for THIS run:');
    console.log(`      ${config.adminPassword}`);
    console.log('    Set ADMIN_PASSWORD_HASH (preferred) or ADMIN_PASSWORD in .env to keep it stable.');
  }
  console.log('');
});

function shutdown(signal) {
  console.log(`\n[server] ${signal} — shutting down`);
  server.close(() => {
    try { db.close(); } catch { /* ignore */ }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
