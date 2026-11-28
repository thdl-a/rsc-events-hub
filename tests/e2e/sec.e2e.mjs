// Security fixes: committee members can't change their own team in review / late adds; security headers.
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { ...(await r.json().catch(() => ({}))), http: r.status }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '997%' OR rsc_id LIKE 'TEST%'; DELETE FROM admins WHERE discord_id LIKE '997%'");
const H = mint("998000000000000001");
const MEMID = "997000000000000001", M = mint(MEMID); // the member plays as TEST001
const blocked = (r) => r.http === 403 && /can't change your own team/.test(r.error ?? "");

reset();
await call(H, "POST", "/api/admin/tournament", { name: "Sec", test: true });
await call(H, "PUT", "/api/admin/tournament", { config: { teamSize: 3, signupType: "solo", startTime: new Date(Date.now() + 30 * 3600e3).toISOString(), signupClose: new Date(Date.now() + 29 * 3600e3).toISOString() } });
await call(H, "POST", "/api/admin/tournament/status", { status: "signups_open" });
await call(H, "POST", "/api/admin/test/players", { count: 13 });
sql(`INSERT INTO admins (discord_id, label, role) VALUES ('${MEMID}', 'member', 'member')`);
ok(sql(`SELECT rsc_id FROM links WHERE discord_id = '${MEMID}'`)[0]?.rsc_id === "TEST001", "precondition: the member is linked to TEST001");
await call(H, "POST", "/api/admin/tournament/status", { status: "signups_closed" });

// Late adds
sql("DELETE FROM signups WHERE rsc_id IN ('TEST001', 'TEST012', 'TEST013')");
ok(blocked(await call(M, "POST", "/api/admin/tournament/signups", { rscId: "test001" })), "member can't late-add themselves (any case)");
ok(blocked(await call(M, "POST", "/api/admin/tournament/teams", { name: "Mine", members: ["TEST001", "TEST002", "TEST003"] })), "member can't late-add a team with themselves on it");
ok((await call(H, "POST", "/api/admin/tournament/signups", { rscId: "TEST001" })).http === 200, "a head can add them");
{ const r = await call(M, "POST", "/api/admin/tournament/signups", { rscId: "TEST013" }); ok(r.http === 200, "member can still late-add someone else", r); }

await call(H, "POST", "/api/admin/tournament/status", { status: "team_review" });
let v = await call(H, "GET", "/api/tournament");
const mine = v.teams.find((t) => t.members.some((m) => m.rscId === "TEST001"));
const others = v.teams.filter((t) => t !== mine);
ok(mine && others.length >= 2, "precondition: member on a team, two other teams", v.teams?.length);
const mate = mine.members.find((m) => m.rscId !== "TEST001").rscId;
const o1 = others[0].members[0].rscId, o2 = others[1].members[0].rscId;

ok(blocked(await call(M, "POST", "/api/admin/review/swap", { a: "TEST001", b: o1 })), "can't swap themselves");
ok(blocked(await call(M, "POST", "/api/admin/review/swap", { a: mate, b: o1 })), "can't swap a teammate out");
ok(blocked(await call(M, "POST", "/api/admin/review/swap", { a: o1, b: mate })), "…in either order");
ok(blocked(await call(M, "POST", "/api/admin/review/bench", { rscId: mate })), "can't bench a teammate");
ok(blocked(await call(M, "POST", "/api/admin/review/bench", { rscId: "TEST001" })), "can't bench themselves");
ok(blocked(await call(M, "POST", "/api/admin/review/place", { rscId: o1, teamId: mine.id })), "can't place someone on their team");
ok(blocked(await call(M, "DELETE", `/api/admin/review/teams/${mine.id}`)), "can't drop their own team");
ok((await call(M, "POST", "/api/admin/review/swap", { a: o1, b: o2 })).http === 200, "can swap between two other teams");
ok((await call(M, "POST", "/api/admin/review/bench", { rscId: o1 })).http === 200, "can bench someone on another team");
ok((await call(M, "POST", "/api/admin/review/fix", {})).http === 200, "whole-event rebalance stays allowed");
ok((await call(H, "POST", "/api/admin/review/bench", { rscId: mate })).http === 200, "a head can change the member's team");
v = await call(H, "GET", "/api/tournament");
ok(v.teams.some((t) => t.id === mine.id), "the member's team still exists");

// A staff member who isn't playing is unaffected.
sql(`DELETE FROM links WHERE discord_id = '${MEMID}'`);
ok((await call(M, "POST", "/api/admin/review/bench", { rscId: "TEST001" })).http === 200, "a member who isn't playing can change any team");

// Headers
const page = await fetch(B + "/");
ok(page.headers.get("x-frame-options") === "DENY" && /frame-ancestors 'none'/.test(page.headers.get("content-security-policy") ?? "") && page.headers.get("x-content-type-options") === "nosniff", "pages send anti-framing, CSP and nosniff headers");
const apiRes = await fetch(B + "/api/tournament");
ok(apiRes.headers.get("x-content-type-options") === "nosniff", "API responses send nosniff");
ok((await fetch(B + "/_headers")).status === 404, "the _headers file itself isn't served");
const bad = await fetch(B + "/api/admin/tournament/status", { method: "POST", headers: { Cookie: H, "Content-Type": "application/json" }, body: "{}" });
ok(bad.status === 403, "a POST without our Origin is refused (CSRF)");
const forged = await fetch(B + "/api/admin/settings", { headers: { Cookie: H.replace(/(.{8})(.)(.{8})$/, (m, a, c, b) => a + (c === "A" ? "B" : "A") + b) } });
ok(forged.status === 401, "a tampered session cookie is rejected", forged.status);

reset();
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
