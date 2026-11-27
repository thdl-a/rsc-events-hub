-- Auto-balanced teams are flagged so re-balancing never touches premade teams (mixed signups).
ALTER TABLE teams ADD COLUMN generated INTEGER NOT NULL DEFAULT 0;
-- Teams in an existing solo tournament were all auto-generated.
UPDATE teams SET generated = 1 WHERE (SELECT json_extract(config, '$.signupType') FROM tournament WHERE id = 1) = 'solo';
