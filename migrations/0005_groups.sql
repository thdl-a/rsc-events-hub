-- Groups format: group-stage series (bracket 'G') and each team's group.
-- Rebuild series to widen the bracket CHECK and add grp.
PRAGMA defer_foreign_keys = on;
CREATE TABLE series_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round INTEGER NOT NULL,
  bracket TEXT NOT NULL CHECK (bracket IN ('W','L','GF','G')),
  slot INTEGER NOT NULL,
  team_a INTEGER REFERENCES teams(id),
  team_b INTEGER REFERENCES teams(id),
  best_of INTEGER NOT NULL,
  score_a INTEGER,
  score_b INTEGER,
  status TEXT NOT NULL DEFAULT 'pending',
  next_win INTEGER REFERENCES series_new(id),
  next_lose INTEGER REFERENCES series_new(id),
  winner INTEGER REFERENCES teams(id),
  forfeit TEXT,
  next_win_side TEXT,
  next_lose_side TEXT,
  grp TEXT
);
INSERT INTO series_new (id, round, bracket, slot, team_a, team_b, best_of, score_a, score_b, status, next_win, next_lose, winner, forfeit, next_win_side, next_lose_side)
  SELECT id, round, bracket, slot, team_a, team_b, best_of, score_a, score_b, status, next_win, next_lose, winner, forfeit, next_win_side, next_lose_side FROM series;
DROP TABLE series;
ALTER TABLE series_new RENAME TO series;
ALTER TABLE teams ADD COLUMN grp TEXT;
