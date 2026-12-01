-- A copy of the Contracts Google Sheet in D1, so no request waits on Google.
-- Requests read the copy; it is refreshed from Google in the background at most every 10 minutes (one request does it),
-- and rewritten only when the sheet changed. If Google is unreachable, the last good copy keeps being used.
-- Rows:
--   "<tab>:<sheet id>"               meta row for a tab (MMS, Contracts) or "season:<sheet id>": current version and last check
--   "<tab>:<sheet id>:<version>#<n>" one part of that version's rows, as JSON (a tab is split into parts to keep rows small)
--   "sync"                           lease, so only one request refreshes at a time
-- Additive: older code ignores this table.
CREATE TABLE sheet_cache (
  k TEXT PRIMARY KEY,
  body TEXT,
  version TEXT,
  checked_at INTEGER NOT NULL DEFAULT 0  -- ms since epoch
);
