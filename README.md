# آسمان پدر — Aseman-e Pedar

> **هر ستاره، یک پیام برای پدر** — Every message is a star.

A production-ready, premium RTL Persian single-page website where approved messages to fathers
become clickable stars in a shared night sky.

- **Zero runtime dependencies** — plain Node.js (`node:http`, `node:sqlite`, `node:zlib`, `node:crypto`)
- **Canvas 2D starfield** — no WebGL, no Three.js, no heavy libraries
- **Real database** — SQLite (WAL) with migrations, indexes and constraints
- **Instant publication** — every submission becomes a star the moment it is sent; the admin can still reject or delete it later
- **Web Push for the admin** — browser notifications on every new message (Service Worker + VAPID, no polling), even with the site closed
- **Cinematic star birth** — after a successful submission the page fades to black, holds for ~3.4 s,
  a golden-white point of light breathes in the centre, then the sky returns and the new star takes
  one delicate glow at its real position (skipped entirely under `prefers-reduced-motion`)
- **Your star, your colour** — the sender's own star shines **turquoise `#55E6F2`** for that browser
  session only (`sessionStorage`, never sent to the server); every other visitor sees the exact same
  star in the normal gold
- **Protected admin dashboard** — scrypt-hashed password (never stored in clear text), DB-backed sessions, CSRF, rate limiting

---

## Quick start

Requires **Node.js ≥ 22.5** (uses the built-in `node:sqlite` module). Nothing to install.

```bash
cp .env.example .env      # then set ADMIN_PASSWORD_HASH (see .env.example)
npm start                 # or: npm run dev  (auto-restart on change)
```

Open <http://localhost:3000>. The moderation panel lives at <http://localhost:3000/admin>.

> In development, if neither credential is set a random password is generated and printed to the console.
> In production the server **refuses to start** without `ADMIN_PASSWORD_HASH` (preferred) or `ADMIN_PASSWORD`.

The database is created and migrated automatically on first run (`data/aseman.db`).

### Demo data (optional)

The site ships with an **empty** database — all counts come from real approved rows only.

```bash
npm run seed:demo    # 40 sample approved messages + 3 pending (for visual review)
npm run wipe:demo    # remove all messages again
```

---

## Environment variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `HOST` | `0.0.0.0` | Bind address |
| `NODE_ENV` | `development` | `production` enables strict checks (required admin credential) |
| `ADMIN_PASSWORD_HASH` | — | **Preferred.** scrypt hash `scrypt$N$r$p$salt$hash` — the clear-text password never lives in a file (generator command in `.env.example`) |
| `ADMIN_PASSWORD` | — | Dev convenience: plain password, hashed in memory at startup and never written anywhere |
| `TRUST_PROXY` | `false` | `true` behind nginx/caddy so rate limiting uses `X-Forwarded-For` and HTTPS is detected |
| `PUBLIC_URL` | — | Public origin for `sitemap.xml` / canonical URLs, e.g. `https://aseman-pedar.example.com` |
| `DATA_DIR` | `data` | Directory for the SQLite database (relative to project root) |

`.env` is git-ignored; `.env.example` documents every key.

---

## Scripts

| Command | What it does |
|---|---|
| `npm start` | Run the server |
| `npm run dev` | Run with `node --watch` (auto-restart) |
| `npm test` | End-to-end API test suite (server must be running) — 60 assertions incl. the submit rate-limit checks. Set `ADMIN_PASSWORD` (current) and optionally `OLD_ADMIN_PASSWORD` (must be rejected) in the environment |
| `npm run test:push` | End-to-end Web Push test with a local mock push service — 29 assertions incl. RFC 8291 decryption and VAPID signature verification |
| `npm run test:ratelimit` | Unit tests for the submit gate — 23 assertions covering the 10-min, 24-h and 15-s windows with a fake clock (runs instantly, no server needed) |
| `npm run seed:demo` | Insert demo messages for visual review |
| `npm run wipe:demo` | Delete all messages |
| `npm run generate:assets` | Regenerate `og.png` and favicons (no image libraries — raw PNG encoder) |

---

## Project structure

```
server/
  index.js            HTTP dispatcher, security/CSRF checks, graceful shutdown
  config.js           .env loader + validated configuration
  router.js           tiny method+path router with :params
  db.js               SQLite connection, migration runner (schema_migrations)
  migrations/001_init.sql   messages + sessions schema, indexes, constraints
  migrations/002_push.sql   push_subscriptions (Web Push endpoints for the admin)
  security.js         CSP/security headers, secure-request & origin checks
  sanitize.js         input validation (preserves ZWNJ U+200C), HTML rejection
  stars.js            deterministic SHA-256 star placement (rejection sampling)
  auth.js             scrypt password check (stored hash or dev plain) + DB-backed sessions
  push.js             VAPID keys, RFC 8291 payload encryption, subscription store
  ratelimit.js        login limiter + submit gate (3/10 min, 10/day, 15 s cooldown)
  static.js           static file serving with gzip + ETag + 404 page
  util.js             JSON/body helpers, IP extraction, Persian digits
  routes/public.js    public API + robots/sitemap
  routes/admin.js     login, stats, moderation + push subscription endpoints
public/
  index.html          main page (hero, sky, compose, messages, about, footer)
  admin.html          moderation dashboard (noindex, never linked publicly)
  sw.js               Service Worker: shows Web Push notifications, opens /admin on click
  css/main.css        design system + responsive + reduced-motion
  css/admin.css       dashboard styles
  js/sky.js           Canvas 2D starfield (static + dynamic layers, grid hit-index, own-star tint, birth glow)
  js/main.js          nav, reveal, modal, compose form, feed/pagination/search, star-birth sequence
  js/admin.js         dashboard logic + notification opt-in button
  fonts/              self-hosted Vazirmatn variable font (111 KB, wght 100–900)
  assets/og.png       Open Graph image (207 KB, generated)
scripts/              asset generator, API tests, Web Push test, rate-limit unit tests, demo seeder
data/                 git-ignored: aseman.db (SQLite) + vapid.json (private key)
```

---

## API

All responses are JSON unless noted. Unsafe methods require the `sky_csrf` cookie **and**
an `X-CSRF-Token` header (double-submit) plus a matching `Origin`.

### Public

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/health` | Liveness probe `{ ok: true }` |
| `GET` | `/api/sky?offset&limit` | Approved star positions `{ total, offset, limit, stars[] }` — `stars[] = { id, x, y, size, color, twinkle }`, cached 30 s |
| `GET` | `/api/messages?page&limit&q` | Paginated approved feed `{ total, page, pages, items[] }` (max 24/page, search ≥ 2 chars) |
| `GET` | `/api/messages/random` | One random approved message |
| `GET` | `/api/messages/:id` | Single approved message (404 otherwise) |
| `POST` | `/api/messages` | Submit `{ message, nickname?, consent: true, hp, ts }` → `201 { status: 'approved', id, star }` — **published immediately**, the star is returned so the client lights it up without a refetch (honeypot hits still return a fake `pending`) |
| `GET` | `/robots.txt`, `/sitemap.xml` | SEO files |

### Admin push endpoints (session + CSRF, like all admin routes)

| Method | Path | Description |
|---|---|---|
| `GET` | `/api/admin/push/config` | VAPID **public** key + active subscription count |
| `POST` | `/api/admin/push/subscribe` | Store a `PushSubscription` JSON (validated: https endpoint or localhost, 65-byte P-256 key, 16-byte auth secret) |
| `POST` | `/api/admin/push/unsubscribe` | Remove a subscription by endpoint |

### Admin (session cookie `sid`, HttpOnly + SameSite=Lax, 30-day TTL)

| Method | Path | Description |
|---|---|---|
| `POST` | `/api/admin/login` | `{ password }` → session (6/15 min per IP, scrypt verify) |
| `POST` | `/api/admin/logout` | Destroys the session |
| `GET` | `/api/admin/me` | Session check |
| `GET` | `/api/admin/stats` | Counts: pending / approved / rejected / last 24 h |
| `GET` | `/api/admin/messages?status&page&limit&q` | Moderation queue |
| `POST` | `/api/admin/messages/:id/approve` | Approves + assigns a deterministic star position (legacy/moderation use — new submissions are auto-approved) |
| `POST` | `/api/admin/messages/:id/reject` | Rejects |
| `DELETE` | `/api/admin/messages/:id` | Deletes permanently |

**Star positions are generated by the backend** (`server/stars.js`): SHA-256 of `(secret, id)`
mapped into normalized `[0,1]²` with rejection sampling, then de-overlapped against existing stars.
Positions are stable per message id — never computed client-side.

---

## Data model (SQLite)

- **`messages`** — `status CHECK IN ('pending','approved','rejected')`, star columns are `NOT NULL`
  **only when** `status='approved'` (partial index enforces it), `created_at/approved_at/reviewed_at`,
  indexes on `(status, id)` and `(status, approved_at DESC)`.
- **`sessions`** — random 256-bit token id, `expires_at`, cleaned up on access.
- **`push_subscriptions`** (migration `002_push`) — one row per browser subscription:
  `endpoint` (unique), `p256dh`, `auth` (the subscription's secret keys), `created_at`,
  `last_seen_at`. Lives only inside the git-ignored `data/` directory; never exposed to
  unauthenticated clients; rows whose push service answers 404/410 are deleted automatically.

Migrations live in `server/migrations/*.sql` and are applied in order, tracked in `schema_migrations`.

---

## Security

- **Input**: server-side validation only, HTML/`<script>` rejected, ZWNJ preserved for Persian text,
  16 KB body limit, parameterized queries everywhere (LIKE inputs escaped).
- **CSRF**: double-submit cookie + `Origin` check on every unsafe `/api` request.
- **Auth**: scrypt password hashing, random 256-bit session ids in HttpOnly `SameSite=Lax` cookies,
  login rate-limited (6 / 15 min / IP), failed attempts logged.
- **Rate limiting**: submissions gated per IP, all server-side — **3 / 10 min**, **10 / 24 h**, and a
  **15 s cooldown** between two successful posts. The gate is read-only (`peek`) and quota is recorded
  only after the row is safely written, so invalid, malformed or rejected requests never consume a
  slot; every 429 carries Persian copy spelling out the remaining time plus a `Retry-After` header.
  Kept in-process (same lightweight in-memory architecture as the login limiter — no timers, O(1) per
  request, opportunistic pruning), so a restart resets it and multi-process deployments would need a
  shared store (not required for the current single-process design).
- **Bots**: honeypot field (silently accepted and dropped) + minimum 2.5 s form-fill time.
- **Headers**: strict CSP (`default-src 'self'`, `frame-ancestors 'none'`, no inline scripts),
  `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, COOP/CORP,
  HSTS automatically on HTTPS requests.
- **Admin**: `/admin` is `noindex`, disallowed in `robots.txt`, and never linked from the public page.
- **Web Push**: VAPID key pair generated once into `data/vapid.json` (git-ignored, mode 0600);
  payloads encrypted per subscription (RFC 8291 / AES-128-GCM, `node:crypto` only); push
  subscription endpoints must be https (localhost excepted) and are validated structurally;
  subscription management requires an authenticated admin session + CSRF. Sending is
  fire-and-forget — a slow push service never delays an HTTP response.
- **Static**: path-traversal blocked, gzip + ETag caching, JSON 404 for unknown API paths.

---

## Performance

- Total page weight ≈ **130 KB** across **6 requests** (fonts, CSS, JS, 2 API calls); FCP ≈ 0.9 s locally.
- One canvas (the sky section), DPR capped at **1.5**, render throttled to ~30 fps,
  deterministic star positions, adaptive particle density by viewport area.
- Animation pauses on `visibilitychange` (hidden tab), when the sky is off-screen
  (`IntersectionObserver`), and under `prefers-reduced-motion`.
- API responses are cacheable (`max-age=30` + `stale-while-revalidate`); no polling — the feed
  loads progressively (12 cards per page) and the sky loads in batches of ≤ 1000 stars.
- Zero third-party requests: fonts, icons and images are all self-hosted.

---

## Browser notifications (Web Push)

The admin dashboard can notify the admin about **every new message** — including while no tab
of the site is open. No polling: the browser's push service wakes the Service Worker.

**Activation (admin):**

1. Log in to `/admin`.
2. Click **«فعال‌سازی اعلان‌های مرورگر»** in the toolbar — the browser permission prompt appears
   only on this direct click (never automatically).
3. Done — each new submission produces a notification with the message preview + time; clicking
   it opens the moderation list (`/admin#messages`). Clicking the button again turns it off.

Notes: unsupported browsers and blocked permissions show a clear Persian message instead of the
button; the VAPID **public** key is served only to an authenticated admin; the private key stays
in `data/vapid.json`; subscriptions live in the `push_subscriptions` table and are pruned when
the push service reports them dead. `npm run test:push` verifies the whole pipeline (encryption,
VAPID signature, payload, pruning) against a local mock push service.

---

## Deployment

1. `cp .env.example .env`, set `NODE_ENV=production`, a strong `ADMIN_PASSWORD`,
   `TRUST_PROXY=true` and `PUBLIC_URL=https://your-domain` (behind a proxy).
2. `npm start` (or run under pm2/systemd/Docker — the app is a single Node process).
3. Terminate TLS at nginx/caddy and forward to `127.0.0.1:3000`.
4. Back up the `data/` directory — it contains the entire database.

```nginx
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

No build step, no `npm install`, no external services.

---

## Known limitations

- Star positions are stored, not recomputed — resizing the canvas scales coordinates proportionally
  (no pan/zoom map; deliberately omitted for mobile robustness).
- Rate limits and sessions are in-process/SQLite: a single instance is assumed (horizontal scaling
  would need a shared store).
- Search is `LIKE`-based (no FTS index) — fine for tens of thousands of messages.
- Deployment to a live host was not performed here; follow the deployment section above.

---

MIT © آسمان پدر
