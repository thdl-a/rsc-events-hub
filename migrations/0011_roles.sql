-- Two staff roles: 'head' (Admin / Committee Head: everything) and 'member' (Events Committee Member: run events).
-- Existing admins become heads, so nobody loses access.
ALTER TABLE admins ADD COLUMN role TEXT NOT NULL DEFAULT 'head' CHECK (role IN ('head', 'member'));

-- Who did what, for heads to review. Written by the server for every successful staff change.
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL DEFAULT (datetime('now')),
  discord_id TEXT NOT NULL,
  name TEXT,
  role TEXT NOT NULL,
  action TEXT NOT NULL,
  detail TEXT
);
CREATE INDEX audit_log_at ON audit_log(id DESC);
