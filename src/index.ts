import { clearSessionCookie, clearStateCookie, readSession, readStateCookie, sessionCookie, stateCookie } from "./session";
import { getRole, handleAdmin } from "./admin";
import { handleStats, homeSummary } from "./history";
import { newTiming, serverTiming, timedDb } from "./timing";
import { handleSeriesPlayer } from "./series";
import { handleTournamentPublic } from "./tournament";
import { listUpcomingPublic } from "./upcoming";
import { findByDiscordId, findByRscId, setWaitUntil, SheetNotConfigured, sheetSeason } from "./sheets";
import { checkMembership, DISCORD_API, GATE_MESSAGE, gateFor, guildSettings, JOIN_URL, MAINTENANCE_DEFAULT, syncStaff, type Gate } from "./guild";

export interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  DISCORD_CLIENT_ID: string;
  DISCORD_CLIENT_SECRET: string;
  SESSION_SECRET: string;
  /** Tests only: point the server-side Discord calls at a mock. Never set in production. */
  DISCORD_API_BASE?: string;
  /** Secret: a Discord webhook URL for the announcements channel. Optional: without it staff use the Copy for Discord button. */
  DISCORD_ANNOUNCE_WEBHOOK?: string;
  /** Deploy-time switch: "1" puts the site in maintenance mode without touching the database (e.g. during a migration). */
  MAINTENANCE?: string;
  /** Cloudflare rate-limit bindings (see wrangler.toml). Optional: without them nothing is limited. */
  API_LIMIT?: RateLimit;
  AUTH_LIMIT?: RateLimit;
}

const json = (data: unknown, status = 200, headers: HeadersInit = {}) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", ...headers } });

const redirect = (to: string, cookies: string[] = []) => {
  const h = new Headers({ Location: to });
  for (const c of cookies) h.append("Set-Cookie", c);
  return new Response(null, { status: 302, headers: h });
};

const PRESENCE_DAYS = 30;

function randomState(): string {
  const b = crypto.getRandomValues(new Uint8Array(16));
  return Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
}

async function handleAuth(req: Request, env: Env, url: URL): Promise<Response> {
  const secure = url.protocol === "https:";
  const redirectUri = `${url.origin}/auth/callback`;
  // The override is for tests only, and only ever honored on localhost: a stray production setting must never send the client secret elsewhere.
  const api = env.DISCORD_API_BASE && /^(localhost|127\.0\.0\.1)$/.test(url.hostname) ? env.DISCORD_API_BASE : DISCORD_API;

  if (url.pathname === "/auth/login" && req.method === "GET") {
    const gs = await guildSettings(env.DB);
    const consent = url.searchParams.get("consent") === "1";
    const state = randomState() + (consent ? ".c" : ""); // ".c": this attempt already showed the approval screen (no retry loop)
    const q = new URLSearchParams({
      client_id: env.DISCORD_CLIENT_ID,
      redirect_uri: redirectUri,
      response_type: "code",
      // Server membership needs one extra permission, asked for whenever the RSC server ID is stored.
      scope: gs.active ? "identify guilds.members.read" : "identify",
      state,
      // Skip Discord's screen when the user already approved these permissions; ask again after a consent error.
      prompt: consent ? "consent" : "none",
    });
    return redirect(`https://discord.com/oauth2/authorize?${q}`, [stateCookie(state, secure)]);
  }

  if (url.pathname === "/auth/callback" && req.method === "GET") {
    const oauthError = url.searchParams.get("error");
    if (oauthError) {
      // New permissions need the approval screen once: retry with it shown. Anything else (e.g. Cancel) is a failed sign-in.
      if ((oauthError === "consent_required" || oauthError === "interaction_required") && !url.searchParams.get("state")?.endsWith(".c"))
        return redirect("/auth/login?consent=1", [clearStateCookie(secure)]);
      return redirect(oauthError === "access_denied" ? "/?error=auth_denied" : "/?error=auth_failed", [clearStateCookie(secure)]);
    }
    const code = url.searchParams.get("code");
    const state = url.searchParams.get("state");
    const expected = readStateCookie(req);
    if (!code || !state || !expected || state !== expected) {
      return redirect("/?error=auth_state", [clearStateCookie(secure)]);
    }
    let access_token: string, scope = "";
    let me: { id: string; username: string; global_name?: string | null };
    try {
      const tokenRes = await fetch(`${api}/api/oauth2/token`, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: env.DISCORD_CLIENT_ID,
          client_secret: env.DISCORD_CLIENT_SECRET,
          grant_type: "authorization_code",
          code,
          redirect_uri: redirectUri,
        }),
        signal: AbortSignal.timeout(8000),
      });
      if (!tokenRes.ok) return redirect("/?error=auth_failed", [clearStateCookie(secure)]);
      ({ access_token, scope = "" } = (await tokenRes.json()) as { access_token: string; scope?: string });
      const meRes = await fetch(`${api}/api/users/@me`, { headers: { Authorization: `Bearer ${access_token}` }, signal: AbortSignal.timeout(8000) });
      if (!meRes.ok) return redirect("/?error=auth_failed", [clearStateCookie(secure)]);
      me = (await meRes.json()) as { id: string; username: string; global_name?: string | null };
    } catch {
      return redirect("/?error=auth_failed", [clearStateCookie(secure)]);
    }
    const username = me.global_name || me.username;
    const gs = await guildSettings(env.DB);
    const hasScope = scope.split(" ").includes("guilds.members.read");

    let member: boolean | undefined;
    if (gs.active) {
      // Membership is always required: no membership answer, no session. Discord being slow or down never counts as "not a member".
      if (!hasScope) return redirect(state.endsWith(".c") ? "/?error=auth_failed" : "/auth/login?consent=1", [clearStateCookie(secure)]);
      const r = await checkMembership(access_token, gs.active, api);
      if (r === "error") return redirect("/?error=discord_check", [clearStateCookie(secure)]);
      member = r === "member";
      await syncStaff(env.DB, me.id, username, member);
    }
    // Forget when people were last here after 30 days without a visit. Never blocks a sign-in.
    try { await env.DB.prepare("DELETE FROM presence WHERE seen_at < ?").bind(Math.floor(Date.now() / 1000) - PRESENCE_DAYS * 86400).run(); } catch { /* tidied at the next sign-in */ }
    const cookie = await sessionCookie({ discordId: me.id, username, ...(gs.active ? { g: gs.active, m: member } : {}) }, env.SESSION_SECRET, secure);
    return redirect("/", [cookie, clearStateCookie(secure)]);
  }

  if (url.pathname === "/auth/logout" && req.method === "POST") {
    return json({ ok: true }, 200, { "Set-Cookie": clearSessionCookie(secure) });
  }
  return json({ error: "Not found" }, 404);
}

/** Staff whose access is paused (they signed in while not in the server). */
async function isPaused(db: D1Database, discordId: string): Promise<boolean> {
  return !!(await db.prepare("SELECT 1 FROM admins WHERE discord_id = ? AND paused_at IS NOT NULL").bind(discordId).first());
}

async function handleApi(req: Request, env: Env, url: URL, ctx?: ExecutionContext): Promise<Response> {
  // CSRF: state-changing requests must come from our own origin.
  if (req.method !== "GET" && req.method !== "HEAD") {
    const origin = req.headers.get("Origin");
    if (origin !== url.origin) return json({ error: "Bad origin" }, 403);
  }

  const session = await readSession(req, env.SESSION_SECRET);

  // Server membership gate: with the check on, only members of the RSC Discord get past this point.
  // /api/me always answers, so the page can show the sign-in or join screen.
  // Start the signed-in user's role lookup now, alongside the settings read (later getRole calls share it).
  if (session) getRole(env.DB, session.discordId).catch(() => null);
  const gs = await guildSettings(env.DB);
  const season = url.pathname === "/api/me" && req.method === "GET" ? await sheetSeason(env.DB) : null; // current season, from the Contracts sheet title

  // Maintenance mode: only staff get through (they need to be able to turn it off). Everyone else, signed in or not, gets a "back soon" answer.
  // /auth/* stays open so staff can sign in.
  const maintenance = env.MAINTENANCE === "1" || gs.maintenance;
  if (maintenance && (!session || (await getRole(env.DB, session.discordId)) === null)) {
    const message = gs.maintenanceMessage || MAINTENANCE_DEFAULT;
    if (url.pathname === "/api/me" && req.method === "GET") return json({ loggedIn: !!session, username: session?.username ?? null, gate: "maintenance", message, isAdmin: false, role: null, season });
    return json({ error: message, gate: "maintenance" }, 503, { "Retry-After": "300" });
  }

  const gate: Gate = gateFor(gs.active, session);
  if (url.pathname === "/api/me" && req.method === "GET" && gate !== "ok") {
    return json({ loggedIn: !!session && gate !== "recheck", username: session?.username ?? null, gate, joinUrl: JOIN_URL, isAdmin: false, role: null, season });
  }
  if (gate !== "ok") return json({ error: GATE_MESSAGE[gate], gate, joinUrl: JOIN_URL }, gate === "guest" ? 403 : 401);

  if (url.pathname === "/api/tournament" || url.pathname.startsWith("/api/tournament/") || url.pathname === "/api/players/search")
    return handleTournamentPublic(req, env.DB, session?.discordId ?? null, session ? (await getRole(env.DB, session.discordId)) !== null : false, url.pathname);

  if (url.pathname.startsWith("/api/series/")) {
    if (!session) return json({ error: "Not signed in" }, 401);
    if ((await env.DB.prepare("SELECT 1 FROM tournament WHERE json_extract(config, '$.test') = 1").first()) && (await getRole(env.DB, session.discordId)) === null) return json({ error: "Not found" }, 404);
    const link = await env.DB.prepare("SELECT rsc_id FROM links WHERE discord_id = ?").bind(session.discordId).first<{ rsc_id: string }>();
    if (!link) return json({ error: "Link your RSC account first." }, 403);
    return (await handleSeriesPlayer(req, env.DB, link.rsc_id, url.pathname)) ?? json({ error: "Not found" }, 404);
  }

  if (url.pathname.startsWith("/api/stats/")) return handleStats(req, env.DB, url);

  if (url.pathname === "/api/upcoming" && req.method === "GET") return json(await listUpcomingPublic(env.DB));

  if (url.pathname === "/api/home" && req.method === "GET") {
    const link = session ? await env.DB.prepare("SELECT rsc_id FROM links WHERE discord_id = ?").bind(session.discordId).first<{ rsc_id: string }>() : null;
    return json(await homeSummary(env.DB, link?.rsc_id ?? null));
  }

  if (url.pathname.startsWith("/api/admin/")) return handleAdmin(req, env.DB, session, url.pathname, { webhook: env.DISCORD_ANNOUNCE_WEBHOOK, local: /^(localhost|127\.0\.0\.1)$/.test(url.hostname), origin: url.origin });

  if (url.pathname === "/api/me" && req.method === "GET") {
    if (!session) return json({ loggedIn: false, season });
    const role = await getRole(env.DB, session.discordId);
    // Currently online: everyone sees the count; only Admins and Events Committee Heads see names. Never breaks sign-in if it fails.
    let online: { count: number; names?: string[] } | undefined;
    try {
      const now = Math.floor(Date.now() / 1000);
      await env.DB.prepare("INSERT INTO presence (discord_id, name, seen_at) VALUES (?, ?, ?) ON CONFLICT(discord_id) DO UPDATE SET name = excluded.name, seen_at = excluded.seen_at WHERE presence.seen_at < excluded.seen_at - 60")
        .bind(session.discordId, session.username, now).run();
      if (role === "admin" || role === "head") {
        const { results } = await env.DB.prepare("SELECT name FROM presence WHERE seen_at > ? ORDER BY name LIMIT 200").bind(now - 300).all<{ name: string }>();
        online = { count: results.length, names: results.map((r) => r.name) };
      } else {
        online = { count: (await env.DB.prepare("SELECT COUNT(*) AS n FROM presence WHERE seen_at > ?").bind(now - 300).first<{ n: number }>())?.n ?? 1 };
      }
    } catch { /* presence is optional */ }
    const base = { season, online, ...(maintenance ? { maintenance: true } : {}), loggedIn: true, username: session.username, discordId: session.discordId, isAdmin: role !== null, role, gate: "ok", ...(role === null && (await isPaused(env.DB, session.discordId)) ? { staffPaused: true } : {}) };
    try {
      const link = await env.DB.prepare("SELECT rsc_id FROM links WHERE discord_id = ?").bind(session.discordId).first<{ rsc_id: string }>();
      if (link) {
        // Always show the latest name from the sheet; fall back gracefully if it can't be fetched.
        let name: string | null = null;
        try { name = (await findByRscId(env.DB, link.rsc_id))?.name ?? null; } catch { /* sheet unavailable */ }
        return json({ ...base, state: "linked", rscId: link.rsc_id, playerName: name });
      }
      const match = await findByDiscordId(env.DB, session.discordId);
      if (!match) return json({ ...base, state: "no_match" });
      const taken = await env.DB.prepare("SELECT 1 FROM links WHERE rsc_id = ?").bind(match.rscId).first();
      if (taken) return json({ ...base, state: "conflict", rscId: match.rscId });
      return json({ ...base, state: "needs_confirm", rscId: match.rscId, playerName: match.name });
    } catch (e) {
      if (e instanceof SheetNotConfigured) return json({ ...base, state: "unconfigured" });
      return json({ ...base, state: "sheet_error" });
    }
  }

  if (url.pathname === "/api/link/confirm" && req.method === "POST") {
    if (!session) return json({ error: "Not signed in" }, 401);
    // Never trust the client: re-derive the only RSC ID this Discord account may link to.
    let match;
    try { match = await findByDiscordId(env.DB, session.discordId); }
    catch { return json({ error: "Player records unavailable. Try again shortly." }, 503); }
    if (!match) return json({ error: "Your Discord account isn't in RSC records." }, 403);
    try {
      await env.DB.prepare("INSERT INTO links (discord_id, rsc_id) VALUES (?, ?)").bind(session.discordId, match.rscId).run();
    } catch {
      return json({ error: "This account or RSC ID is already linked. Contact an admin." }, 409);
    }
    return json({ ok: true, rscId: match.rscId, playerName: match.name });
  }

  return json({ error: "Not found" }, 404);
}

/**
 * Per-IP rate limit so one person or script can't use up the daily request allowance. Fails open if the limiter itself errors.
 * Skipped on localhost (tests make hundreds of calls) unless the request sends X-Test-Rate-Limit: 1.
 */
async function rateLimited(req: Request, env: Env, url: URL): Promise<Response | null> {
  if (/^(localhost|127\.0\.0\.1)$/.test(url.hostname) && req.headers.get("X-Test-Rate-Limit") !== "1") return null;
  const limiter = url.pathname.startsWith("/auth/") ? env.AUTH_LIMIT : env.API_LIMIT;
  if (!limiter) return null;
  try {
    const { success } = await limiter.limit({ key: req.headers.get("CF-Connecting-IP") ?? "unknown" });
    if (!success) return json({ error: "Too many requests. Wait a minute and try again." }, 429, { "Retry-After": "60" });
  } catch { /* limiter unavailable: let the request through */ }
  return null;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) {
      const blocked = await rateLimited(req, env, url);
      if (blocked) return blocked;
    }
    if (url.pathname.startsWith("/auth/")) return handleAuth(req, env, url);
    if (url.pathname.startsWith("/api/")) {
      // Count and time this request's database work; the browser shows it under Network, Timing (Server-Timing).
      const t = newTiming();
      const db = timedDb(env.DB, t);
      setWaitUntil(db, (p) => ctx.waitUntil(p)); // lets a background sheet refresh finish after the response
      const res = await handleApi(req, { ...env, DB: db }, url, ctx);
      const out = new Response(res.body, res);
      out.headers.set("Server-Timing", serverTiming(t));
      return out;
    }
    return env.ASSETS.fetch(req);
  },
} satisfies ExportedHandler<Env>;
