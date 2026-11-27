-- Discord server membership: only members of the server can use the site.
-- discord_guild_id: the active check (NULL = off). The ID lives here, never in code.
-- A new ID starts as pending and turns on only after the Head who saved it signs in and is confirmed as a member,
-- so a wrong ID can't lock everyone out.
ALTER TABLE settings ADD COLUMN discord_guild_id TEXT;
ALTER TABLE settings ADD COLUMN discord_guild_pending TEXT;
ALTER TABLE settings ADD COLUMN discord_guild_pending_by TEXT;

-- Staff who sign in while not in the server are paused (kept, but no staff access) until a Head restores or removes them.
ALTER TABLE admins ADD COLUMN paused_at TEXT;
-- Last time this staff member was confirmed in the server at sign-in.
ALTER TABLE admins ADD COLUMN last_seen TEXT;
