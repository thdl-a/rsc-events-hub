// Event approval: an event created by an Events Committee Member can't start its bracket until an Events Committee
// Head or an Admin approves it (their own Start counts as approving). Heads' and Admins' events, and test events, need none.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "u" + id.slice(-3), exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); return { ...j, http: r.status }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };

const ADMIN = "998000000000000001", HEAD = "998000000000000021", MEM = "998000000000000022";
const A = mint(ADMIN), H = mint(HEAD), M = mint(MEM);
sql(`INSERT OR REPLACE INTO admins (discord_id, label, role) VALUES ('${HEAD}', 'approval head', 'head'), ('${MEM}', 'approval member', 'member')`);
const reset = () => sql(["reports", "series", "team_members", "teams", "signups", "brackets", "team_leaves", "team_subs", "test_players", "lobbies", "tournament", "upcoming_events"].map((t) => `DELETE FROM ${t}`).join("; ") + "; DELETE FROM links WHERE discord_id LIKE '997%'");
const row = () => sql("SELECT status, created_by, needs_approval, approved_by, approved_name FROM tournament")[0];
const MSG = "This event is waiting approval from the Events Committee Head or an RSC Admin.";
const ET = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
let start = Date.now() + 26 * 3600e3; while (ET(start) < 12 || ET(start) > 22) start += 3600e3;
const D = { startTime: new Date(start).toISOString(), signupClose: new Date(start - 30 * 60e3).toISOString(), teamSize: 3, signupType: "solo" };
const rev = async (who) => (await call(who, "GET", "/api/tournament")).approval?.rev;
const approve = async (who) => call(who, "POST", "/api/admin/tournament/approve", { rev: await rev(who) });
const status = (who, s) => call(who, "POST", "/api/admin/tournament/status", { status: s });
// A member's event with players and teams, ready to start. Test players need a test event, so the approval flag is set by hand
// (test events themselves never need approval).
const memberEventInReview = async () => {
  reset();
  await call(M, "POST", "/api/admin/tournament", { name: "Member Cup", test: true });
  sql("UPDATE tournament SET needs_approval = 1");
  await call(M, "PUT", "/api/admin/tournament", { config: D });
  await status(M, "signups_open");
  await call(M, "POST", "/api/admin/test/players", { count: 12 });
  await status(M, "signups_closed");
  return status(M, "team_review");
};

// ===== who needs approval =====
reset();
let r = await call(M, "POST", "/api/admin/tournament", { name: "Member Cup" });
ok(r.http === 200 && row().needs_approval === 1 && row().created_by === MEM && !row().approved_by, "member creates an event: it needs approval", [r, row()]);
ok(/approve/i.test(r.note ?? ""), "…and is told so", r);
r = await call(M, "GET", "/api/tournament");
ok(r.approval?.approved === false, "staff see it as waiting for approval", r.approval);
r = await call(mint("996000000000000002"), "GET", "/api/tournament");
ok(r.exists && r.approval === undefined, "players don't see the approval state", r.approval);
for (const [who, label] of [[H, "Head"], [A, "Admin"]]) {
  reset();
  await call(who, "POST", "/api/admin/tournament", { name: label + " Cup" });
  ok(row().needs_approval === 0 && (await call(who, "GET", "/api/tournament")).approval === undefined, `${label} creates an event: no approval needed`, row());
}
reset();
await call(M, "POST", "/api/admin/tournament", { name: "Member test", test: true });
ok(row().needs_approval === 0, "member creates a test event: no approval needed", row());

// ===== the member can run everything up to the bracket, but not start it =====
r = await memberEventInReview();
ok(r.http === 200 && row().status === "team_review", "member: set up, signups and team review all work while waiting", [r, row()]);
r = await status(M, "live");
ok(r.http === 403 && r.error === MSG, "member: can't start the bracket, with the waiting message", r);
ok(row().status === "team_review", "…and the event stays in team review");
r = await approve(M);
ok(r.http === 403 && row().approved_by === null, "member: can't approve (not even their own event)", r);

// ===== a Head approves; the member can then start it =====
r = await approve(H);
ok(r.http === 200 && row().approved_by === HEAD && row().approved_name === "u021", "Head: approves the event", [r, row()]);
ok((await call(M, "GET", "/api/tournament")).approval?.approved === true && (await call(M, "GET", "/api/tournament")).approval?.by === "u021", "staff see who approved it");
r = await approve(A);
ok(r.http === 400 && /Already approved by u021/.test(r.error), "approving twice is refused and names the approver", r);
const audit = sql("SELECT action, detail, role FROM audit_log ORDER BY id DESC LIMIT 1")[0];
ok(/Approved the event to start$/.test(audit.action) && audit.detail === "Member Cup" && audit.role === "head", "audit log: who approved which event", audit);
r = await status(M, "live");
ok(r.http === 200 && row().status === "live", "member: starts the bracket once approved", r);
const live = sql("SELECT action, detail FROM audit_log ORDER BY id DESC LIMIT 1")[0];
ok(/Changed tournament status$/.test(live.action) && live.detail === "live (approved by u021)", "audit log: the start names who approved it", live);
r = await approve(H);
ok(r.http === 400, "can't approve once the bracket has started (already approved)", r);
// going back to team review keeps the approval
r = await status(M, "team_review");
ok(r.http === 200 && row().approved_by === HEAD, "back to team review: still approved", row());

// ===== a Head's or Admin's own Start approves it =====
for (const [who, id, label] of [[H, HEAD, "Head"], [A, ADMIN, "Admin"]]) {
  await memberEventInReview();
  r = await status(who, "live");
  ok(r.http === 200 && row().status === "live" && row().approved_by === id, `${label}: starting a member's event approves it`, [r, row()]);
}

// ===== a member's later change needs approving again; a Head's doesn't =====
reset();
await call(M, "POST", "/api/admin/tournament", { name: "Member Cup" });
await approve(H);
r = await call(H, "PUT", "/api/admin/tournament", { name: "Member Cup (edited by Head)", config: D });
ok(r.http === 200 && row().approved_by === HEAD, "Head edits an approved event: still approved", row());
r = await call(M, "PUT", "/api/admin/tournament", { name: "Member Cup (edited by Head)", config: D });
ok(r.http === 200 && row().approved_by === HEAD && !r.note, "member presses Save with nothing changed: still approved", [r, row()]);
r = await call(M, "PUT", "/api/admin/tournament", { name: "Member Cup II", config: D });
ok(r.http === 200 && row().approved_by === null && /approving again/.test(r.note ?? ""), "member edits an approved event: needs approving again, and is told so", [r, row()]);

// ===== an approval is only for the version the approver saw =====
reset();
await call(M, "POST", "/api/admin/tournament", { name: "Member Cup" });
const old = await rev(H);
ok(typeof old === "string" && old.length === 16, "staff page gets the event's version", old);
r = await call(H, "POST", "/api/admin/tournament/approve", {});
ok(r.http === 409 && row().approved_by === null, "approve without the version: refused", r);
await call(M, "PUT", "/api/admin/tournament", { name: "Member Cup", config: { ...D, mmrCap: 1500 } });
ok((await rev(H)) !== old, "a member's change gives a new version");
r = await call(H, "POST", "/api/admin/tournament/approve", { rev: old });
ok(r.http === 409 && /changed since your page loaded/.test(r.error) && row().approved_by === null, "approving the old version after a change: refused", r);
ok(!sql("SELECT action FROM audit_log ORDER BY id DESC LIMIT 1")[0].action.includes("Approved"), "…and nothing written to the audit log");
r = await approve(H);
ok(r.http === 200 && row().approved_by === HEAD, "approving the current version works", r);
r = await call(A, "POST", "/api/admin/tournament/approve", { rev: await rev(A) });
ok(r.http === 400 && row().approved_by === HEAD, "a second approval is refused and doesn't replace the first", r);

// ===== nothing to approve =====
reset();
await call(H, "POST", "/api/admin/tournament", { name: "Head Cup" });
r = await approve(A);
ok(r.http === 400 && /doesn't need approval/.test(r.error), "approving an event that needs none is refused", r);
reset();
r = await approve(H);
ok(r.http === 404, "approving with no event: not found", r);

// ===== events started from the upcoming list =====
const etH = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
const at = (days, hour) => { let m = Math.floor((Date.now() + days * 864e5) / 1800e3) * 1800e3; while (etH(m) !== 0 || new Date(m).getUTCMinutes() !== 0) m -= 1800e3; return new Date(m + hour * 3600e3).toISOString(); };
for (const [who, want, label] of [[M, 1, "member"], [H, 0, "Head"]]) {
  reset();
  const up = await call(who, "POST", "/api/admin/upcoming", { title: "Friday Cup", summary: "3v3", startsAt: at(3, 20), signupsOpenAt: at(1, 18), signupCloseAt: at(3, 19) });
  r = await call(who, "POST", `/api/admin/upcoming/${up.id}/start`);
  ok(r.http === 200 && row()?.needs_approval === want, `upcoming event started by a ${label}: ${want ? "needs" : "no"} approval`, [up, r, row()]);
  if (want) ok(/approve/i.test(r.note ?? ""), "…and the member is told so", r);
}

reset();
sql(`DELETE FROM admins WHERE discord_id IN ('${HEAD}', '${MEM}')`);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
