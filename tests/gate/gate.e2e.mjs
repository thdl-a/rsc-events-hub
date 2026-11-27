import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8790";
const G = "111111111111111111";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id, extra = {}) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800, ...extra })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const call = async (cookie, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: cookie ?? "", Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { ...(await r.json().catch(() => ({}))), status: r.status }; };
// Full sign-in through the real /auth routes; the mock Discord turns `code` into the user.
async function login(id, mem, { scope, name, error, keepConsent } = {}) {
  const lr = await fetch(B + "/auth/login" + (keepConsent ? "?consent=1" : ""), { redirect: "manual" });
  const loc = new URL(lr.headers.get("location"));
  const stateCookie = lr.headers.get("set-cookie").split(";")[0];
  const state = loc.searchParams.get("state");
  const sc = scope ?? loc.searchParams.get("scope");
  const q = error ? `error=${error}&state=${state}` : `code=${encodeURIComponent(`${id}|${mem}|${sc}|${name ?? ""}`)}&state=${state}`;
  const cr = await fetch(B + "/auth/callback?" + q, { redirect: "manual", headers: { Cookie: stateCookie } });
  const cookies = cr.headers.getSetCookie?.() ?? [];
  const sess = cookies.find((c) => c.startsWith("session=") && !c.startsWith("session=;"))?.split(";")[0] ?? null;
  return { askedScope: loc.searchParams.get("scope"), prompt: loc.searchParams.get("prompt"), to: cr.headers.get("location"), session: sess };
}
const HEAD = "998000000000000001", H2 = "998000000000000002", MEM = "998000000000000003", PROT = "998000000000000004", P1 = "993000000000000901";
sql(`DELETE FROM audit_log; UPDATE settings SET discord_guild_id = NULL, discord_guild_pending = NULL, discord_guild_pending_by = NULL, discord_guild_home = NULL;
  DELETE FROM admins WHERE discord_id != '${HEAD}'; UPDATE admins SET protected = 0, paused_at = NULL, last_seen = NULL, role = 'head';
  INSERT INTO admins (discord_id, label, role) VALUES ('${H2}','h2','head'), ('${MEM}','mem','member');
  INSERT INTO admins (discord_id, label, role, protected) VALUES ('${PROT}','prot','head',1)`);

// ---------- check off: unchanged ----------
let L = await login(P1, "not");
ok(L.askedScope === "identify" && L.prompt === "none", "check off: only the identify permission is asked", L);
ok(!!L.session && L.to === "/", "check off: a non-member still signs in", L);
let me = await call(L.session, "GET", "/api/me");
ok(me.loggedIn && me.gate === "ok", "check off: gate ok", me);
ok((await call(null, "GET", "/api/stats/meta")).status === 200, "check off: public stats still public");

// ---------- turning it on: pending until the head who pressed it confirms ----------
const headOld = mint(HEAD);
let r = await call(headOld, "PUT", "/api/admin/settings", { guildOn: true });
ok(r.status === 400 && /isn't set up yet/.test(r.error ?? ""), "no stored server ID: can't turn on", r);
ok((await call(headOld, "GET", "/api/admin/settings")).guild?.configured === false, "settings report the ID isn't set up");
sql(`UPDATE settings SET discord_guild_home = '${G}'`);
r = await call(mint(MEM), "PUT", "/api/admin/settings", { guildOn: true });
ok(r.status === 403, "committee members can't change the server check", r);
r = await call(headOld, "PUT", "/api/admin/settings", { guildOn: true, guildId: "222222222222222222" });
ok(r.status === 200 && r.guild.pending === G && r.guild.active === null && r.guild.configured === true, "turned on: the stored ID is pending, not active (a sent ID is ignored)", r.guild);
ok((await call(L.session, "GET", "/api/me")).gate === "ok", "pending: nobody is locked out");
L = await login(P1, "member");
ok(L.askedScope === "identify guilds.members.read", "pending: sign-in now asks for the server permission", L);
ok(sql("SELECT discord_guild_id a FROM settings")[0].a === null, "pending: another user's sign-in doesn't turn it on");
L = await login(HEAD, "not");
ok(L.to === "/?notice=guild_not_member" && sql("SELECT discord_guild_id a FROM settings")[0].a === null, "pending: saver not in that server → stays off", L);
L = await login(HEAD, "error");
ok(L.to === "/?notice=guild_check_failed" && sql("SELECT discord_guild_id a FROM settings")[0].a === null, "pending: Discord error → stays off", L);
sql(`UPDATE admins SET role = 'member' WHERE discord_id = '${HEAD}'`);
L = await login(HEAD, "member");
ok(L.to === "/" && sql("SELECT discord_guild_id a FROM settings")[0].a === null, "saver no longer a head → can't turn it on", L);
sql(`UPDATE admins SET role = 'head' WHERE discord_id = '${HEAD}'`);
L = await login(HEAD, "member");
ok(L.to === "/?notice=guild_on" && sql("SELECT discord_guild_id a FROM settings")[0].a === G, "saver confirmed as a member → check turns on", L);
const head = L.session;
ok((await call(head, "GET", "/api/admin/settings")).status === 200, "the head who turned it on keeps working");

// ---------- check on ----------
me = await call(null, "GET", "/api/me");
ok(me.gate === "signin" && me.joinUrl === "https://discord.gg/rsc", "signed out: sign-in screen with the join link", me);
for (const p of ["/api/tournament", "/api/stats/meta", "/api/stats/leaderboard", "/api/admin/settings", "/api/players/search?q=ab"]) {
  r = await call(null, "GET", p); ok(r.status === 401 && r.gate === "signin", `signed out: ${p} blocked`, r);
}
me = await call(headOld, "GET", "/api/me");
ok(me.gate === "recheck" && me.loggedIn === false, "a session from before the check must sign in again", me);
ok((await call(headOld, "GET", "/api/admin/settings")).status === 401, "old head session can't reach admin");
ok((await call(mint(P1, { g: G, m: false }), "GET", "/api/tournament")).gate === "guest", "minted guest session is a guest");
const forged = mint(P1, { g: G, m: false }).replace(/\.[^.]+$/, ".AAAA");
ok((await call(forged, "GET", "/api/me")).gate === "signin", "a tampered session is ignored");

L = await login(P1, "not");
ok(!!L.session && L.to === "/", "non-member gets a guest session", L);
me = await call(L.session, "GET", "/api/me");
ok(me.gate === "guest" && me.loggedIn && me.username, "guest: join screen", me);
for (const [m, p] of [["GET", "/api/tournament"], ["GET", "/api/stats/meta"], ["POST", "/api/tournament/signup"], ["POST", "/api/link/confirm"], ["GET", "/api/admin/settings"], ["POST", "/api/series/1/report"]]) {
  r = await call(L.session, m, p); ok(r.status === 403 && r.gate === "guest", `guest: ${m} ${p} blocked`, r);
}
L = await login(P1, "member");
me = await call(L.session, "GET", "/api/me");
ok(me.gate === "ok" && me.loggedIn, "member: normal access", me);
ok((await call(L.session, "GET", "/api/tournament")).status === 200 && (await call(L.session, "GET", "/api/stats/meta")).status === 200, "member: tournament and stats load");

// Discord trouble never denies anyone
for (const mem of ["error", "bad404", "slow"]) {
  L = await login(P1, mem);
  ok(!L.session && L.to === "/?error=discord_check", `Discord ${mem}: no session, try-again message`, L);
}
L = await login(P1, "member", { scope: "identify" });
ok(!L.session && L.to === "/auth/login?consent=1", "token without the server permission: ask again with the approval screen", L);
L = await login(P1, "member", { scope: "identify", keepConsent: true });
ok(!L.session && L.to === "/?error=auth_failed", "...and no loop if it still lacks it", L);
L = await login(P1, "member", { error: "consent_required" });
ok(L.to === "/auth/login?consent=1", "consent_required → retry with the approval screen", L);
L = await login(P1, "member", { error: "consent_required", keepConsent: true });
ok(L.to === "/?error=auth_failed", "...only once", L);
L = await login(P1, "member", { keepConsent: true });
ok(L.prompt === "consent" && !!L.session, "consent retry signs in normally", L);
L = await login(P1, "member", { error: "access_denied" });
ok(L.to === "/?error=auth_denied", "Cancel on Discord → cancelled message", L);

// ---------- staff not in the server ----------
L = await login(MEM, "not");
ok(!!sql(`SELECT paused_at p FROM admins WHERE discord_id='${MEM}'`)[0].p, "committee member not in the server → paused");
ok((await call(L.session, "GET", "/api/me")).gate === "guest", "...and blocked like any non-member");
ok(sql(`SELECT COUNT(*) n FROM audit_log WHERE discord_id='${MEM}' AND action='Staff access paused'`)[0].n === 1, "pause is in the audit log");
L = await login(MEM, "member");
me = await call(L.session, "GET", "/api/me");
ok(me.gate === "ok" && me.isAdmin === false && me.staffPaused === true, "rejoined: member-level access + paused message", me);
ok((await call(L.session, "GET", "/api/admin/settings")).status === 403, "rejoined: no staff access until restored");
L = await login(MEM, "not");
ok(sql(`SELECT COUNT(*) n FROM audit_log WHERE discord_id='${MEM}' AND action='Staff access paused'`)[0].n === 1, "already paused: not paused twice");
const memSess = (await login(MEM, "member")).session;
let ad = await call(head, "GET", "/api/admin/admins");
const row = ad.admins.find((a) => a.discordId === MEM);
ok(ad.guildCheck === true && !!row.pausedAt, "Team list shows the pause", row);
ok((await call(memSess, "POST", `/api/admin/admins/${MEM}/restore`)).status === 403, "a paused member can't restore themselves");
r = await call(head, "POST", `/api/admin/admins/${MEM}/restore`);
ok(r.status === 200, "head restores", r);
me = await call(memSess, "GET", "/api/me");
ok(me.isAdmin === true && me.role === "member" && !me.staffPaused, "restored: staff again", me);
ok(sql(`SELECT COUNT(*) n FROM audit_log WHERE action='Restored paused staff access' AND detail='${MEM}'`)[0].n === 1, "restore is in the audit log");
ok((await call(head, "POST", `/api/admin/admins/${MEM}/restore`)).status === 400, "restoring someone not paused is refused");
ok(!!sql(`SELECT last_seen s FROM admins WHERE discord_id='${MEM}'`)[0].s, "In server: last confirmed time recorded");
L = await login(PROT, "not");
ok(sql(`SELECT paused_at p FROM admins WHERE discord_id='${PROT}'`)[0].p === null && (await call(L.session, "GET", "/api/me")).gate === "guest", "protected staff: never paused, but still blocked while out of the server");
// last active head is never paused
sql(`UPDATE admins SET paused_at = datetime('now') WHERE discord_id IN ('${HEAD}','${PROT}')`);
L = await login(H2, "not");
ok(sql(`SELECT paused_at p FROM admins WHERE discord_id='${H2}'`)[0].p === null, "the last active head is never paused");
sql(`UPDATE admins SET paused_at = NULL WHERE discord_id IN ('${HEAD}','${PROT}')`);
L = await login(H2, "not");
ok(!!sql(`SELECT paused_at p FROM admins WHERE discord_id='${H2}'`)[0].p, "a head with other active heads is paused");
r = await call(head, "DELETE", `/api/admin/admins/${H2}`);
ok(r.status === 200, "head removes a paused head", r);
r = await call(head, "POST", "/api/admin/admins", { discordId: MEM, role: "head" });
ok(r.status === 200, "role change still works");

// ---------- turning it off ----------
const guest = (await login(P1, "not")).session;
r = await call(head, "PUT", "/api/admin/settings", { guildOn: false });
ok(r.status === 200 && r.guild.active === null && r.guild.pending === null, "head turns the check off", r.guild);
ok((await call(guest, "GET", "/api/me")).gate === "ok" && (await call(null, "GET", "/api/stats/meta")).status === 200, "off again: everyone back in, stats public");
L = await login(P1, "not");
ok(L.askedScope === "identify" && !!L.session, "off: only identify asked again", L);
const au = await call(head, "GET", "/api/admin/audit");
ok(au.entries?.some((e) => e.action === "Turned off the Discord server check") && au.entries.some((e) => e.action === "Turned on the Discord server check"), "on/off are in the audit log");

sql(`DELETE FROM admins WHERE discord_id != '${HEAD}'; UPDATE admins SET paused_at = NULL, last_seen = NULL; UPDATE settings SET discord_guild_id = NULL, discord_guild_pending = NULL, discord_guild_pending_by = NULL, discord_guild_home = NULL`);
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);

