-- In-game lobby (room RSC### and a 4-digit passcode) for each series once both teams are known.
-- Only staff and the two teams in that series ever see it.
-- Keyed by series AND the pair of teams: a cleared or redone series with the same two teams keeps its lobby,
-- and a series id reused for a different pairing gets a new one. No foreign key, because series rows are deleted and rebuilt.
-- Room numbers count up from 100 within one event; the table is emptied when an event is cleared or a new one is created.
CREATE TABLE lobbies (
  series_id INTEGER NOT NULL,
  team_lo INTEGER NOT NULL,         -- the smaller of the two team ids
  team_hi INTEGER NOT NULL,         -- the larger
  room INTEGER NOT NULL UNIQUE,     -- shown as RSC<room>
  pass TEXT NOT NULL,               -- 4 digits, 1000-9999
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (series_id, team_lo, team_hi)
);
