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
const clean = () => sql("DELETE FROM upcoming_events; DELETE FROM tournament; UPDATE settings SET announce_role_id = NULL");
clean();
const ROLE = "123456789012345678";
const ev = (o = {}) => ({ title: "Friday Cup", summary: "A 3v3 single elimination.", details: "Bring your best team.", startsAt: at(3, 20), signupsOpenAt: at(1, 18), signupCloseAt: at(3, 19), ...o });

// ===== permissions =====
ok((await call("", "GET", "/api/upcoming")).status === 401 || (await call("", "GET", "/api/admin/upcoming")).status === 401, "signed out: admin list refused");
ok((await call(PLAYER, "GET", "/api/admin/upcoming")).status === 403, "player: admin list refused");
ok((await call(PLAYER, "POST", "/api/admin/upcoming", ev())).status === 403, "player: can't create");
ok((await call(MEMBER, "PUT", "/api/admin/upcoming/settings", { roleId: ROLE })).status === 403, "member: can't set the role");
ok((await call(MEMBER, "POST", "/api/admin/upcoming/test")).status === 403, "member: can't send the test message");

// ===== validation =====
const bad = async (o, re, label) => { const r = await call(MEMBER, "POST", "/api/admin/upcoming", ev(o)); ok(r.status === 400 && re.test(r.error ?? ""), `rejects ${label}`, r); };
await bad({ title: " " }, /title/i, "a blank title");
await bad({ startsAt: "" }, /start/i, "a missing start");
await bad({ startsAt: new Date(Date.now() - 3600e3).toISOString() }, /past/i, "a start in the past");
await bad({ startsAt: at(3, 11), signupsOpenAt: null, signupCloseAt: null }, /12:00 PM/, "a start before 12 PM ET");
await bad({ signupCloseAt: at(4, 19) }, /close before/i, "signups closing after the start");
await bad({ signupsOpenAt: at(4, 19) }, /open before/i, "signups opening after they close");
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
ok(adm.events.length === 2 && adm.connection.webhook === "ok" && adm.connection.roleId === null, "admin list: connection ok, no role yet", adm.connection);
ok(adm.events[0].discordText.includes("Earlier Event") && adm.events[0].discordText.includes("<t:") && !adm.events[0].discordText.includes("<@&"), "copy text has Discord timestamps and no ping without a role");

// ===== Discord =====
ok((await call(HEAD, "PUT", "/api/admin/upcoming/settings", { roleId: "12345" })).status === 400, "rejects a bad role ID");
ok((await call(HEAD, "PUT", "/api/admin/upcoming/settings", { roleId: ROLE })).ok, "head sets the role ID");
seen.length = 0;
const t = await call(HEAD, "POST", "/api/admin/upcoming/test");
ok(t.ok && last()?.method === "POST" && /ignore/.test(last().body.content) && last().body.allowed_mentions.parse.length === 0, "test message posted, pings nobody", [t, last()]);

seen.length = 0;
const e1 = c1.id;
const an = await call(MEMBER, "POST", `/api/admin/upcoming/${e1}/announce`);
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
const an2 = await call(MEMBER, "POST", `/api/admin/upcoming/${e1}/announce`);
ok(an2.ok && an2.updated && last().method === "PATCH", "announcing again edits instead of reposting", an2);

mode = "gone"; seen.length = 0;
const an3 = await call(MEMBER, "POST", `/api/admin/upcoming/${e1}/announce`);
ok(an3.ok && an3.posted && seen.map((s) => s.method).join() === "PATCH,POST", "post deleted in Discord: a fresh one is posted", [an3, seen.map((s) => s.method)]);
ok(sql(`SELECT discord_message_id m FROM upcoming_events WHERE id = ${e1}`)[0].m === "557", "new message ID stored");
mode = "fail";
const an4 = await call(HEAD, "POST", `/api/admin/upcoming/${c2.id}/announce`);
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
const bigText = adm.events.find((e) => e.id === big.id).discordText;
ok(bigText.length <= 2000 && bigText.includes("<@&") && bigText.includes("Sign up here: ") && bigText.includes("…"), `max-length event: copy text is ${bigText.length} characters (limit 2000), details trimmed`, bigText.length);
await call(MEMBER, "DELETE", `/api/admin/upcoming/${big.id}`);
// two people announcing at once: only one post goes out
const c3 = await call(HEAD, "POST", "/api/admin/upcoming", ev({ title: "Race Cup", startsAt: at(6, 20), signupsOpenAt: null, signupCloseAt: at(6, 19) }));
seen.length = 0;
const [r1, r2] = await Promise.all([call(MEMBER, "POST", `/api/admin/upcoming/${c3.id}/announce`), call(HEAD, "POST", `/api/admin/upcoming/${c3.id}/announce`)]);
const stored = sql(`SELECT discord_message_id m FROM upcoming_events WHERE id = ${c3.id}`)[0].m;
ok(seen.filter((x) => x.method === "POST").length === 1 && (r1.ok || r2.ok) && stored && stored !== "pending", "simultaneous announce: one Discord post, id stored", [r1, r2, stored, seen.map((x) => x.method)]);
// a claim left behind by a crashed request: fresh = refuse, stale = retaken; never shown as announced
sql(`UPDATE upcoming_events SET discord_message_id = 'pending', updated_at = datetime('now') WHERE id = ${c3.id}`);
ok((await call(MEMBER, "POST", `/api/admin/upcoming/${c3.id}/announce`)).status === 409, "a fresh claim blocks a second announce (409)");
sql(`UPDATE upcoming_events SET updated_at = datetime('now', '-5 minutes') WHERE id = ${c3.id}`);
adm = await call(MEMBER, "GET", "/api/admin/upcoming");
ok(adm.events.find((e) => e.id === c3.id).announced === false, "a pending claim isn't shown as announced");
seen.length = 0;
const re = await call(MEMBER, "POST", `/api/admin/upcoming/${c3.id}/announce`);
ok(re.ok && re.posted && seen.filter((x) => x.method === "POST").length === 1, "a stale claim is retaken and posts", re);
await call(MEMBER, "DELETE", `/api/admin/upcoming/${c3.id}`);

// ===== start =====
const st = await call(MEMBER, "POST", `/api/admin/upcoming/${c2.id}/start`);
const tv = await call(HEAD, "GET", "/api/tournament");
ok(st.ok && tv.exists && tv.name === "Earlier Event" && tv.status === "draft" && tv.config.startTime === (await call(HEAD, "GET", "/api/admin/upcoming")).events.find((e) => e.id === c2.id).startsAt && /3v3/.test(tv.config.description), "start: draft tournament created from the event", tv.config);
ok((await call(MEMBER, "POST", `/api/admin/upcoming/${c2.id}/start`)).status === 400, "start: can't start twice");
ok((await call(MEMBER, "POST", `/api/admin/upcoming/${e1}/start`)).status === 409, "start: refused while a tournament exists");
ok((await call(PLAYER, "GET", "/api/upcoming")).events.map((e) => e.title).join() === "Friday Cup IV", "started event leaves the public list");
ok((await call(MEMBER, "PUT", `/api/admin/upcoming/${c2.id}`, ev())).status === 400, "a started event can't be edited");
ok((await call(MEMBER, "POST", `/api/admin/upcoming/${c2.id}/announce`)).status === 400, "a started event can't be announced");

// ===== delete =====
seen.length = 0;
const del = await call(MEMBER, "DELETE", `/api/admin/upcoming/${e1}`);
ok(del.ok && last()?.method === "DELETE" && last().url.includes("/messages/557") && del.discord?.ok, "delete: removes the event and its Discord post", [del, last()]);
ok((await call(PLAYER, "GET", "/api/upcoming")).events.length === 0, "public list empty after delete");
ok((await call(MEMBER, "DELETE", `/api/admin/upcoming/${e1}`)).status === 404, "deleting again: not found");

// ===== grace window and audit =====
sql(`INSERT INTO upcoming_events (title, starts_at) VALUES ('Just started', '${new Date(Date.now() - 3600e3).toISOString()}'), ('Long ago', '${new Date(Date.now() - 9 * 3600e3).toISOString()}')`);
ok((await call(PLAYER, "GET", "/api/upcoming")).events.map((e) => e.title).join() === "Just started", "stays listed for a few hours after its start time, then drops off");
const aud = (await call(HEAD, "GET", "/api/admin/audit")).entries ?? [];
const acts = aud.map((a) => a.action);
ok(aud.some((a) => a.action === "Removed an upcoming event" && /^Friday Cup/.test(a.detail ?? "")), "deleting an event: the audit log keeps its title", aud.filter((a) => /Removed/.test(a.action)));
ok(["Added an upcoming event", "Announced an upcoming event to Discord", "Edited an upcoming event", "Started an upcoming event", "Removed an upcoming event", "Sent a Discord test message", "Set the Discord announcement role"].every((a) => acts.includes(a)), "every change is in the audit log", acts.slice(0, 12));

clean();
sql("DELETE FROM admins WHERE discord_id = '998000000000000007'");
mock.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
