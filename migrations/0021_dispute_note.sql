-- A short note (up to 140 characters) the disputing player can add, so staff can tell a wrongly reported score from an in-game issue.
-- Additive only: old code ignores the column, so a code rollback stays safe.
ALTER TABLE reports ADD COLUMN dispute_note TEXT;
