import { execFileSync } from "node:child_process";
import fs from "node:fs"; import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, redirect: "manual", headers: { ...(who ? { Cookie: who } : {}), Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); return { ...j, http: r.status, retry: r.headers.get("Retry-After") }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const HEAD = mint("998000000000000001"), MEM = mint("996000000000000001"), PLAYER = mint("996000000000000002");
sql("DELETE FROM admins WHERE discord_id = '996000000000000001'; INSERT INTO admins (discord_id, label, role) VALUES ('996000000000000001','m','member'); UPDATE settings SET maintenance_on = 0, maintenance_message = NULL");
const DEF = /down for maintenance/i;

ok((await call(null, "GET", "/api/tournament")).http === 200, "off by default: public API works");
let r = await call(MEM, "PUT", "/api/admin/settings", { maintenance: { on: true } });
ok(r.http === 403, "a committee member can't turn it on", r);
ok(sql("SELECT maintenance_on m FROM settings")[0].m === 0, "…and it stayed off");

r = await call(HEAD, "PUT", "/api/admin/settings", { maintenance: { on: true, message: "  Back in 15 minutes  " } });
ok(r.http === 200 && r.maintenance?.on === true, "head turns it on", r);
r = await call(HEAD, "GET", "/api/admin/settings");
ok(r.maintenance?.on === true && r.maintenance.message === "Back in 15 minutes", "settings show it on, message trimmed", r.maintenance);

let a = await call(null, "GET", "/api/tournament");
ok(a.http === 503 && a.gate === "maintenance" && a.error === "Back in 15 minutes" && a.retry === "300", "signed out: API answers 503 with the message and Retry-After", a);
a = await call(null, "GET", "/api/me");
ok(a.http === 200 && a.gate === "maintenance" && a.message === "Back in 15 minutes" && a.loggedIn === false && !a.isAdmin, "signed out: /api/me says maintenance", a);
a = await call(PLAYER, "GET", "/api/tournament");
ok(a.http === 503 && a.gate === "maintenance", "signed-in non-staff: 503", a);
a = await call(PLAYER, "GET", "/api/me");
ok(a.gate === "maintenance" && a.loggedIn === true && !a.isAdmin, "signed-in non-staff: /api/me says maintenance", a);
ok((await call(PLAYER, "POST", "/api/tournament/signup")).http === 503, "player can't sign up");
ok((await call(PLAYER, "GET", "/api/stats/meta")).http === 503, "stats are closed too");
ok((await call(PLAYER, "GET", "/api/admin/settings")).http === 503, "non-staff can't reach admin API");

a = await call(MEM, "GET", "/api/tournament");
ok(a.http === 200, "staff member still gets through", a);
a = await call(MEM, "GET", "/api/me");
ok(a.maintenance === true && a.isAdmin === true && a.gate === "ok", "staff /api/me flags maintenance", a);
a = await call(HEAD, "GET", "/api/me");
ok(a.maintenance === true && a.role === "admin", "admin /api/me flags maintenance", a);

const login = await fetch(B + "/auth/login", { redirect: "manual" });
ok(login.status === 302, "sign-in still works during maintenance", login.status);
const page = await fetch(B + "/");
ok(page.status === 200, "the page itself still loads (it shows the maintenance screen)");

r = await call(HEAD, "PUT", "/api/admin/settings", { maintenance: { on: true, message: "" } });
a = await call(null, "GET", "/api/me");
ok(DEF.test(a.message), "blank message falls back to the default", a);
r = await call(HEAD, "PUT", "/api/admin/settings", { maintenance: { on: true, message: "x".repeat(500) } });
ok(sql("SELECT length(maintenance_message) n FROM settings")[0].n === 300, "message capped at 300 characters");

r = await call(HEAD, "PUT", "/api/admin/settings", { maintenance: { on: false } });
ok(r.http === 200 && r.maintenance?.on === false, "head turns it off", r);
ok((await call(null, "GET", "/api/tournament")).http === 200 && (await call(PLAYER, "GET", "/api/me")).gate === "ok", "everyone is back");
a = await call(HEAD, "GET", "/api/me");
ok(a.maintenance === undefined, "no maintenance flag once off", a);
const log = (await call(HEAD, "GET", "/api/admin/audit")).entries ?? [];
ok(log.some((e) => e.action === "Turned maintenance mode on") && log.some((e) => e.action === "Turned maintenance mode off"), "audit log records on and off", log.slice(0, 4));
sql("DELETE FROM admins WHERE discord_id = '996000000000000001'; UPDATE settings SET maintenance_on = 0, maintenance_message = NULL");
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
