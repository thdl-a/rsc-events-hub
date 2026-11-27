-- Captains can add teammates directly (no invite). added_by = RSC ID of the player who added them (NULL = joined themselves).
ALTER TABLE team_members ADD COLUMN added_by TEXT;
-- A player who left a team they were added to can't be added back to that team.
CREATE TABLE team_leaves (
  team_id INTEGER NOT NULL,
  rsc_id TEXT NOT NULL,
  PRIMARY KEY (team_id, rsc_id)
);
