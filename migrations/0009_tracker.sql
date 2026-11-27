-- Permanent history (player + event tracker). Live tables are cleared when an event is archived; these keep everything.
-- Rows store snapshots (names, tiers, MMR as they were at the event) so later sheet changes never rewrite history.

CREATE TABLE seasons (
  id INTEGER PRIMARY KEY,
  number INTEGER NOT NULL UNIQUE,
  name TEXT NOT NULL,
  current INTEGER NOT NULL DEFAULT 0          -- 1 = default season for new events
);

CREATE TABLE events (
  id INTEGER PRIMARY KEY,
  season_id INTEGER REFERENCES seasons(id),
  number INTEGER,                              -- event number within the season
  name TEXT NOT NULL,
  game_mode TEXT NOT NULL,
  team_size INTEGER NOT NULL,
  signup_type TEXT NOT NULL,
  split TEXT NOT NULL DEFAULT 'none',
  started_at TEXT,                             -- scheduled start (UTC ISO)
  archived_at TEXT NOT NULL DEFAULT (datetime('now')),
  team_count INTEGER NOT NULL DEFAULT 0,
  config TEXT NOT NULL DEFAULT '{}',           -- full event config (JSON) as it was
  schema_version INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX events_season ON events(season_id, number);

CREATE TABLE event_brackets (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  pos INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  keys TEXT NOT NULL DEFAULT '["all"]',
  format TEXT NOT NULL,
  team_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX event_brackets_event ON event_brackets(event_id);

-- One row per team per event.
CREATE TABLE entries (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  bracket_id INTEGER NOT NULL REFERENCES event_brackets(id) ON DELETE CASCADE,
  team_name TEXT NOT NULL,
  seed INTEGER,
  placement INTEGER NOT NULL,                  -- best place of the range (3 for "3rd–4th")
  place_label TEXT NOT NULL,                   -- "1st", "3rd–4th", "9th–11th"
  series_won INTEGER NOT NULL DEFAULT 0,
  series_lost INTEGER NOT NULL DEFAULT 0,
  games_won INTEGER NOT NULL DEFAULT 0,
  games_lost INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX entries_event ON entries(event_id);

-- One row per player per entry. lb_tier = the tier this result counts toward on tier leaderboards.
CREATE TABLE entry_members (
  entry_id INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  rsc_id TEXT NOT NULL,
  name TEXT NOT NULL,
  tier TEXT,
  mmr INTEGER,
  lb_tier TEXT,
  division TEXT,                               -- upper | mid | lower (from the tier order at the time)
  PRIMARY KEY (entry_id, rsc_id)
);
CREATE INDEX entry_members_rsc ON entry_members(rsc_id);

-- Every played series (byes excluded).
CREATE TABLE results (
  id INTEGER PRIMARY KEY,
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  bracket_id INTEGER NOT NULL REFERENCES event_brackets(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,                         -- W | L | GF | G | S
  round INTEGER NOT NULL,
  round_name TEXT NOT NULL,
  entry_a INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  entry_b INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  best_of INTEGER NOT NULL,
  score_a INTEGER,
  score_b INTEGER,
  winner_entry INTEGER NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
  forfeit TEXT
);
CREATE INDEX results_event ON results(event_id);
CREATE INDEX results_a ON results(entry_a);
CREATE INDEX results_b ON results(entry_b);

-- Leaderboard points (editable by admins; changing them re-ranks everything).
CREATE TABLE points_config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  first INTEGER NOT NULL DEFAULT 100,
  second INTEGER NOT NULL DEFAULT 70,
  top4 INTEGER NOT NULL DEFAULT 50,            -- 3rd–4th
  top8 INTEGER NOT NULL DEFAULT 35,            -- 5th–8th
  played INTEGER NOT NULL DEFAULT 20,          -- everyone else
  series_win INTEGER NOT NULL DEFAULT 5
);
INSERT INTO points_config (id) VALUES (1);

-- Bracket weight (multiplies points; e.g. 0.5 for a small side event). Default 1.
ALTER TABLE event_brackets ADD COLUMN weight REAL NOT NULL DEFAULT 1.0;

-- Snapshot each player's name/tier/MMR when the bracket starts, so history records the tier at the time of the event.
ALTER TABLE team_members ADD COLUMN snap_name TEXT;
ALTER TABLE team_members ADD COLUMN snap_tier TEXT;
ALTER TABLE team_members ADD COLUMN snap_mmr INTEGER;

-- The live tournament's archived copy (set when it completes; rewritten if results change afterwards).
ALTER TABLE tournament ADD COLUMN event_id INTEGER;

INSERT INTO seasons (number, name, current) VALUES (28, 'Season 28', 1);
