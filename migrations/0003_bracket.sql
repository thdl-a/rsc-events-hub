-- Bracket results and advancement targets.
ALTER TABLE series ADD COLUMN winner INTEGER REFERENCES teams(id);
ALTER TABLE series ADD COLUMN forfeit TEXT;          -- 'a' | 'b' = side that forfeited
ALTER TABLE series ADD COLUMN next_win_side TEXT;    -- 'a' | 'b'
ALTER TABLE series ADD COLUMN next_lose_side TEXT;   -- 'a' | 'b' (double elim)
ALTER TABLE reports ADD COLUMN reporter_team INTEGER REFERENCES teams(id);
ALTER TABLE reports ADD COLUMN created_at TEXT;
