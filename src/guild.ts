// Discord server membership gate. Only members of the configured server can use the site.
// Checked once at sign-in (OAuth scope guilds.members.read) and carried in the signed session cookie.
// Discord errors never count as "not a member": the sign-in just fails and can be retried.

import type { Session } from "./session";
import { oncePerRequest } from "./timing";

export const JOIN_URL = "https://discord.gg/rsc";
export const DISCORD_API = "https://discord.com";

/** `active` is the RSC server ID stored in the database. When it is set, only members of that server can use the site (there is no on/off switch). */
export interface GuildSettings { active: string | null; maintenance: boolean; maintenanceMessage: string | null }

export const MAINTENANCE_DEFAULT = "The events site is down for maintenance. Please check back soon.";

export function guildSettings(db: D1Database): Promise<GuildSettings> {
  return oncePerRequest(db, "guildSettings", async () => {
    const r = await db.prepare("SELECT discord_guild_home AS a, maintenance_on AS m, maintenance_message AS mm FROM settings WHERE id = 1")
      .first<{ a: string | null; m: number | null; mm: string | null }>();
    return { active: r?.a || null, maintenance: !!r?.m, maintenanceMessage: r?.mm || null };
  });
}

export type Membership = "member" | "not_member" | "error";

/** Is the user (by OAuth token) in the server? Only Discord's explicit "unknown guild/member" answer counts as not a member. */
export async function checkMembership(accessToken: string, guildId: string, apiBase = DISCORD_API): Promise<Membership> {
  if (!/^\d{15,25}$/.test(guildId)) return "error";
  try {
    const r = await fetch(`${apiBase}/api/v10/users/@me/guilds/${guildId}/member`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(5000),
    });
    if (r.ok) return "member";
    if (r.status === 404) {
      const body = (await r.json().catch(() => null)) as { code?: number } | null;
      if (body?.code === 10004 || body?.code === 10007) return "not_member"; // Unknown Guild / Unknown Member
    }
    return "error";
  } catch {
    return "error";
  }
}

export type Gate = "ok" | "signin" | "recheck" | "guest";

/** What this request may do. With the check off, everyone is "ok" (signed in or not, as before). */
export function gateFor(active: string | null, session: Session | null): Gate {
  if (!active) return "ok";
  if (!session) return "signin";
  if (session.g !== active) return "recheck"; // signed in before the check existed or the server changed
  return session.m ? "ok" : "guest";
}

export const GATE_MESSAGE: Record<Exclude<Gate, "ok">, string> = {
  signin: "Sign in with Discord to use the events site.",
  recheck: "Please sign in again.",
  guest: "Join the RSC Discord to use the events site.",
};

/**
 * Staff bookkeeping at sign-in (only when a membership answer came back).
 * In the server: note when they were last confirmed. Not in the server: pause their staff access (kept, not deleted),
 * except protected staff and the last active Admin, so the site can never be left without someone who can restore access.
 */
export async function syncStaff(db: D1Database, discordId: string, username: string, member: boolean): Promise<void> {
  const a = await db.prepare("SELECT role, protected, paused_at FROM admins WHERE discord_id = ?").bind(discordId)
    .first<{ role: string; protected: number; paused_at: string | null }>();
  if (!a) return;
  if (member) {
    await db.prepare("UPDATE admins SET last_seen = datetime('now') WHERE discord_id = ?").bind(discordId).run();
    return;
  }
  if (a.protected || a.paused_at) return;
  // One statement counts and pauses, so two Admins signing in at once can't both pause and leave none.
  const w = await db.prepare(`UPDATE admins SET paused_at = datetime('now') WHERE discord_id = ? AND paused_at IS NULL AND protected = 0
    AND (role != 'admin' OR (SELECT COUNT(*) FROM admins WHERE role = 'admin' AND paused_at IS NULL) > 1)`).bind(discordId).run();
  if (!w.meta.changes) return;
  await db.prepare("INSERT INTO audit_log (discord_id, name, role, action, detail) VALUES (?, ?, ?, 'Staff access paused', 'Signed in while not in the RSC Discord')")
    .bind(discordId, username, a.role).run();
}
