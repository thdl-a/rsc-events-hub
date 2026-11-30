// Upcoming events: staff CRUD and permissions, validation, the public list, Discord webhook posts (against a mock), start-event handoff.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
import http from "node:http";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString())[0].results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };

// Mock Discord webhook on :8797 (the test server is started with DISCORD_ANNOUNCE_WEBHOOK pointing here).
const seen = []; let mode = "ok", nextId = 555;
const mock = http.createServer((req, res) => {
  let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
    seen.push({ method: req.method, url: req.url, body: b ? JSON.parse(b) : null });
    if (mode === "fail") { res.writeHead(500); return res.end("{}"); }
    if (mode === "gone" && req.method === "PATCH") { res.writeHead(404); return res.end("{}"); }
    if (mode === "noid" && req.method === "POST") { res.writeHead(200, { "Content-Type": "application/json" }); return res.end("{}"); } // accepted, but no id came back
    if (mode === "nohook" && req.method === "PATCH") { res.writeHead(404, { "Content-Type": "application/json" }); return res.end(JSON.stringify({ code: 10015 })); } // Unknown Webhook
    res.writeHead(req.method === "DELETE" ? 204 : 200, { "Content-Type": "application/json" });
    res.end(req.method === "DELETE" ? "" : JSON.stringify({ id: String(req.method === "POST" ? nextId++ : nextId - 1) }));
  });
});
await new Promise((r) => mock.listen(8797, r));
const last = () => seen[seen.length - 1];

const etH = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
const at = (days, hour) => { let m = Math.floor((Date.now() + days * 864e5) / 1800e3) * 1800e3; while (etH(m) !== 0 || new Date(m).getUTCMinutes() !== 0) m -= 1800e3; return new Date(m + hour * 3600e3).toISOString(); }; // `hour` ET on the ET day `days` from now

const HEAD = mint("998000000000000001"), MEMBER = mint("998000000000000007"), PLAYER = mint("996000000000000002");
sql("INSERT OR IGNORE INTO admins (discord_id, label, role) VALUES ('998000000000000007', 'test member', 'member')");
const clean = () => sql("DELETE FROM upcoming_events; DELETE FROM tournament; UPDATE settings SET announce_role_id = NULL, announce_roles = '[]', announce_everyone_ok = 0");
clean();
const ROLE = "123456789012345678";
const PING = { pings: [ROLE] }; // what the page sends: the roles ticked on the card
const ev = (o = {}) => ({ title: "Friday Cup", summary: "A 3v3 single elimination.", details: "Bring your best team.", startsAt: at(3, 20), signupsOpenAt: at(1, 18), signupCloseAt: at(3, 19), ...o });

// ===== permissions =====
ok((await call("", "GET", "/api/upcoming")).status === 401 || (await call("", "GET", "/api/admin/upcoming")).status === 401, "signed out: admin list refused");
ok((await call(PLAYER, "GET", "/api/admin/upcoming")).status === 403, "player: admin list refused");
ok((await call(PLAYER, "POST", "/api/admin/upcoming", ev())).status === 403, "player: can't create");
ok((await call(MEMBER, "PUT", "/api/admin/upcoming/settings", { roles: [{ id: ROLE, label: "Events" }] })).status === 403, "member: can't set the role");
ok((await call(MEMBER, "POST", "/api/admin/upcoming/test")).status === 403, "member: can't send the test message");

// ===== validation =====
const bad = async (o, re, label) => { const r = await call(MEMBER, "POST", "/api/admin/upcoming", ev(o)); ok(r.status === 400 && re.test(r.error ?? ""), `rejects ${label}`, r); };
await bad({ title: " " }, /title/i, "a blank title");
await bad({ startsAt: "" }, /start/i, "a missing start");
await bad({ startsAt: new Date(Date.now() - 3600e3).toISOString() }, /past/i, "a start in the past");
await bad({ startsAt: at(3, 11), signupsOpenAt: null, signupCloseAt: null }, /12:00 PM/, "a start before 12 PM ET");
await bad({ signupCloseAt: at(4, 19) }, /close before/i, "signups closing after the start");
await bad({ signupsOpenAt: at(4, 19) }, /open before/i, "signups opening after they close");
await bad({ signupsOpenAt: at(3, 19), signupCloseAt: at(3, 19) }, /open before they close/i, "signups opening and closing at the same minute");
await bad({ announcementUrl: "https://evil.example/x" }, /Discord message link/, "a non-Discord link");
await bad({ announcementUrl: "javascript:alert(1)" }, /Discord message link/, "a javascript: link");
ok(sql("SELECT COUNT(*) n FROM upcoming_events")[0].n === 0, "nothing saved by the rejected requests");

// ===== create, list =====
const c1 = await call(MEMBER, "POST", "/api/admin/upcoming", ev({ announcementUrl: "https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333" }));
ok(c1.ok && c1.id, "member creates an event", c1);
const c2 = await call(HEAD, "POST", "/api/admin/upcoming", ev({ title: "Earlier Event", startsAt: at(2, 21), signupsOpenAt: null, signupCloseAt: at(2, 20) }));
ok(c2.ok, "head creates a second event", c2);
const pub = await call(PLAYER, "GET", "/api/upcoming");
ok(pub.events?.length === 2 && pub.events[0].title === "Earlier Event" && pub.events[1].title === "Friday Cup", "player sees both, soonest first", pub.events);
ok(pub.events.every((e) => !("discordMessageId" in e) && !("status" in e)), "public list hides internal fields");
ok(pub.events[1].announcementUrl?.startsWith("https://discord.com/channels/"), "announcement link is returned");
let adm = await call(MEMBER, "GET", "/api/admin/upcoming");
ok(adm.events.length === 2 && adm.connection.webhook === "ok" && adm.connection.roles.length === 0, "admin list: connection ok, no role yet", adm.connection);
ok(adm.events[0].discordBody.includes("Earlier Event") && adm.events[0].discordBody.includes("<t:") && !adm.events[0].discordBody.includes("<@&"), "copy text has Discord timestamps; the page adds the ping line");

// ===== Discord =====
ok((await call(HEAD, "PUT", "/api/admin/upcoming/settings", { roles: [{ id: "12345", label: "Events" }] })).status === 400, "rejects a bad role ID");
ok((await call(HEAD, "PUT", "/api/admin/upcoming/settings", { roles: [{ id: ROLE, label: "Events" }] })).ok, "head sets the role list");
seen.length = 0;
const t = await call(HEAD, "POST", "/api/admin/upcoming/test");
ok(t.ok && last()?.method === "POST" && /ignore/.test(last().body.content) && last().body.allowed_mentions.parse.length === 0, "test message posted, pings nobody", [t, last()]);

seen.length = 0;
const e1 = c1.id;
const an = await call(MEMBER, "POST", `/api/admin/upcoming/${e1}/announce`, PING);
const p1 = last();
ok(an.ok && an.posted && p1.method === "POST" && p1.url.includes("wait=true"), "announce: POSTs to the webhook", [an, p1]);
ok(p1.body.content.startsWith(`<@&${ROLE}>`) && p1.body.content.includes("Friday Cup"), "announce: pings the configured role", p1.body.content);
ok(JSON.stringify(p1.body.allowed_mentions) === JSON.stringify({ parse: [], roles: [ROLE] }), "announce: only that role can be pinged", p1.body.allowed_mentions);
const emb = p1.body.embeds[0];
ok(emb.title === "Friday Cup" && emb.fields.some((f) => /<t:\d+:F> \(<t:\d+:R>\)/.test(f.value)) && emb.fields.some((f) => f.name === "Signups close") && emb.url.startsWith("http://localhost:8788"), "announce: embed has title, timestamps and a link back", emb);
ok(sql(`SELECT discord_message_id m FROM upcoming_events WHERE id = ${e1}`)[0].m === "556", "message ID stored (the test message was 555)");

seen.length = 0;
const ed = await call(MEMBER, "PUT", `/api/admin/upcoming/${e1}`, ev({ title: "Friday Cup II" }));
ok(ed.ok && ed.discord?.ok && last().method === "PATCH" && last().url.includes("/messages/556") && last().body.embeds[0].title === "Friday Cup II", "editing an announced event updates the Discord post", [ed, last()]);
seen.length = 0;
const an2 = await call(MEMBER, "POST", `/api/admin/upcoming/${e1}/announce`, PING);
ok(an2.ok && an2.updated && last().method === "PATCH", "announcing again edits instead of reposting", an2);

mode = "gone"; seen.length = 0;
const an3 = await call(MEMBER, "POST", `/api/admin/upcoming/${e1}/announce`, PING);
ok(an3.ok && an3.posted && seen.map((s) => s.method).join() === "PATCH,POST", "post deleted in Discord: a fresh one is posted", [an3, seen.map((s) => s.method)]);
ok(sql(`SELECT discord_message_id m FROM upcoming_events WHERE id = ${e1}`)[0].m === "557", "new message ID stored");
mode = "fail";
const an4 = await call(HEAD, "POST", `/api/admin/upcoming/${c2.id}/announce`, PING);
ok(an4.status === 502 && /Discord/.test(an4.error) && sql(`SELECT discord_message_id m FROM upcoming_events WHERE id = ${c2.id}`)[0].m === null, "Discord failure: clear error, nothing marked announced", an4);
const ed2 = await call(MEMBER, "PUT", `/api/admin/upcoming/${e1}`, ev({ title: "Friday Cup III" }));
ok(ed2.ok && ed2.discord?.ok === false && sql(`SELECT title t FROM upcoming_events WHERE id = ${e1}`)[0].t === "Friday Cup III", "Discord failure on edit: the edit is still saved, the problem is reported", ed2);
mode = "ok";

// ===== fixes from the code review =====
mode = "nohook";
const ed3 = await call(MEMBER, "PUT", `/api/admin/upcoming/${e1}`, ev({ title: "Friday Cup IV" }));
ok(ed3.ok && ed3.discord?.ok === false && /webhook no longer exists/.test(ed3.discord.error) && sql(`SELECT discord_message_id m FROM upcoming_events WHERE id = ${e1}`)[0].m === "557", "deleted webhook is reported as that, and the post link is kept", ed3);
mode = "ok";
// the copy text always fits Discord's 2000 characters, even with every field at its maximum
const big = await call(MEMBER, "POST", "/api/admin/upcoming", ev({ title: "T".repeat(100), summary: "s".repeat(200), details: "d".repeat(1500), startsAt: at(7, 20), signupsOpenAt: at(2, 18), signupCloseAt: at(7, 19) }));
adm = await call(MEMBER, "GET", "/api/admin/upcoming");
const bigText = adm.events.find((e) => e.id === big.id).discordBody;
ok((`<@&${ROLE}>\n` + bigText).length <= 2000 && !bigText.includes("<@&") && bigText.includes("Sign up here: ") && bigText.includes("…"), `max-length event: copy text is ${bigText.length} characters, room left for the role ping (limit 2000), details trimmed`, bigText.length);
await call(MEMBER, "DELETE", `/api/admin/upcoming/${big.id}`);
// two people announcing at once: only one post goes out
const c3 = await call(HEAD, "POST", "/api/admin/upcoming", ev({ title: "Race Cup", startsAt: at(6, 20), signupsOpenAt: null, signupCloseAt: at(6, 19) }));
seen.length = 0;
const [r1, r2] = await Promise.all([call(MEMBER, "POST", `/api/admin/upcoming/${c3.id}/announce`, PING), call(HEAD, "POST", `/api/admin/upcoming/${c3.id}/announce`, PING)]);
const stored = sql(`SELECT discord_message_id m FROM upcoming_events WHERE id = ${c3.id}`)[0].m;
ok(seen.filter((x) => x.method === "POST").length === 1 && (r1.ok || r2.ok) && stored && stored !== "pending", "simultaneous announce: one Discord post, id stored", [r1, r2, stored, seen.map((x) => x.method)]);
// a claim left behind by a crashed request: fresh = refuse, stale = retaken; never shown as announced
sql(`UPDATE upcoming_events SET discord_message_id = 'pending', updated_at = datetime('now') WHERE id = ${c3.id}`);
ok((await call(MEMBER, "POST", `/api/admin/upcoming/${c3.id}/announce`, PING)).status === 409, "a fresh claim blocks a second announce (409)");
sql(`UPDATE upcoming_events SET updated_at = datetime('now', '-5 minutes') WHERE id = ${c3.id}`);
adm = await call(MEMBER, "GET", "/api/admin/upcoming");
ok(adm.events.find((e) => e.id === c3.id).announced === false, "a pending claim isn't shown as announced");
seen.length = 0;
const st0 = await call(MEMBER, "POST", `/api/admin/upcoming/${c3.id}/announce`, PING);
ok(st0.status === 409 && st0.stale === true && seen.length === 0, "an unfinished earlier attempt: asks the host to check the channel instead of posting again", st0);
const re = await call(MEMBER, "POST", `/api/admin/upcoming/${c3.id}/announce?retry=1`, PING);
ok(re.ok && re.posted && seen.filter((x) => x.method === "POST").length === 1, "after checking (retry), it posts", re);
await call(MEMBER, "DELETE", `/api/admin/upcoming/${c3.id}`);

// ===== start =====
const st = await call(MEMBER, "POST", `/api/admin/upcoming/${c2.id}/start`);
const tv = await call(HEAD, "GET", "/api/tournament");
ok(st.ok && tv.exists && tv.name === "Earlier Event" && tv.status === "draft" && tv.config.startTime === (await call(HEAD, "GET", "/api/admin/upcoming")).events.find((e) => e.id === c2.id).startsAt && /3v3/.test(tv.config.description), "start: draft tournament created from the event", tv.config);
ok((await call(MEMBER, "POST", `/api/admin/upcoming/${c2.id}/start`)).status === 400, "start: can't start twice");
ok((await call(MEMBER, "POST", `/api/admin/upcoming/${e1}/start`)).status === 409, "start: refused while a tournament exists");
ok((await call(PLAYER, "GET", "/api/upcoming")).events.map((e) => e.title).join() === "Friday Cup IV", "started event leaves the public list");
ok((await call(MEMBER, "PUT", `/api/admin/upcoming/${c2.id}`, ev())).status === 400, "a started event can't be edited");
ok((await call(MEMBER, "POST", `/api/admin/upcoming/${c2.id}/announce`, PING)).status === 400, "a started event can't be announced");

// ===== delete =====
seen.length = 0;
const del = await call(MEMBER, "DELETE", `/api/admin/upcoming/${e1}`);
ok(del.ok && last()?.method === "DELETE" && last().url.includes("/messages/557") && del.discord?.ok, "delete: removes the event and its Discord post", [del, last()]);
ok((await call(PLAYER, "GET", "/api/upcoming")).events.length === 0, "public list empty after delete");
ok((await call(MEMBER, "DELETE", `/api/admin/upcoming/${e1}`)).status === 404, "deleting again: not found");


// ===== second review round =====
sql("DELETE FROM tournament");
const mk = async (o = {}) => (await call(HEAD, "POST", "/api/admin/upcoming", ev({ signupsOpenAt: null, ...o }))).id;
const msgOf = (id) => sql(`SELECT discord_message_id m FROM upcoming_events WHERE id = ${id}`)[0]?.m;
// 6. editing can't move the start into the past, but an event already past its start can still be edited
{
  const id = await mk({ title: "Past check" });
  const r = await call(MEMBER, "PUT", `/api/admin/upcoming/${id}`, ev({ title: "Past check", signupsOpenAt: null, startsAt: at(-1, 20), signupCloseAt: at(-1, 19) }));
  ok(r.status === 400 && /past/.test(r.error), "edit: moving the start into the past is refused", r);
  sql(`UPDATE upcoming_events SET starts_at = '${at(-1, 20)}', signup_close_at = NULL WHERE id = ${id}`);
  const r2 = await call(MEMBER, "PUT", `/api/admin/upcoming/${id}`, { title: "Past check renamed", startsAt: at(-1, 20) });
  ok(r2.ok, "edit: an event already past its start can still be renamed", r2);
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id}`);
}
// 1. while a post is being sent, edit and delete wait
{
  const id = await mk({ title: "Busy" });
  sql(`UPDATE upcoming_events SET discord_message_id = 'pending', updated_at = datetime('now') WHERE id = ${id}`);
  const pu = await call(MEMBER, "PUT", `/api/admin/upcoming/${id}`, ev({ title: "Busy 2", signupsOpenAt: null }));
  const de = await call(MEMBER, "DELETE", `/api/admin/upcoming/${id}`);
  ok(pu.status === 409 && de.status === 409 && sql(`SELECT title t FROM upcoming_events WHERE id = ${id}`)[0]?.t === "Busy", "edit and delete are refused (409) while the post is being sent", [pu, de]);
  sql(`UPDATE upcoming_events SET discord_message_id = NULL WHERE id = ${id}`);
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id}`);
}
// 2. delete removes the Discord post first; if Discord fails, nothing is deleted unless forced
{
  const id = await mk({ title: "Delete order" });
  await call(MEMBER, "POST", `/api/admin/upcoming/${id}/announce`, PING);
  const mid = msgOf(id);
  mode = "fail"; seen.length = 0;
  const d1 = await call(MEMBER, "DELETE", `/api/admin/upcoming/${id}`);
  ok(d1.status === 502 && d1.discordFailed && msgOf(id) === mid, "Discord fails on delete: the event and its post id are kept", d1);
  const d2 = await call(MEMBER, "DELETE", `/api/admin/upcoming/${id}?force=1`);
  ok(d2.ok && d2.discord?.ok === false && msgOf(id) === undefined, "delete anyway (force): event removed, the failure is reported", d2);
  mode = "ok";
}
// 4. Discord accepted the post but sent no id: marked as posted, never posted twice
{
  const id = await mk({ title: "No id" });
  mode = "noid"; seen.length = 0;
  const a1 = await call(MEMBER, "POST", `/api/admin/upcoming/${id}/announce`, PING);
  mode = "ok";
  ok(a1.ok && a1.posted && /id/.test(a1.warning ?? "") && msgOf(id) === "unknown", "no id from Discord: posted, with a warning", a1);
  const row = (await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((e) => e.id === id);
  ok(row.announced === true, "no id from Discord: still shown as announced");
  seen.length = 0;
  const a2 = await call(MEMBER, "POST", `/api/admin/upcoming/${id}/announce`, PING);
  ok(a2.status === 409 && seen.length === 0, "no id from Discord: announcing again is refused (no second ping)", a2);
  const e2 = await call(MEMBER, "PUT", `/api/admin/upcoming/${id}`, ev({ title: "No id 2", signupsOpenAt: null }));
  ok(e2.ok && e2.discord?.ok === false && /by hand/.test(e2.discord.error), "no id from Discord: edits save and say to fix the post by hand", e2);
  const d = await call(MEMBER, "DELETE", `/api/admin/upcoming/${id}`);
  ok(d.ok && d.discord?.ok === false, "no id from Discord: delete works and says to remove the post by hand", d);
}
// 5. starting late doesn't copy times that have passed
{
  const id = await mk({ title: "Late start" });
  sql(`UPDATE upcoming_events SET signup_close_at = '${new Date(Date.now() - 3600e3).toISOString()}' WHERE id = ${id}`);
  const r = await call(MEMBER, "POST", `/api/admin/upcoming/${id}/start`);
  const t = await call(HEAD, "GET", "/api/tournament");
  ok(r.ok && /Setup/.test(r.note ?? "") && t.config.signupClose === null && t.config.startTime, "start with a past signup close: close left blank for Setup, start kept, note shown", [r, t.config.signupClose]);
  // 3. a started event can come back once its draft is gone
  ok((await call(MEMBER, "POST", `/api/admin/upcoming/${id}/reopen`)).status === 409, "back to upcoming: refused while a tournament exists");
  sql("DELETE FROM tournament");
  const ro = await call(MEMBER, "POST", `/api/admin/upcoming/${id}/reopen`);
  ok(ro.ok && sql(`SELECT status s FROM upcoming_events WHERE id = ${id}`)[0].s === "scheduled", "back to upcoming: the event is scheduled again", ro);
  const ed = await call(MEMBER, "PUT", `/api/admin/upcoming/${id}`, ev({ title: "Late start again", signupsOpenAt: null }));
  ok(ed.ok, "back to upcoming: it can be edited again", ed);
  // a started event can be deleted, and its Discord post is left alone
  await call(MEMBER, "POST", `/api/admin/upcoming/${id}/announce`, PING);
  await call(MEMBER, "POST", `/api/admin/upcoming/${id}/start`);
  seen.length = 0;
  const d = await call(MEMBER, "DELETE", `/api/admin/upcoming/${id}`);
  ok(d.ok && seen.length === 0 && msgOf(id) === undefined, "deleting a started event: removed from the list, its Discord post untouched", [d, seen]);
  sql("DELETE FROM tournament");
}


// ===== several roles and @everyone =====
{
  const R2 = "223456789012345678", R3 = "323456789012345678";
  const put = (b) => call(HEAD, "PUT", "/api/admin/upcoming/settings", b);
  ok((await put({ roles: [{ id: ROLE, label: "" }] })).status === 400, "roles: a label is required");
  ok((await put({ roles: [{ id: ROLE, label: "A" }, { id: ROLE, label: "B" }] })).status === 400, "roles: duplicates refused");
  ok((await put({ roles: Array.from({ length: 6 }, (_, i) => ({ id: String(i + 1).repeat(18), label: "R" + i })) })).status === 400, "roles: more than 5 refused");
  ok((await put({ roles: [{ id: ROLE, label: "Events" }, { id: R2, label: "Tournaments" }, { id: R3, label: "Casual" }] })).ok, "roles: three saved with labels");
  const conn = (await call(MEMBER, "GET", "/api/admin/upcoming")).connection;
  ok(conn.roles.length === 3 && conn.roles[1].label === "Tournaments" && conn.maxRoles === 5 && conn.everyoneOk === false, "roles: list and labels come back (a member can see them)", conn);
  ok(sql("SELECT announce_role_id r FROM settings WHERE id = 1")[0].r === ROLE, "roles: the first role mirrors announce_role_id (rollback-safe)");

  const id = await mk({ title: "Roles test" });
  // every role ticked
  seen.length = 0;
  const a = await call(MEMBER, "POST", `/api/admin/upcoming/${id}/announce`, { pings: [ROLE, R2, R3] });
  const b0 = last().body;
  ok(a.ok && b0.content.startsWith(`<@&${ROLE}> <@&${R2}> <@&${R3}> New event`) && JSON.stringify(b0.allowed_mentions) === JSON.stringify({ parse: [], roles: [ROLE, R2, R3] }), "announce with every role ticked: all listed roles, no @everyone", b0);
  ok(JSON.stringify(JSON.parse(sql(`SELECT pings p FROM upcoming_events WHERE id = ${id}`)[0].p)) === JSON.stringify([ROLE, R2, R3]), "the pings are recorded on the event");
  const listed = (await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((e) => e.id === id);
  ok(listed.pinged.roles.length === 3 && listed.pinged.everyone === false, "admin list shows who was pinged", listed.pinged);
  // an edit updates the post with the same pings, never new ones
  await put({ roles: [{ id: R3, label: "Casual" }] });
  seen.length = 0;
  const e = await call(MEMBER, "PUT", `/api/admin/upcoming/${id}`, ev({ title: "Roles test 2", signupsOpenAt: null }));
  ok(e.ok && last().method === "PATCH" && JSON.stringify(last().body.allowed_mentions.roles) === JSON.stringify([ROLE, R2, R3]), "edit keeps the pings the post already had", last()?.body?.allowed_mentions);
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id}`);

  // chosen subset
  await put({ roles: [{ id: ROLE, label: "Events" }, { id: R2, label: "Tournaments" }] });
  const id2 = await mk({ title: "Subset" });
  seen.length = 0;
  const a2 = await call(MEMBER, "POST", `/api/admin/upcoming/${id2}/announce`, { pings: [R2] });
  ok(a2.ok && last().body.content.startsWith(`<@&${R2}> New event`) && JSON.stringify(last().body.allowed_mentions.roles) === JSON.stringify([R2]), "announce with a chosen role: only that one", last()?.body);
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id2}`);
  const id3 = await mk({ title: "Nobody" });
  seen.length = 0;
  const a3 = await call(MEMBER, "POST", `/api/admin/upcoming/${id3}/announce`, { pings: [] });
  ok(a3.ok && !/<@&/.test(last().body.content) && last().body.allowed_mentions.roles.length === 0, "announce with nothing ticked: pings nobody", last()?.body);
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id3}`);

  // a role that isn't in the list is refused
  const id4 = await mk({ title: "Unlisted" });
  seen.length = 0;
  const a4 = await call(MEMBER, "POST", `/api/admin/upcoming/${id4}/announce`, { pings: ["999999999999999999"] });
  ok(a4.status === 400 && seen.length === 0 && msgOf(id4) === null, "a role that isn't in the list is refused, nothing posted", a4);
  // @everyone needs the Head's opt-in
  const a5 = await call(MEMBER, "POST", `/api/admin/upcoming/${id4}/announce`, { pings: ["everyone"] });
  ok(a5.status === 400 && /everyone/i.test(a5.error) && seen.length === 0, "@everyone refused until a Head allows it", a5);
  ok((await call(MEMBER, "PUT", "/api/admin/upcoming/settings", { roles: [], everyoneOk: true })).status === 403, "a member can't allow @everyone");
  ok((await put({ roles: [{ id: ROLE, label: "Events" }], everyoneOk: true })).ok, "head allows @everyone");
  seen.length = 0;
  const a6 = await call(MEMBER, "POST", `/api/admin/upcoming/${id4}/announce`, { pings: ["everyone", ROLE] });
  ok(a6.ok && last().body.content.startsWith("@everyone <@&") && JSON.stringify(last().body.allowed_mentions) === JSON.stringify({ parse: ["everyone"], roles: [ROLE] }), "@everyone posted when ticked and allowed", last()?.body);
  ok(JSON.parse(sql(`SELECT pings p FROM upcoming_events WHERE id = ${id4}`)[0].p).includes("everyone"), "@everyone recorded in the pings");
  // never in the copy-paste text, and not a default
  const copy = (await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((x) => x.id === id4).discordBody;
  ok(!/@everyone/.test(copy), "copy text never includes @everyone");
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id4}`);
  const id5 = await mk({ title: "Default again" });
  seen.length = 0;
  const noList = await call(MEMBER, "POST", `/api/admin/upcoming/${id5}/announce`);
  ok(noList.status === 400 && /out of date.*Reload/.test(noList.error) && seen.length === 0, "an announce with no ping list (a page from before the deploy) is refused with a reload hint, nothing posted", noList);
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id5}`);
  // third review: a post deleted in Discord is replaced with the pings it had, not every role
  await put({ roles: [{ id: ROLE, label: "Events" }, { id: R2, label: "Tournaments" }, { id: R3, label: "Casual" }], everyoneOk: true });
  const id6 = await mk({ title: "Repost" });
  await call(MEMBER, "POST", `/api/admin/upcoming/${id6}/announce`, { pings: [R2, "everyone"] });
  let row6 = (await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((x) => x.id === id6);
  ok(JSON.stringify(row6.repost) === JSON.stringify({ roles: [R2], everyone: true }), "the page is told what a repost would ping", row6.repost);
  mode = "gone"; seen.length = 0;
  const rp = await call(MEMBER, "POST", `/api/admin/upcoming/${id6}/announce`, { pings: [R2, "everyone"] }); // what the page's confirm named (row6.repost)
  ok(rp.ok && rp.posted && seen.map((x) => x.method).join() === "PATCH,POST" && last().body.content.startsWith(`@everyone <@&${R2}> New event`) && JSON.stringify(last().body.allowed_mentions) === JSON.stringify({ parse: ["everyone"], roles: [R2] }), "deleted post: the new one pings only what the original did", last()?.body);
  mode = "ok";
  // a role removed from the list since (and @everyone once it's no longer allowed) is dropped from a repost; the card still knows it was pinged
  await put({ roles: [{ id: ROLE, label: "Events" }], everyoneOk: false });
  row6 = (await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((x) => x.id === id6);
  ok(JSON.stringify(row6.repost) === JSON.stringify({ roles: [], everyone: false }) && JSON.stringify(row6.pinged.roles) === JSON.stringify([R2]), "repost drops removed roles and @everyone; pinged keeps the record", row6);
  mode = "gone"; seen.length = 0;
  await call(MEMBER, "POST", `/api/admin/upcoming/${id6}/announce`, { pings: [] });
  ok(last().method === "POST" && !/<@&|@everyone/.test(last().body.content) && last().body.allowed_mentions.roles.length === 0 && last().body.allowed_mentions.parse.length === 0, "repost after the roles were removed pings nobody", last()?.body);
  mode = "ok";
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id6}`);
  // fourth review: an edit that finds the post deleted marks the event, and the card's ticks start as what that post pinged
  await put({ roles: [{ id: ROLE, label: "Events" }, { id: R2, label: "Tournaments" }] });
  const id8 = await mk({ title: "Edit finds it gone" });
  await call(MEMBER, "POST", `/api/admin/upcoming/${id8}/announce`, { pings: [R2] });
  let row8 = (await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((x) => x.id === id8);
  ok(row8.announced && row8.postDeleted === false, "a posted event isn't marked deleted", row8);
  mode = "gone";
  await call(MEMBER, "PUT", `/api/admin/upcoming/${id8}`, ev({ title: "Edit finds it gone 2", signupsOpenAt: null }));
  mode = "ok";
  row8 = (await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((x) => x.id === id8);
  ok(!row8.announced && row8.postDeleted === true && JSON.stringify(row8.repost) === JSON.stringify({ roles: [R2], everyone: false }), "edit found the post deleted: marked, with what it pinged for the ticks", row8);
  seen.length = 0;
  await call(MEMBER, "POST", `/api/admin/upcoming/${id8}/announce`, { pings: row8.repost.roles });
  ok(last().method === "POST" && JSON.stringify(last().body.allowed_mentions.roles) === JSON.stringify([R2]), "announcing again pings only what the page sent", last()?.body?.allowed_mentions);
  ok((await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((x) => x.id === id8).postDeleted === false, "after reposting it's announced again");
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id8}`);
  // copy text only keeps room for the roles that exist (2 here), not always 5
  const bigC = await call(MEMBER, "POST", "/api/admin/upcoming", ev({ title: "T".repeat(100), summary: "s".repeat(200), details: "d".repeat(1500), startsAt: at(7, 20), signupsOpenAt: at(2, 18), signupCloseAt: at(7, 19) }));
  const bodyC = (await call(MEMBER, "GET", "/api/admin/upcoming")).events.find((x) => x.id === bigC.id).discordBody;
  const full = `<@&${ROLE}> <@&${R2}>\n` + bodyC;
  ok(bodyC.length > 2000 - 125 && full.length <= 2000, `copy text keeps room for the 2 listed roles only (${full.length} characters with both pings)`, bodyC.length);
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${bigC.id}`);
  await put({ roles: [{ id: ROLE, label: "Events" }] });
  // a post whose pings were never recorded is edited without naming any role
  const id7 = await mk({ title: "Old post" });
  await call(MEMBER, "POST", `/api/admin/upcoming/${id7}/announce`, { pings: [ROLE] });
  sql(`UPDATE upcoming_events SET pings = NULL WHERE id = ${id7}`);
  seen.length = 0;
  await call(MEMBER, "PUT", `/api/admin/upcoming/${id7}`, ev({ title: "Old post 2", signupsOpenAt: null }));
  ok(last().method === "PATCH" && !/<@&/.test(last().body.content) && last().body.allowed_mentions.roles.length === 0, "unrecorded pings: an edit names no roles", last()?.body);
  await call(MEMBER, "DELETE", `/api/admin/upcoming/${id7}`);
  // a cached page from before the roles list sends { roleId }: refused with a reload hint, the list untouched
  const old = await put({ roleId: R2 });
  ok(old.status === 400 && /out of date.*Reload/.test(old.error) && (await call(MEMBER, "GET", "/api/admin/upcoming")).connection.roles.map((r) => r.id).join() === ROLE, "old page saving one role: reload hint, list unchanged", old);
  // removing every role
  ok((await put({ roles: [], everyoneOk: false })).ok && sql("SELECT announce_role_id r FROM settings WHERE id = 1")[0].r === null, "removing all roles clears the list and the mirror");
  // audit
  const au = sql("SELECT action, detail FROM audit_log WHERE action = 'Set the Discord announcement roles' ORDER BY id DESC LIMIT 1")[0];
  ok(au && au.detail === "(none)" || /Events/.test(au?.detail ?? ""), "audit log records the role change", au);
  await put({ roles: [{ id: ROLE, label: "Events" }] }); // later tests expect a role to be set
}

// ===== grace window and audit =====
sql(`INSERT INTO upcoming_events (title, starts_at) VALUES ('Just started', '${new Date(Date.now() - 3600e3).toISOString()}'), ('Long ago', '${new Date(Date.now() - 9 * 3600e3).toISOString()}')`);
ok((await call(PLAYER, "GET", "/api/upcoming")).events.map((e) => e.title).join() === "Just started", "stays listed for a few hours after its start time, then drops off");
const aud = (await call(HEAD, "GET", "/api/admin/audit")).entries ?? [];
const acts = aud.map((a) => a.action);
ok(aud.some((a) => a.action === "Removed an upcoming event" && /^Friday Cup/.test(a.detail ?? "")), "deleting an event: the audit log keeps its title", aud.filter((a) => /Removed/.test(a.action)));
ok(["Added an upcoming event", "Announced an upcoming event to Discord", "Edited an upcoming event", "Started an upcoming event", "Removed an upcoming event", "Sent a Discord test message", "Set the Discord announcement roles", "Returned an event to the upcoming list"].every((a) => acts.includes(a)), "every change is in the audit log", acts.slice(0, 12));

clean();
sql("DELETE FROM admins WHERE discord_id = '998000000000000007'");
mock.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
