// The three staff roles: Admin (the whole site), Events Committee Head (everything about events and committee members),
// Events Committee Member (hosts events). Checks what each may and may not do, and the staff-management safeguards.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "u" + id.slice(-3), exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); return { ...j, status: r.status }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const is = async (who, method, p, body, want, msg) => { const x = await call(who, method, p, body); ok(want === "allowed" ? x.status !== 403 && x.status !== 401 : x.status === want, msg, x); return x; };

const ADMIN = "998000000000000001", ADMIN2 = "998000000000000013", HEAD = "998000000000000011", HEAD2 = "998000000000000014";
const MEM = "998000000000000012", MEM2 = "998000000000000015", NEW = "998000000000000016";
const A = mint(ADMIN), A2 = mint(ADMIN2), H = mint(HEAD), M = mint(MEM);
const roleOf = (id) => sql(`SELECT role FROM admins WHERE discord_id = '${id}'`)[0]?.role ?? null;
sql(`DELETE FROM admins WHERE discord_id != '${ADMIN}'; UPDATE admins SET role = 'admin', protected = 1, paused_at = NULL WHERE discord_id = '${ADMIN}';
  INSERT INTO admins (discord_id, label, role) VALUES ('${ADMIN2}','second admin','admin'), ('${HEAD}','head','head'), ('${HEAD2}','head two','head'), ('${MEM}','member','member'), ('${MEM2}','member two','member')`);
const settings = await call(A, "GET", "/api/admin/settings");

// ===== who is who =====
ok((await call(A, "GET", "/api/me")).role === "admin" && (await call(H, "GET", "/api/me")).role === "head" && (await call(M, "GET", "/api/me")).role === "member", "/api/me reports admin, head and member");
ok(Array.isArray((await call(H, "GET", "/api/me")).online?.names), "Head: sees who is online by name");
ok(!(await call(M, "GET", "/api/me")).online?.names, "Member: sees only the online count");
ok(sql("SELECT sql FROM sqlite_master WHERE name = 'admins'")[0].sql.includes("'admin'"), "the role column accepts admin");

// ===== the site itself: Admin only =====
await is(H, "PUT", "/api/admin/settings", { maintenance: { on: true, message: "x" } }, 403, "Head: can't turn on maintenance mode");
ok(!sql("SELECT maintenance_on m FROM settings")[0].m, "…and it stays off");
await is(H, "PUT", "/api/admin/settings", { sheetId: settings.sheetId }, 403, "Head: can't change the Contracts sheet");
await is(H, "PUT", "/api/admin/settings", { tierOrder: settings.tierOrder }, 403, "Head: can't change the tier order");
{ const m = await is(M, "PUT", "/api/admin/settings", { tierOrder: settings.tierOrder }, 403, "Member: can't change the tier order");
  ok(m.error === "Only an Admin can do that.", "…and is told only an Admin can", m); }
let r = await call(A, "PUT", "/api/admin/settings", { tierOrder: settings.tierOrder });
ok(r.status === 200 && JSON.stringify(r.tierOrder) === JSON.stringify(settings.tierOrder), "Admin: can save site settings", r);
await is(H, "GET", "/api/admin/settings", null, 200, "Head: can still read the settings (tier names, divisions)");

// ===== everything about events: Head and Admin =====
for (const [who, name] of [[H, "Head"], [A, "Admin"]]) {
  await is(who, "GET", "/api/admin/overrides", null, 200, `${name}: reads MMR overrides`);
  await is(who, "PUT", "/api/admin/overrides", {}, "allowed", `${name}: may set MMR overrides`);
  await is(who, "GET", "/api/admin/links", null, 200, `${name}: reads identity links`);
  await is(who, "POST", "/api/admin/links", {}, "allowed", `${name}: may link accounts`);
  await is(who, "PUT", "/api/admin/points", {}, "allowed", `${name}: may change leaderboard points`);
  await is(who, "POST", "/api/admin/seasons", {}, "allowed", `${name}: may change seasons`);
  await is(who, "PUT", "/api/admin/upcoming/settings", {}, "allowed", `${name}: may change announcement settings`);
  await is(who, "GET", "/api/admin/audit", null, 200, `${name}: reads the audit log`);
}
for (const [m, p] of [["GET", "/api/admin/overrides"], ["GET", "/api/admin/links"], ["PUT", "/api/admin/points"], ["POST", "/api/admin/seasons"], ["PUT", "/api/admin/upcoming/settings"], ["GET", "/api/admin/audit"]])
  await is(M, m, p, m === "GET" ? null : {}, 403, `Member: ${m} ${p} refused`);

// ===== the audit log: Heads read it, only Admins clear it =====
const before = (await call(A, "GET", "/api/admin/audit")).entries.length;
await is(H, "DELETE", "/api/admin/audit", null, 403, "Head: can't clear the audit log");
ok((await call(A, "GET", "/api/admin/audit")).entries.length === before && before > 0, "…the log is untouched");

// ===== staff management: Heads manage committee members only =====
r = await call(H, "POST", "/api/admin/admins", { discordId: NEW, label: "new", role: "member" });
ok(r.ok && roleOf(NEW) === "member", "Head: adds a committee member", r);
const log = (await call(H, "GET", "/api/admin/audit")).entries[0];
ok(log.action === "Added or changed staff" && log.role === "head" && log.detail === `${NEW} as Events Committee Member`, "…recorded in the audit log with the Head's role", log);
ok((await call(H, "POST", "/api/admin/admins", { discordId: NEW, label: "renamed", role: "member" })).ok, "Head: relabels a committee member");
await is(H, "POST", "/api/admin/admins", { discordId: NEW, role: "head" }, 403, "Head: can't promote a member to Head");
await is(H, "POST", "/api/admin/admins", { discordId: NEW, role: "admin" }, 403, "Head: can't promote a member to Admin");
await is(H, "POST", "/api/admin/admins", { discordId: "998000000000000017", role: "head" }, 403, "Head: can't add a new Head");
ok(roleOf("998000000000000017") === null && roleOf(NEW) === "member", "…nothing changed");
await is(H, "POST", "/api/admin/admins", { discordId: HEAD2, role: "member" }, 403, "Head: can't demote another Head");
await is(H, "POST", "/api/admin/admins", { discordId: HEAD2, label: "x", role: "head" }, 403, "Head: can't edit another Head");
await is(H, "POST", "/api/admin/admins", { discordId: ADMIN2, role: "member" }, 403, "Head: can't demote an Admin");
await is(H, "POST", "/api/admin/admins", { discordId: HEAD, role: "admin" }, 403, "Head: can't promote themselves");
await is(H, "DELETE", `/api/admin/admins/${HEAD2}`, null, 403, "Head: can't remove another Head");
await is(H, "DELETE", `/api/admin/admins/${ADMIN2}`, null, 403, "Head: can't remove an Admin");
ok(roleOf(HEAD2) === "head" && roleOf(ADMIN2) === "admin" && roleOf(HEAD) === "head", "…every role unchanged");
// paused staff: a Head restores a member, not a Head
sql(`UPDATE admins SET paused_at = datetime('now') WHERE discord_id IN ('${MEM2}', '${HEAD2}')`);
await is(H, "POST", `/api/admin/admins/${HEAD2}/restore`, null, 403, "Head: can't restore a paused Head");
await is(H, "POST", `/api/admin/admins/${MEM2}/restore`, null, 200, "Head: restores a paused member");
await is(A, "POST", `/api/admin/admins/${HEAD2}/restore`, null, 200, "Admin: restores a paused Head");
ok(sql(`SELECT COUNT(*) n FROM admins WHERE paused_at IS NOT NULL`)[0].n === 0, "…both restored");
ok((await call(H, "DELETE", `/api/admin/admins/${NEW}`)).ok && roleOf(NEW) === null, "Head: removes a committee member");
await is(M, "POST", "/api/admin/admins", { discordId: NEW, role: "member" }, 403, "Member: can't add staff");

// ===== Admins manage everyone =====
await is(A, "POST", "/api/admin/admins", { discordId: NEW, role: "boss" }, 400, "an unknown role is refused");
ok(roleOf(NEW) === null, "…and nobody is added");
for (const role of ["member", "head", "admin", "member"]) {
  r = await call(A, "POST", "/api/admin/admins", { discordId: NEW, role });
  ok(r.ok && roleOf(NEW) === role, `Admin: sets a role to ${role}`, r);
}
ok((await call(A, "GET", "/api/admin/audit")).entries[0].detail === `${NEW} as Events Committee Member`, "the audit line names the role");
ok((await call(A, "DELETE", `/api/admin/admins/${NEW}`)).ok, "Admin: removes staff");
// nobody changes their own role
await is(A2, "POST", "/api/admin/admins", { discordId: ADMIN2, role: "member" }, 400, "Admin: can't change their own role");
await is(A2, "POST", "/api/admin/admins", { discordId: ADMIN2, label: "renamed admin", role: "admin" }, 200, "…but can relabel themselves");
await is(H, "POST", "/api/admin/admins", { discordId: HEAD, role: "member" }, 403, "Head: can't change their own role");
// protected accounts
await is(A2, "POST", "/api/admin/admins", { discordId: ADMIN, role: "head" }, 400, "a protected Admin can't be demoted");
await is(A2, "DELETE", `/api/admin/admins/${ADMIN}`, null, 400, "a protected Admin can't be removed");
// nobody removes themselves
r = await call(A2, "DELETE", `/api/admin/admins/${ADMIN2}`);
ok(r.status === 400 && /yourself/.test(r.error) && roleOf(ADMIN2) === "admin", "an Admin can't remove themselves", r);
// two Admins demoting or removing each other at the same moment: one wins, an active Admin always remains
for (const [label, act] of [["demote", (who, id) => call(who, "POST", "/api/admin/admins", { discordId: id, role: "head" })], ["remove", (who, id) => call(who, "DELETE", `/api/admin/admins/${id}`)]]) {
  const X = "998000000000000018", Y = "998000000000000019";
  sql(`UPDATE admins SET paused_at = datetime('now') WHERE role = 'admin'; INSERT OR REPLACE INTO admins (discord_id, label, role) VALUES ('${X}','x','admin'), ('${Y}','y','admin')`);
  const res = await Promise.all([act(mint(X), Y), act(mint(Y), X)]);
  const left = sql("SELECT COUNT(*) n FROM admins WHERE role = 'admin' AND paused_at IS NULL")[0].n;
  ok(left === 1 && res.filter((x) => x.ok).length === 1 && res.some((x) => x.status === 400 || x.status === 403), `two Admins ${label} each other at once: exactly one succeeds, an Admin is left`, { left, res });
  sql(`DELETE FROM admins WHERE discord_id IN ('${X}','${Y}'); UPDATE admins SET paused_at = NULL WHERE role = 'admin'`);
}
// the last active Admin
sql(`UPDATE admins SET paused_at = datetime('now') WHERE discord_id = '${ADMIN}'`);
r = await call(A2, "POST", "/api/admin/admins", { discordId: ADMIN2, role: "admin", label: "still here" });
ok(r.ok && roleOf(ADMIN2) === "admin", "the last active Admin can still relabel themselves", r);
sql(`UPDATE admins SET paused_at = NULL WHERE discord_id = '${ADMIN}'`);
ok((await call(A, "POST", "/api/admin/admins", { discordId: ADMIN2, role: "head" })).ok && roleOf(ADMIN2) === "head", "with two Admins, one can be demoted");
ok((await call(mint(ADMIN2), "PUT", "/api/admin/settings", { tierOrder: settings.tierOrder })).status === 403, "…and loses the site settings at once");

// ===== the Admin page lists Admins first =====
const list = (await call(H, "GET", "/api/admin/admins")).admins.map((a) => a.role);
ok(list.join() === [...list].sort((x, y) => ["admin", "head", "member"].indexOf(x) - ["admin", "head", "member"].indexOf(y)).join(), "Team list: Admins, then Heads, then members", list);

sql(`DELETE FROM admins WHERE discord_id != '${ADMIN}'`);
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
