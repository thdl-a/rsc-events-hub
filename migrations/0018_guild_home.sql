-- The RSC Discord server ID is fixed: stored once (set at deploy, never in code) and the Admin tab only turns the check on or off.
ALTER TABLE settings ADD COLUMN discord_guild_home TEXT;
UPDATE settings SET discord_guild_home = COALESCE(discord_guild_id, discord_guild_pending) WHERE id = 1;
