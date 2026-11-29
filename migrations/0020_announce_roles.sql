-- Several roles can be pinged by an announcement (up to 5, each with a label), plus an opt-in @everyone.
-- Additive only. The old single announce_role_id column stays (and is kept in step with the first role) so a code rollback still works.
ALTER TABLE settings ADD COLUMN announce_roles TEXT NOT NULL DEFAULT '[]';        -- JSON: [{"id": "...", "label": "..."}]
ALTER TABLE settings ADD COLUMN announce_everyone_ok INTEGER NOT NULL DEFAULT 0;  -- 1 = announcements may ping @everyone
UPDATE settings SET announce_roles = json_array(json_object('id', announce_role_id, 'label', 'Events'))
  WHERE announce_role_id IS NOT NULL AND announce_role_id != '';
ALTER TABLE upcoming_events ADD COLUMN pings TEXT;                                -- JSON: role ids (and "everyone") pinged by the Discord post
-- Posts already in Discord pinged the single old role (or nobody): record that, so an edit or repost keeps exactly those pings.
UPDATE upcoming_events SET pings = CASE
    WHEN (SELECT announce_role_id FROM settings WHERE id = 1) IS NULL OR (SELECT announce_role_id FROM settings WHERE id = 1) = '' THEN '[]'
    ELSE json_array((SELECT announce_role_id FROM settings WHERE id = 1)) END
  WHERE discord_message_id IS NOT NULL;
