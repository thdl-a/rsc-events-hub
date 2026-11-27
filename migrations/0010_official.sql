-- Unofficial (test/practice) events are kept in history but left out of every leaderboard and public list.
ALTER TABLE events ADD COLUMN official INTEGER NOT NULL DEFAULT 1;
