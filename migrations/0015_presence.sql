-- "Currently online": last time each signed-in person's page checked in (written at most once a minute per person).
CREATE TABLE presence (discord_id TEXT PRIMARY KEY, name TEXT NOT NULL, seen_at INTEGER NOT NULL);
