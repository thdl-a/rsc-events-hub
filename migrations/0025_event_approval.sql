-- Events created by an Events Committee Member need a Head's or an Admin's approval before the bracket can start.
-- Events created by a Head or an Admin, and test events, don't. Additive: older code ignores these columns.
ALTER TABLE tournament ADD COLUMN created_by TEXT;                          -- Discord ID of whoever created it
ALTER TABLE tournament ADD COLUMN needs_approval INTEGER NOT NULL DEFAULT 0;  -- 1 = created by a member
ALTER TABLE tournament ADD COLUMN approved_by TEXT;                         -- Discord ID of the Head or Admin who approved
ALTER TABLE tournament ADD COLUMN approved_name TEXT;                       -- their name at the time
ALTER TABLE tournament ADD COLUMN approved_at TEXT;
