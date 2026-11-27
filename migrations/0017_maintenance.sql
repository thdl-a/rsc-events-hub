-- Maintenance mode: while on, only staff can use the site; everyone else sees a "back soon" page.
ALTER TABLE settings ADD COLUMN maintenance_on INTEGER NOT NULL DEFAULT 0;
ALTER TABLE settings ADD COLUMN maintenance_message TEXT;
