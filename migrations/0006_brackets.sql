-- Several brackets per event, split by tier or division at team review.
CREATE TABLE brackets (
  id INTEGER PRIMARY KEY,
  pos INTEGER NOT NULL DEFAULT 0,          -- display order, high → low
  name TEXT NOT NULL,
  keys TEXT NOT NULL,                      -- JSON array of tier/division keys, high → low ("all" when not split)
  format TEXT,                             -- single | double | groups, set when the bracket starts
  status TEXT NOT NULL DEFAULT 'review' CHECK (status IN ('review','live','complete'))
);
ALTER TABLE teams ADD COLUMN bracket_id INTEGER REFERENCES brackets(id);
ALTER TABLE series ADD COLUMN bracket_id INTEGER REFERENCES brackets(id);

-- A tournament already in team review or later becomes one bracket holding everything.
INSERT INTO brackets (id, pos, name, keys, format, status)
  SELECT 1, 0, 'Main', '["all"]',
    CASE WHEN status IN ('live','complete','exported') THEN COALESCE(json_extract(config, '$.format'), 'single') END,
    CASE WHEN status = 'live' THEN 'live' WHEN status IN ('complete','exported') THEN 'complete' ELSE 'review' END
  FROM tournament WHERE status IN ('team_review','live','complete','exported');
UPDATE teams SET bracket_id = 1 WHERE EXISTS (SELECT 1 FROM brackets WHERE id = 1);
UPDATE series SET bracket_id = 1 WHERE EXISTS (SELECT 1 FROM brackets WHERE id = 1);
