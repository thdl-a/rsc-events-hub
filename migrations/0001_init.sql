-- Single-row app settings (edited from the admin settings page)
CREATE TABLE settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  contracts_sheet_id TEXT,
  tier_order TEXT NOT NULL DEFAULT '[]'   -- JSON array, high -> low
);
INSERT INTO settings (id) VALUES (1);

CREATE TABLE admins (
  discord_id TEXT PRIMARY KEY,
  label TEXT
);

CREATE TABLE links (
  discord_id TEXT PRIMARY KEY,
  rsc_id TEXT NOT NULL UNIQUE,
  linked_at TEXT NOT NULL DEFAULT (datetime('now')),
  linked_by TEXT                           -- discord_id of admin for manual links, NULL = self
);

CREATE TABLE mmr_overrides (
  rsc_id TEXT PRIMARY KEY,
  mmr INTEGER NOT NULL,
  tier TEXT
);

-- At most one row: the single active tournament
CREATE TABLE tournament (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  config TEXT NOT NULL DEFAULT '{}',       -- JSON
  exported INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  seed INTEGER
);

CREATE TABLE signups (
  rsc_id TEXT PRIMARY KEY,
  team_id INTEGER REFERENCES teams(id),
  status TEXT NOT NULL DEFAULT 'signed_up', -- signed_up | waitlist | withdrawn | dropped
  checked_in INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE team_members (
  team_id INTEGER NOT NULL REFERENCES teams(id),
  rsc_id TEXT NOT NULL,
  accepted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (team_id, rsc_id)
);

CREATE TABLE series (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round INTEGER NOT NULL,
  bracket TEXT NOT NULL CHECK (bracket IN ('W','L','GF')),
  slot INTEGER NOT NULL,
  team_a INTEGER REFERENCES teams(id),
  team_b INTEGER REFERENCES teams(id),
  best_of INTEGER NOT NULL,
  score_a INTEGER,
  score_b INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  next_win INTEGER REFERENCES series(id),
  next_lose INTEGER REFERENCES series(id)
);

CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  series_id INTEGER NOT NULL REFERENCES series(id),
  reported_by TEXT NOT NULL,
  score_a INTEGER NOT NULL,
  score_b INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending','confirmed','disputed','overridden')),
  confirmed_by TEXT
);
