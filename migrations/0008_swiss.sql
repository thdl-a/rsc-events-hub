-- Swiss format (bracket 'S') and fixed-length series flag. Rebuild series to widen the bracket CHECK.
PRAGMA defer_foreign_keys = on;
CREATE TABLE series_new (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  round INTEGER NOT NULL,
  bracket TEXT NOT NULL CHECK (bracket IN ('W','L','GF','G','S')),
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
  grp TEXT,
  bracket_id INTEGER REFERENCES brackets(id),
  fixed INTEGER NOT NULL DEFAULT 0          -- 1 = every game is played (group series of 3 games, tiebreakers)
);
INSERT INTO series_new (id, round, bracket, slot, team_a, team_b, best_of, score_a, score_b, status, next_win, next_lose, winner, forfeit, next_win_side, next_lose_side, grp, bracket_id, fixed)
  SELECT id, round, bracket, slot, team_a, team_b, best_of, score_a, score_b, status, next_win, next_lose, winner, forfeit, next_win_side, next_lose_side, grp, bracket_id,
    CASE WHEN bracket = 'G' THEN 1 ELSE 0 END FROM series;
DROP TABLE series;
ALTER TABLE series_new RENAME TO series;
