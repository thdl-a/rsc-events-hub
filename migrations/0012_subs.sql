-- Mid-event substitutions. While a bracket is live, staff can swap a player on a team for someone else;
-- the team (and its results) stays, the sub takes the spot in team_members. Each swap is kept here so the
-- archived event can credit the player who left (if they'd already played) and mark both players.
CREATE TABLE team_subs (
  id INTEGER PRIMARY KEY,
  team_id INTEGER NOT NULL,
  out_rsc TEXT NOT NULL,
  out_name TEXT,
  out_tier TEXT,
  out_mmr INTEGER,
  in_rsc TEXT NOT NULL,
  played INTEGER NOT NULL DEFAULT 0,           -- series the team had finished before the swap
  at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX team_subs_team ON team_subs(team_id);

-- On archived rosters: NULL = played the whole event, 'in' = came in as a sub, 'out' = was subbed out.
ALTER TABLE entry_members ADD COLUMN sub TEXT;
