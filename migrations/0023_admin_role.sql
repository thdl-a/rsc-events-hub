-- Three staff roles instead of two:
--   admin  = the whole site: maintenance mode, Contracts sheet, tier order, who the Admins and Heads are, clearing the audit log.
--   head   = Events Committee Head: everything about events, history, players and committee members.
--   member = Events Committee Member: hosts events.
-- SQLite can't widen a CHECK constraint, so the table is rebuilt with the same columns and data.
-- Existing protected Heads become Admins; every other Head becomes an Events Committee Head. If there is no protected
-- Head (a fresh dev database), every Head becomes an Admin so nobody is locked out of the site settings.
-- To roll the code back: UPDATE admins SET role = 'head' WHERE role = 'admin'; (the old code knows only head and member).
CREATE TABLE admins_new (
  discord_id TEXT PRIMARY KEY,
  label TEXT,
  protected INTEGER NOT NULL DEFAULT 0,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'head', 'member')),
  paused_at TEXT,
  last_seen TEXT
);
INSERT INTO admins_new (discord_id, label, protected, role, paused_at, last_seen)
  SELECT discord_id, label, protected,
    CASE WHEN role = 'head' AND (protected = 1 OR NOT EXISTS (SELECT 1 FROM admins WHERE role = 'head' AND protected = 1)) THEN 'admin' ELSE role END,
    paused_at, last_seen
  FROM admins;
DROP TABLE admins;
ALTER TABLE admins_new RENAME TO admins;
