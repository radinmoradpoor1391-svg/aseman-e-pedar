-- 002_push.sql — Web Push subscriptions for the admin dashboard
--
-- The row holds the browser's push subscription secrets (endpoint, p256dh,
-- auth). They live only in the SQLite database inside DATA_DIR (git-ignored),
-- never in any public file or response other than the authenticated admin API.

CREATE TABLE IF NOT EXISTS push_subscriptions (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  endpoint     TEXT    NOT NULL UNIQUE,
  p256dh       TEXT    NOT NULL,   -- base64url, 65-byte uncompressed P-256 point
  auth         TEXT    NOT NULL,   -- base64url, 16-byte authentication secret
  created_at   INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_subs_seen ON push_subscriptions (last_seen_at);
