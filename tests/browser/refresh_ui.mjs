import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
import puppeteer from "puppeteer-core";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString())[0].results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const A = mint("998000000000000001");
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Yesterday 3-6 PM Eastern (EST = UTC-5), in order.
const y = new Date(Date.now() - 86400e3); const day = (h) => new Date(Date.UTC(y.getUTCFullYear(), y.getUTCMonth(), y.getUTCDate(), h + 5)).toISOString();
await call(A, "POST", "/api/admin/tournament", { name: "Refresh" });
let put = await call(A, "PUT", "/api/admin/tournament", { config: { signupClose: day(15), startTime: day(18) } });
ok(put.ok, "past dates saved", put);
const refused = await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
ok(refused.status === 400 && /close time has passed/.test(refused.error), "can't open signups once the close time has passed", refused);
// Signups close on their own: close time a few seconds from now, start tomorrow.
put = await call(A, "PUT", "/api/admin/tournament", { config: { signupClose: new Date(Date.now() + 5000).toISOString(), startTime: day(66) } }); // 6 PM ET tomorrow (day(42) is today and fails after 6 PM ET)
ok(put.ok && (await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" })).ok, "signups open, closing in 5 seconds", put);

const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const pg = await br.newPage(); await pg.setViewport({ width: 1300, height: 900 });
await pg.evaluateOnNewDocument(() => { const si = window.setInterval; window.setInterval = (f, ms, ...a) => si(f, ms === 10000 ? 100 : ms, ...a); const rn = Date.now.bind(Date), t0 = rn(); Date.now = () => t0 + (rn() - t0) * 600; });
await pg.setCookie({ name: "session", value: A.split("=")[1], domain: "localhost", path: "/" });
await pg.goto(B + "/admin", { waitUntil: "load" }); await pg.waitForSelector(".steps");
const text = () => pg.evaluate(() => document.querySelector("main").innerText);
ok(/Close signups now/.test(await text()), "page shows signups open");
await wait(6500);
let t = await text();
ok(/Signups are closed. Players can still withdraw/.test(t) && !/Close signups now/.test(t) && /Start team review/.test(t), "signups closed on their own at the close time, and the page refreshed itself", t.slice(0, 400));
ok((await call(A, "GET", "/api/tournament")).status === "signups_closed", "server status is signups closed");
// Start time passed while signups are closed: a nudge to start team review (a change made elsewhere appears without a reload).
await call(A, "PUT", "/api/admin/tournament", { config: { signupClose: day(17), startTime: day(18) } });
await wait(1500);
ok(/start time has passed. Click Start team review/.test(await text()), "banner: start time passed, start team review");
// Typing holds the refresh.
await call(A, "POST", "/api/admin/tournament/status", { status: "team_review" });
await pg.evaluate(() => { const i = document.createElement("input"); i.id = "probe"; i.value = "half typed"; document.querySelector("main").appendChild(i); });
await wait(1200);
ok(await pg.evaluate(() => !!document.getElementById("probe")), "a typed value holds the refresh");
await pg.evaluate(() => document.getElementById("probe").remove());
await wait(1200);
ok(/start time has passed/.test(await text()), "…and it refreshes once cleared (banner: start time passed)");
await br.close();
await call(A, "POST", "/api/admin/tournament/status", { status: "signups_closed" }).catch(() => {});
sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM tournament");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
