// Speed work: the Server-Timing header, the copy of the Contracts sheet kept in D1 (requests never wait on Google once
// it exists), the background refresh when the copy is old, the Refresh button, and the per-request sharing of reads.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); const j = await r.json().catch(() => ({})); return { ...j, http: r.status, timing: r.headers.get("server-timing") ?? "" }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const A = mint("998000000000000001");
const reset = () => sql(["reports", "series", "team_members", "teams", "signups", "brackets", "team_leaves", "team_subs", "test_players", "lobbies", "tournament"].map((t) => `DELETE FROM ${t}`).join("; ") + "; DELETE FROM links WHERE discord_id LIKE '997%'");
reset(); // test players would stand in for an unreadable sheet
const { s: sheetId } = sql("SELECT contracts_sheet_id s FROM settings")[0];
const meta = (tab) => sql(`SELECT version, body, checked_at FROM sheet_cache WHERE k = '${tab}:${sheetId}'`)[0];
const parts = (tab) => sql(`SELECT k FROM sheet_cache WHERE k LIKE '${tab}:%#%' ORDER BY k`).map((r) => r.k);

// ===== Server-Timing =====
let r = await call(A, "GET", "/api/admin/settings");
ok(/total;dur=\d+/.test(r.timing) && /db;dur=\d+;desc="\d+ D1 queries"/.test(r.timing) && /other;dur=\d+/.test(r.timing), "every API answer has a Server-Timing header", r.timing);
ok(!(await fetch(B + "/favicon.svg")).headers.get("server-timing"), "static files don't");

// ===== the copy: made on the first read of a sheet =====
sql("DELETE FROM sheet_cache");
r = await call(A, "POST", "/api/admin/refresh");
ok(r.http === 200 && r.status?.ok !== false && !r.refreshError, "Refresh button reads Google and saves a copy", r);
const mms = meta("MMS"), con = meta("Contracts");
ok(mms && con && Number(mms.body) >= 1 && Number(con.body) >= 1, "MMS and Contracts copies saved, each in parts", { mms, con });
ok(parts("MMS").length === Number(mms.body) && parts("MMS").every((k) => k.includes(":" + mms.version + "#")), "parts match the version in the meta row");
ok(sql(`SELECT COUNT(*) n FROM sheet_cache WHERE k = 'season:${sheetId}'`)[0].n === 1, "season copy saved");
const status = (await call(A, "GET", "/api/admin/settings")).status;
ok(status.ok && status.mmsPlayers > 1000 && status.contractsPlayers > 100, "the sheet status reads the copy", status);

// ===== unchanged sheet: refreshing doesn't rewrite the copy =====
const before = parts("MMS"), t0 = mms.checked_at;
await wait(20);
await call(A, "POST", "/api/admin/refresh");
ok(JSON.stringify(parts("MMS")) === JSON.stringify(before) && meta("MMS").version === mms.version, "unchanged sheet: same version, parts not rewritten");
ok(meta("MMS").checked_at > t0, "…but the check time moves on");

// ===== changed sheet: a new version replaces the old parts =====
sql(`UPDATE sheet_cache SET version = 'old', body = '1' WHERE k = 'MMS:${sheetId}'; DELETE FROM sheet_cache WHERE k LIKE 'MMS:%#%'; INSERT INTO sheet_cache (k, body, version) VALUES ('MMS:${sheetId}:old#0', '[["RSCX","Stale Name",""]]', 'old')`);
await call(A, "POST", "/api/admin/refresh");
ok(meta("MMS").version === mms.version && !parts("MMS").some((k) => k.includes(":old#")), "a changed sheet replaces the copy and drops the old parts", parts("MMS"));

// ===== an old copy is used at once and refreshed in the background =====
sql(`UPDATE sheet_cache SET checked_at = 1 WHERE k IN ('MMS:${sheetId}', 'Contracts:${sheetId}'); UPDATE sheet_cache SET checked_at = 0 WHERE k = 'sync'`);
await wait(61000); // let each Worker instance's one-minute memory copy expire
const s1 = Date.now();
r = await call(A, "GET", "/api/admin/settings");
ok(r.http === 200 && r.status?.ok, "with a stale copy the request still answers from it", r.status);
ok(Date.now() - s1 < 3000, "…without waiting on Google", Date.now() - s1);
let refreshed = false;
for (let i = 0; i < 20 && !refreshed; i++) { await wait(500); refreshed = meta("MMS").checked_at > 1; }
ok(refreshed, "…and the copy is refreshed from Google in the background");
ok(sql("SELECT checked_at c FROM sheet_cache WHERE k = 'sync'")[0]?.c > 1, "the refresh took the lease (one refresh at a time)");

// ===== another sheet's copy is dropped =====
sql(`INSERT INTO sheet_cache (k, body, version, checked_at) VALUES ('MMS:someOtherSheetId', '0', 'x', 5)`);
await call(A, "POST", "/api/admin/refresh");
ok(sql("SELECT COUNT(*) n FROM sheet_cache WHERE k LIKE '%someOtherSheetId%'")[0].n === 0, "a previous sheet's copy is removed on refresh");

// ===== a bad sheet ID: reported, the old copy isn't touched =====
r = await call(A, "PUT", "/api/admin/settings", { sheetId: "x".repeat(44) });
ok(r.http === 200 && r.status?.ok === false, "a sheet ID Google can't read is reported", r.status);
ok(meta("MMS")?.version === mms.version, "…and the copy of the real sheet is kept");
r = await call(A, "PUT", "/api/admin/settings", { sheetId });
ok(r.http === 200 && r.status?.ok, "putting the real ID back works at once (copy still there)", r.status);

// ===== per-request sharing =====
r = await call(A, "GET", "/api/admin/admins");
const n = Number(r.timing.match(/(\d+) D1 queries/)[1]);
ok(n <= 3, "staff list: settings and role are each read once per request", { n, timing: r.timing });

reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
