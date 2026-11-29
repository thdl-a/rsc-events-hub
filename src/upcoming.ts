// Upcoming events: announced but not running yet. Players see them (with a countdown) on the home page; staff manage them
// on the Events tab, can post the announcement to Discord through a webhook (no bot), and can start one, which creates the
// draft tournament from it. The webhook URL is a Cloudflare secret, never stored in the database or the code.
import { json, readBody } from "./http";
import { DEFAULT_CONFIG, getTournament, validateConfig } from "./tournament";

const COLS = `id, title, summary, details, starts_at AS startsAt, signups_open_at AS signupsOpenAt, signup_close_at AS signupCloseAt,
  announcement_url AS announcementUrl, discord_message_id AS discordMessageId, status,
  (discord_message_id = 'pending' AND updated_at >= datetime('now', '-1 minute')) AS sending`;
/** An event stays listed this long after its start time, in case the host hasn't started it yet. */
const GRACE_MS = 6 * 3600e3;

export interface UpcomingRow {
  id: number; title: string; summary: string; details: string; startsAt: string; signupsOpenAt: string | null; signupCloseAt: string | null;
  announcementUrl: string | null; discordMessageId: string | null; status: "scheduled" | "started";
  /** 1 while a request is posting this event to Discord (a claim less than a minute old). */
  sending: number;
}

// ---------- public ----------

export async function listUpcomingPublic(db: D1Database) {
  const since = new Date(Date.now() - GRACE_MS).toISOString();
  const { results } = await db.prepare(`SELECT ${COLS} FROM upcoming_events WHERE status = 'scheduled' AND starts_at > ? ORDER BY starts_at LIMIT 20`).bind(since).all<UpcomingRow>();
  return { events: results.map(({ discordMessageId: _m, status: _s, sending: _x, ...e }) => e) };
}

// ---------- Discord text ----------

const unix = (iso: string) => Math.floor(Date.parse(iso) / 1000);
/** Discord renders these in each reader's own time zone; the second form is a live "in 2 days" countdown. */
const when = (iso: string) => `<t:${unix(iso)}:F> (<t:${unix(iso)}:R>)`;

export function buildAnnouncement(ev: Pick<UpcomingRow, "title" | "summary" | "details" | "startsAt" | "signupsOpenAt" | "signupCloseAt">, roleId: string | null, siteUrl: string) {
  const ping = roleId ? `<@&${roleId}>` : "";
  const fields = [
    { name: "Starts", value: when(ev.startsAt), inline: false },
    ...(ev.signupsOpenAt ? [{ name: "Signups open", value: when(ev.signupsOpenAt), inline: false }] : []),
    ...(ev.signupCloseAt ? [{ name: "Signups close", value: when(ev.signupCloseAt), inline: false }] : []),
    { name: "Sign up", value: `[Open the RSC Events site](${siteUrl})`, inline: false },
  ];
  const description = [ev.summary, ev.details].filter(Boolean).join("\n\n").slice(0, 4000);
  const payload = {
    content: `${ping ? ping + " " : ""}New event: **${ev.title}**`,
    embeds: [{ title: ev.title, url: siteUrl, description, color: 0xffd34d, fields }],
    // Only the one configured role can be pinged; never @everyone or users.
    allowed_mentions: { parse: [] as string[], roles: roleId ? [roleId] : [] },
  };
  const MAX_TEXT = 1990; // Discord rejects messages over 2000 characters
  const compose = (details: string) => [
    `${ping ? ping + "\n" : ""}**${ev.title}**`,
    ev.summary, details,
    `Starts: ${when(ev.startsAt)}`,
    ...(ev.signupsOpenAt ? [`Signups open: ${when(ev.signupsOpenAt)}`] : []),
    ...(ev.signupCloseAt ? [`Signups close: ${when(ev.signupCloseAt)}`] : []),
    `Sign up here: ${siteUrl}`,
  ].filter(Boolean).join("\n\n");
  let text = compose(ev.details);
  if (text.length > MAX_TEXT) { // cut the details (the only long, optional part) so the whole post fits
    const keep = Math.max(0, ev.details.length - (text.length - MAX_TEXT) - 1);
    text = compose(keep > 0 ? ev.details.slice(0, keep).trimEnd() + "…" : "");
  }
  return { payload, text };
}

// ---------- webhook ----------

export interface DiscordCtx {
  /** The DISCORD_ANNOUNCE_WEBHOOK secret (may be unset). */
  webhook?: string | null;
  /** True only when the request is to localhost: lets tests point the webhook at a mock. */
  local: boolean;
  /** Site address, for the link back. */
  origin: string;
  discordId: string;
}

const WEBHOOK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d{15,25}\/[\w-]{20,120}$/;
const LOCAL_WEBHOOK_RE = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/api\/webhooks\/\d+\/[\w-]+$/;
const ROLE_RE = /^\d{17,20}$/;
const MESSAGE_LINK_RE = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/channels\/\d+\/\d+(?:\/\d+)?$/;

type Conn = "ok" | "missing" | "invalid";
function webhookState(cx: DiscordCtx): { state: Conn; url: string | null } {
  const w = (cx.webhook ?? "").trim();
  if (!w) return { state: "missing", url: null };
  if (WEBHOOK_RE.test(w) || (cx.local && LOCAL_WEBHOOK_RE.test(w))) return { state: "ok", url: w };
  return { state: "invalid", url: null };
}

type HookResult = { ok: true; id: string | null } | { ok: false; error: string; gone?: boolean };
async function hook(url: string, method: "POST" | "PATCH" | "DELETE", payload?: unknown, messageId?: string): Promise<HookResult> {
  const target = messageId ? `${url}/messages/${encodeURIComponent(messageId)}` : `${url}?wait=true`;
  try {
    const r = await fetch(target, { method, headers: payload ? { "Content-Type": "application/json" } : undefined, body: payload ? JSON.stringify(payload) : undefined, signal: AbortSignal.timeout(8000) });
    if (r.status === 429) return { ok: false, error: "Discord is rate limiting this. Try again in a minute." };
    if (r.status === 404) {
      // 10015 = Unknown Webhook (the webhook itself is gone); anything else on a message call means the post is gone.
      const code = Number(((await r.json().catch(() => ({}))) as { code?: number }).code);
      const hookGone = !messageId || code === 10015;
      return hookGone ? { ok: false, error: "Discord says the webhook no longer exists. A Head needs to set up a new one." } : { ok: false, gone: true, error: "That Discord post no longer exists." };
    }
    if (!r.ok) return { ok: false, error: `Discord refused the request (${r.status}).` };
    let id: string | null = null;
    if (method !== "DELETE") { try { id = String(((await r.json()) as { id?: string }).id ?? "") || null; } catch { /* no body */ } }
    return { ok: true, id };
  } catch {
    return { ok: false, error: "Couldn't reach Discord. Try again shortly." };
  }
}

/**
 * discord_message_id is a Discord message id, or one of two markers:
 * "pending" while one request is posting (so two staff can't both post), and "unknown" when Discord accepted the post
 * but its id couldn't be read (so it can't be edited or deleted from here, and must not be posted again).
 */
const PENDING = "pending", UNKNOWN = "unknown";
const postId = (e: Pick<UpcomingRow, "discordMessageId">) => (e.discordMessageId && e.discordMessageId !== PENDING && e.discordMessageId !== UNKNOWN ? e.discordMessageId : null);
/** A post may exist in Discord that the site can't manage: id unreadable, or a posting attempt that never finished. */
const untracked = (e: UpcomingRow) => e.discordMessageId === UNKNOWN || (e.discordMessageId === PENDING && !e.sending);
const BUSY = "A Discord post for this event is being sent right now. Try again in a moment.";
const STALE = "An earlier attempt to post this event to Discord didn't finish. Check the announcements channel first: if the post is there, don't announce again (it would ping the role twice).";

const roleOf = async (db: D1Database) => (await db.prepare("SELECT announce_role_id AS r FROM settings WHERE id = 1").first<{ r: string | null }>())?.r ?? null;

// ---------- validation ----------

interface Fields { title: string; summary: string; details: string; startsAt: string; signupsOpenAt: string | null; signupCloseAt: string | null; announcementUrl: string | null }

/** prevStart: the saved start time when editing (null when creating). A start that is new or changed must be in the future. */
function parseFields(body: Record<string, unknown> | null, prevStart: string | null): { v: Fields } | { error: string } {
  if (!body) return { error: "Invalid JSON" };
  const str = (k: string, max: number) => String(body[k] ?? "").trim().slice(0, max);
  const title = str("title", 100);
  if (!title) return { error: "A title is required." };
  const date = (k: string, label: string): string | null | { error: string } => {
    const raw = body[k];
    if (raw === null || raw === undefined || raw === "") return null;
    const ms = Date.parse(String(raw));
    return Number.isNaN(ms) ? { error: `Invalid date for ${label}.` } : new Date(ms).toISOString();
  };
  const startsAt = date("startsAt", "the start time"), open = date("signupsOpenAt", "signups open"), close = date("signupCloseAt", "signups close");
  for (const d of [startsAt, open, close]) if (d && typeof d === "object") return d;
  if (!startsAt) return { error: "A start date and time is required." };
  const s = startsAt as string, o = open as string | null, c = close as string | null;
  if (s !== prevStart && Date.parse(s) <= Date.now()) return { error: "The start time is in the past." };
  if (o && c && Date.parse(o) >= Date.parse(c)) return { error: "Signups must open before they close." };
  if (o && Date.parse(o) >= Date.parse(s)) return { error: "Signups must open before the start time." };
  // Same start-time rules as a tournament (so Start event never fails later): signups close first, start 12:00 PM-11:30 PM ET.
  const v = validateConfig({ startTime: s, signupClose: c }, []);
  if ("error" in v) return { error: v.error };
  const link = str("announcementUrl", 300);
  if (link && !MESSAGE_LINK_RE.test(link)) return { error: "The announcement link must be a Discord message link (https://discord.com/channels/…)." };
  return { v: { title, summary: str("summary", 200), details: str("details", 1500), startsAt: s, signupsOpenAt: o, signupCloseAt: c, announcementUrl: link || null } };
}

// ---------- staff ----------

export async function handleUpcomingAdmin(req: Request, db: D1Database, path: string, cx: DiscordCtx): Promise<Response | null> {
  if (path !== "/api/admin/upcoming" && !path.startsWith("/api/admin/upcoming/")) return null;
  const wh = webhookState(cx);
  const roleId = await roleOf(db);

  if (path === "/api/admin/upcoming" && req.method === "GET") {
    const { results } = await db.prepare(`SELECT ${COLS} FROM upcoming_events ORDER BY (status = 'scheduled') DESC, CASE WHEN status = 'scheduled' THEN starts_at END, id DESC LIMIT 40`).all<UpcomingRow>();
    const events = results.map((e) => ({ ...e, announced: !!postId(e) || e.discordMessageId === UNKNOWN, discordText: buildAnnouncement(e, roleId, cx.origin).text }));
    return json({ events, connection: { webhook: wh.state, roleId }, tournamentExists: !!(await getTournament(db)) });
  }

  if (path === "/api/admin/upcoming" && req.method === "POST") {
    const p = parseFields(await readBody<Record<string, unknown>>(req), null);
    if ("error" in p) return json({ error: p.error }, 400);
    const v = p.v;
    const r = await db.prepare("INSERT INTO upcoming_events (title, summary, details, starts_at, signups_open_at, signup_close_at, announcement_url, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .bind(v.title, v.summary, v.details, v.startsAt, v.signupsOpenAt, v.signupCloseAt, v.announcementUrl, cx.discordId).run();
    return json({ ok: true, id: r.meta.last_row_id });
  }

  // Head-only (not in the committee member allow-list in admin.ts).
  if (path === "/api/admin/upcoming/settings" && req.method === "PUT") {
    const body = await readBody<{ roleId?: string }>(req);
    const id = String(body?.roleId ?? "").trim();
    if (id && !ROLE_RE.test(id)) return json({ error: "A Discord role ID is 17 to 20 digits (Discord: Server Settings, Roles, right-click the role, Copy Role ID)." }, 400);
    await db.prepare("UPDATE settings SET announce_role_id = ? WHERE id = 1").bind(id || null).run();
    return json({ ok: true });
  }
  if (path === "/api/admin/upcoming/test" && req.method === "POST") {
    if (!wh.url) return json({ error: wh.state === "missing" ? "No webhook is set up yet (the DISCORD_ANNOUNCE_WEBHOOK secret)." : "The webhook secret doesn't look like a Discord webhook URL." }, 400);
    const r = await hook(wh.url, "POST", { content: "✅ RSC Events is connected to this channel. This is a test message; you can ignore it.", allowed_mentions: { parse: [] } });
    return r.ok ? json({ ok: true }) : json({ error: r.error }, 502);
  }

  const m = path.match(/^\/api\/admin\/upcoming\/(\d+)(?:\/(announce|start|reopen))?$/);
  if (!m) return json({ error: "Not found" }, 404);
  const id = Number(m[1]), action = m[2];
  const q = new URL(req.url).searchParams;
  const ev = await db.prepare(`SELECT ${COLS} FROM upcoming_events WHERE id = ?`).bind(id).first<UpcomingRow>();
  if (!ev) return json({ error: "Event not found." }, 404);
  type DiscordNote = { ok: boolean; error?: string };
  const UNTRACKED = "The Discord post's id wasn't recorded, so the site can't change it. Edit or remove it in Discord by hand.";

  if (!action && req.method === "PUT") {
    if (ev.status !== "scheduled") return json({ error: "This event has already been started." }, 400);
    if (ev.sending) return json({ error: BUSY }, 409);
    const p = parseFields(await readBody<Record<string, unknown>>(req), ev.startsAt);
    if ("error" in p) return json({ error: p.error }, 400);
    const v = p.v;
    await db.prepare("UPDATE upcoming_events SET title = ?, summary = ?, details = ?, starts_at = ?, signups_open_at = ?, signup_close_at = ?, announcement_url = ?, updated_at = datetime('now') WHERE id = ?")
      .bind(v.title, v.summary, v.details, v.startsAt, v.signupsOpenAt, v.signupCloseAt, v.announcementUrl, id).run();
    // Keep an existing Discord post in step with the edit (best effort: the save above already succeeded).
    let discord: DiscordNote | undefined;
    const mid = postId(ev);
    if (untracked(ev)) discord = { ok: false, error: UNTRACKED };
    else if (mid && !wh.url) discord = { ok: false, error: "Discord isn't connected, so the Discord post wasn't changed." };
    else if (mid && wh.url) {
      const r = await hook(wh.url, "PATCH", buildAnnouncement(v, roleId, cx.origin).payload, mid);
      if (!r.ok && r.gone) await db.prepare("UPDATE upcoming_events SET discord_message_id = NULL WHERE id = ? AND discord_message_id = ?").bind(id, mid).run();
      discord = r.ok ? { ok: true } : { ok: false, error: r.error };
    }
    return json({ ok: true, ...(discord ? { discord } : {}) });
  }

  if (!action && req.method === "DELETE") {
    if (ev.sending) return json({ error: BUSY }, 409);
    // Remove the Discord post FIRST: once the event row is gone, so is the only record of the post's id.
    // A started event keeps its post (it announced an event that really happened).
    let discord: DiscordNote | undefined;
    const mid = postId(ev);
    if (ev.status === "scheduled") {
      if (untracked(ev)) discord = { ok: false, error: UNTRACKED };
      else if (mid && !wh.url) discord = { ok: false, error: "Discord isn't connected, so the Discord post is still up. Remove it by hand." };
      else if (mid && wh.url) {
        const r = await hook(wh.url, "DELETE", undefined, mid);
        if (!r.ok && !r.gone) {
          // ?force=1: the host chose to delete the event anyway and remove the post by hand.
          if (q.get("force") !== "1") return json({ error: `Couldn't remove the Discord post (${r.error}) Nothing was deleted.`, discordFailed: true }, 502);
          discord = { ok: false, error: r.error };
        } else discord = { ok: true };
      }
    }
    await db.prepare("DELETE FROM upcoming_events WHERE id = ?").bind(id).run();
    return json({ ok: true, ...(discord ? { discord } : {}) });
  }

  if (action === "announce" && req.method === "POST") {
    if (ev.status !== "scheduled") return json({ error: "This event has already been started." }, 400);
    if (!wh.url) return json({ error: "Discord isn't connected yet. Use Copy for Discord, or ask a Head to set up the webhook." }, 400);
    if (ev.discordMessageId === UNKNOWN) return json({ error: "This event was already posted to Discord, but the post's id wasn't recorded, so it can't be updated from here. Edit it in Discord by hand." }, 409);
    if (ev.sending) return json({ error: "Someone else is announcing this event right now. Refresh and check." }, 409);
    // An unfinished earlier attempt may or may not have posted: only post again when the host has checked (?retry=1).
    if (ev.discordMessageId === PENDING && q.get("retry") !== "1") return json({ error: STALE, stale: true }, 409);
    const a = buildAnnouncement(ev, roleId, cx.origin).payload;
    const mid = postId(ev);
    if (mid) {
      const r = await hook(wh.url, "PATCH", a, mid);
      if (r.ok) return json({ ok: true, updated: true });
      if (!r.gone) return json({ error: r.error }, 502);
      // The old post was deleted in Discord: fall through and post a fresh one.
    }
    // Claim the row first so two people announcing at once can't both post.
    const claim = await db.prepare(`UPDATE upcoming_events SET discord_message_id = '${PENDING}', updated_at = datetime('now') WHERE id = ? AND status = 'scheduled' AND (discord_message_id IS ? OR (discord_message_id = '${PENDING}' AND updated_at < datetime('now', '-1 minute')))`).bind(id, mid).run();
    if (!claim.meta.changes) return json({ error: "Someone else is announcing this event right now. Refresh and check." }, 409);
    const r = await hook(wh.url, "POST", a);
    if (!r.ok) {
      await db.prepare(`UPDATE upcoming_events SET discord_message_id = NULL WHERE id = ? AND discord_message_id = '${PENDING}'`).bind(id).run();
      return json({ error: r.error }, 502);
    }
    // Only save over our own claim. If it's gone (the event was deleted or changed meanwhile), take the post back down.
    const saved = await db.prepare(`UPDATE upcoming_events SET discord_message_id = ?, updated_at = datetime('now') WHERE id = ? AND discord_message_id = '${PENDING}'`).bind(r.id ?? UNKNOWN, id).run();
    if (!saved.meta.changes) {
      if (r.id) await hook(wh.url, "DELETE", undefined, r.id);
      return json({ error: "The event changed while it was being posted, so the post was taken down. Refresh and try again." }, 409);
    }
    return json({ ok: true, posted: true, ...(r.id ? {} : { warning: "Posted, but Discord didn't send back the post's id, so the site can't edit or delete it later." }) });
  }

  if (action === "start" && req.method === "POST") {
    if (ev.status !== "scheduled") return json({ error: "This event has already been started." }, 400);
    if (await getTournament(db)) return json({ error: "A tournament already exists. Only one at a time: finish or clear it first." }, 409);
    // Times that have already passed aren't carried over (signups would close the moment they opened): Setup asks for new ones.
    const now = Date.now();
    const startPast = Date.parse(ev.startsAt) <= now, closePast = !!ev.signupCloseAt && Date.parse(ev.signupCloseAt) <= now;
    const v = validateConfig({ ...DEFAULT_CONFIG, description: [ev.summary, ev.details].filter(Boolean).join("\n\n"), startTime: startPast ? null : ev.startsAt, signupClose: closePast || startPast ? null : ev.signupCloseAt }, []);
    if ("error" in v) return json({ error: v.error }, 400);
    // OR IGNORE: if another request created the tournament first, say so instead of failing.
    const made = await db.prepare("INSERT OR IGNORE INTO tournament (id, name, status, config) VALUES (1, ?, 'draft', ?)").bind(ev.title, JSON.stringify(v.cfg)).run();
    if (!made.meta.changes) return json({ error: "A tournament already exists. Only one at a time: finish or clear it first." }, 409);
    await db.prepare("UPDATE upcoming_events SET status = 'started', updated_at = datetime('now') WHERE id = ?").bind(id).run();
    const cleared = startPast ? "The start time had passed" : closePast ? "The signups close time had passed" : null;
    return json({ ok: true, ...(cleared ? { note: `${cleared}, so it wasn't copied. Set new times in Setup before opening signups.` } : {}) });
  }

  // A started event whose draft was deleted (or never run) can go back to the upcoming list and be managed again.
  if (action === "reopen" && req.method === "POST") {
    if (ev.status !== "started") return json({ error: "This event hasn't been started." }, 400);
    if (await getTournament(db)) return json({ error: "A tournament exists. Clear it first, then return this event to the upcoming list." }, 409);
    await db.prepare("UPDATE upcoming_events SET status = 'scheduled', updated_at = datetime('now') WHERE id = ? AND status = 'started'").bind(id).run();
    return json({ ok: true });
  }

  return json({ error: "Not found" }, 404);
}
