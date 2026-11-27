-- Protected admins can't be removed from the admin page (set directly in D1, not in code).
ALTER TABLE admins ADD COLUMN protected INTEGER NOT NULL DEFAULT 0;
