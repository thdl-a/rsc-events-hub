-- Test mode: made-up players for dry-run events. They live only while a test event exists and never reach history, stats or exports.
CREATE TABLE test_players (
  rsc_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  mmr INTEGER NOT NULL,
  tier TEXT
);
