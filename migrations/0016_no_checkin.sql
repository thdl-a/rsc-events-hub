-- Check-in is gone: a signup counts as present. An event at the old check-in stage goes back to "signups closed".
UPDATE tournament SET status = 'signups_closed' WHERE status = 'checkin';
UPDATE signups SET checked_in = 1;
-- Teams removed by staff during the bracket: their remaining series count as forfeits.
ALTER TABLE teams ADD COLUMN removed_at TEXT;
