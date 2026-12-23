import { statSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { PUBLIC_DIR } from './config.js';

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

const COMPRESSIBLE = new Set(['.html', '.css', '.js', '.svg', '.json', '.txt', '.xml']);
const ONE_HOUR = 3600;

/** path -> { mtimeMs, size, etag, buf, gz } — files are tiny; cache them all. */
const cache = new Map();

function cacheControlFor(ext) {
  if (ext === '.html') return 'no-cache';
  if (ext === '.woff2') return 'public, max-age=604800';
  if (ext === '.png' || ext === '.jpg' || ext === '.webp' || ext === '.ico' || ext === '.svg') {
    return 'public, max-age=86400';
  }
  if (ext === '.css' || ext === '.js') return 'public, max-age=3600';
  return 'public, max-age=600';
}

function load(abs) {
  const st = statSync(abs);
  const hit = cache.get(abs);
  if (hit && hit.mtimeMs === st.mtimeMs && hit.size === st.size) return hit;

  const buf = readFileSync(abs);
  const ext = path.extname(abs).toLowerCase();
  const entry = {
    mtimeMs: st.mtimeMs,
    size: st.size,
    ext,
    etag: `"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`,
    buf,
    gz: null,
  };
  if (COMPRESSIBLE.has(ext) && buf.length > 1024) {
    entry.gz = gzipSync(buf, { level: 6 });
  }
  cache.set(abs, entry);
  return entry;
}

function notModified(res, entry) {
  res.writeHead(304, { ETag: entry.etag, 'Cache-Control': cacheControlFor(entry.ext) });
  res.end();
}

/** Serve a static file. Returns true when the request was handled. */
export function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return false;

  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel === '/admin' || rel === '/admin/') rel = '/admin.html';

  const abs = path.resolve(PUBLIC_DIR, '.' + rel);
  if (abs !== PUBLIC_DIR && !abs.startsWith(PUBLIC_DIR + path.sep)) return false; // traversal

  let entry;
  try {
    const st = statSync(abs);
    if (!st.isFile()) return false;
    entry = load(abs);
  } catch {
    return false;
  }

  const ifNoneMatch = req.headers['if-none-match'];
  if (ifNoneMatch && ifNoneMatch.split(',').some((t) => t.trim() === entry.etag)) {
    notModified(res, entry);
    return true;
  }

  const headers = {
    'Content-Type': TYPES[entry.ext] || 'application/octet-stream',
    'Content-Length': String(entry.size),
    ETag: entry.etag,
    'Cache-Control': cacheControlFor(entry.ext),
  };

  const acceptsGzip = String(req.headers['accept-encoding'] || '').includes('gzip');
  if (entry.gz && acceptsGzip) {
    headers['Content-Encoding'] = 'gzip';
    headers['Content-Length'] = String(entry.gz.length);
    headers.Vary = 'Accept-Encoding';
  }

  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : entry.gz && acceptsGzip ? entry.gz : entry.buf);
  return true;
}

/** Minimal styled 404 page (uses the main stylesheet — CSP-safe). */
export function notFoundPage() {
  return `<!doctype html>
<html lang="fa" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>ستاره‌ای پیدا نشد | آسمان پدر</title>
<link rel="stylesheet" href="/css/main.css">
</head>
<body>
<main class="error-page">
  <span class="error-star" aria-hidden="true">✦</span>
  <p class="error-code">۴۰۴</p>
  <h1>این ستاره پیدا نشد</h1>
  <p>شاید جای دیگری در آسمان بدرخشد.</p>
  <a class="btn btn-gold" href="/">بازگشت به آسمان پدر</a>
</main>
</body>
</html>`;
}
