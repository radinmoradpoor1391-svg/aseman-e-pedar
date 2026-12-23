-- 001_init.sql — core schema for آسمان پدر

CREATE TABLE IF NOT EXISTS messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  message      TEXT    NOT NULL CHECK (length(message) BETWEEN 1 AND 200),
  nickname     TEXT             CHECK (nickname IS NULL OR length(nickname) BETWEEN 1 AND 40),
  status       TEXT    NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'approved', 'rejected')),
  star_x       REAL             CHECK (star_x IS NULL OR (star_x >= 0 AND star_x <= 1)),
  star_y       REAL             CHECK (star_y IS NULL OR (star_y >= 0 AND star_y <= 1)),
  star_size    REAL             CHECK (star_size IS NULL OR (star_size > 0 AND star_size <= 6)),
  star_color   TEXT             CHECK (star_color IS NULL OR star_color IN ('white', 'warm', 'gold')),
  star_twinkle INTEGER NOT NULL DEFAULT 0 CHECK (star_twinkle IN (0, 1)),
  created_at   INTEGER NOT NULL,
  approved_at  INTEGER,
  reviewed_at  INTEGER,
  -- an approved message must always carry a complete, valid star
  CHECK (
    status <> 'approved'
    OR (star_x IS NOT NULL AND star_y IS NOT NULL AND star_size IS NOT NULL
        AND star_color IS NOT NULL AND approved_at IS NOT NULL)
  )
);

-- admin moderation lists
CREATE INDEX IF NOT EXISTS idx_messages_status_created
  ON messages (status, created_at DESC);

-- public sky pagination (stable, monotonic id order)
CREATE INDEX IF NOT EXISTS idx_messages_approved_id
  ON messages (id) WHERE status = 'approved';

-- public message feed ordering
CREATE INDEX IF NOT EXISTS idx_messages_approved_at
  ON messages (approved_at DESC, id DESC) WHERE status = 'approved';

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT    PRIMARY KEY,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);
