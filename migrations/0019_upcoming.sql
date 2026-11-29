-- Upcoming (announced, not yet running) events, and the Discord role to ping when one is announced.
-- Additive only: old code keeps working against this schema.
CREATE TABLE upcoming_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  summary TEXT NOT NULL DEFAULT '',
  details TEXT NOT NULL DEFAULT '',
  starts_at TEXT NOT NULL,                       -- UTC ISO
  signups_open_at TEXT,                          -- UTC ISO, informational
  signup_close_at TEXT,                          -- UTC ISO
  announcement_url TEXT,                         -- optional link to the Discord announcement
  discord_message_id TEXT,                       -- the webhook post, so edits can update it
  status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'started')),
  created_by TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX upcoming_starts ON upcoming_events(status, starts_at);

ALTER TABLE settings ADD COLUMN announce_role_id TEXT;
