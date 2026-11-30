// Browser: late-add box, "Rebalance affected teams only" banner, live "remove team", player status with no check-in.
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import crypto from "node:crypto"; import puppeteer from "puppeteer-core";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "Tester", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const A = mint("998000000000000001");
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { Cookie: "session=" + tok, Origin: B, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { ...(await r.json().catch(() => ({}))), http: r.status }; };
const api = (m, p, b) => call(A, m, p, b);
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 300)}`); if (!c) fails++; };
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '997%' OR rsc_id LIKE 'TEST%'");
const asPlayers = (on) => sql(`UPDATE tournament SET config = json_set(config, '$.test', json('${on ? "false" : "true"}'))`);
reset();
await api("POST", "/api/admin/tournament", { name: "Late UI", test: true });
await api("PUT", "/api/admin/tournament", { config: { teamSize: 3, signupType: "solo", startTime: new Date(Date.now() + 30 * 3600e3).toISOString(), signupClose: new Date(Date.now() + 29 * 3600e3).toISOString() } });
await api("POST", "/api/admin/tournament/status", { status: "signups_open" });
await api("POST", "/api/admin/test/players", { count: 13 });
sql("DELETE FROM signups WHERE rsc_id = 'TEST013'");
await api("POST", "/api/admin/tournament/status", { status: "signups_closed" });

const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const page = async (tok, path, w = 1300) => {
  const ctx = tok === A ? br.defaultBrowserContext() : await br.createBrowserContext(); // separate cookie jar per person
  const pg = await ctx.newPage(); await pg.setViewport({ width: w, height: 1000 });
  pg.on("pageerror", (e) => errs.push(e.message)); pg.on("dialog", (d) => d.accept());
  await pg.setCookie({ name: "session", value: tok, domain: "localhost", path: "/" });
  await pg.goto(B + path, { waitUntil: "networkidle0" });
  return pg;
};
const text = (pg) => pg.evaluate(() => document.querySelector("main").innerText);
const settle = () => new Promise((r) => setTimeout(r, 1200));

// signups closed: steps have no check-in, late-add box shown
let pg = await page(A, "/admin");
let t = await text(pg);
ok(!/Check-in/.test(t) && /Signups closed/.test(t) && /Start team review/.test(t), "steps: no check-in stage, next is Start team review", t.slice(0, 300));
ok(/Add a late player or team/.test(t) && /Signups are closed. Players can still withdraw/.test(t), "late-add box and the signups-closed note");
// a player who isn't signed up sees why, and is told to ask staff to add them by hand
asPlayers(true);
const np = await page(mint("997000000000000013"), "/", 420);
const ntxt = await np.evaluate(() => document.body.innerText);
ok(/Signups are closed/.test(ntxt) && /Contact an Events Committee member or an Admin in the RSC Discord to be added manually/.test(ntxt), "unsigned player: blocked reason plus the ask-staff notice", ntxt.slice(0, 400));
await np.screenshot({ path: `${OUT}/late-notice.png`, fullPage: true });
asPlayers(false);
await pg.type("#addRsc", "TEST013"); await pg.click("#addPlayer"); await settle();
ok((await api("GET", "/api/tournament")).players.some((p) => p.rscId === "TEST013"), "late player added from the box");
await pg.click('[data-status="team_review"]'); await settle();
// a player withdraws during review → banner + fix button
asPlayers(true);
const v = await api("GET", "/api/tournament");
const leaver = v.teams[0].members[0].rscId;
const pv = await page(mint("997000000000000" + leaver.slice(4)), "/", 420);
const ptxt = await pv.evaluate(() => document.body.innerText);
ok(/no check-in/.test(ptxt) && /Withdraw/.test(ptxt) && /any time before the bracket starts/.test(ptxt) && !/Check in/.test(ptxt), "player: no check-in, withdraw until the bracket starts", ptxt.slice(0, 500));
await pv.screenshot({ path: `${OUT}/late-player.png`, fullPage: true });
await call(mint("997000000000000" + leaver.slice(4)), "DELETE", "/api/tournament/signup");
asPlayers(false);
await pg.reload({ waitUntil: "networkidle0" });
t = await text(pg);
ok(/1 auto-balanced team lost a player/.test(t) && /Rebalance affected teams only/.test(t) && /Re-run all/.test(t), "review: banner + both rebalance buttons", t.slice(0, 600));
await pg.screenshot({ path: `${OUT}/late-review.png`, fullPage: true });
await pg.click('.banner [data-fix]'); await settle();
const v2 = await api("GET", "/api/tournament");
ok(v2.teams.length === 4 && v2.teams.every((x) => x.members.length === 3) && !v2.waitlist.length, "fix button fills the team", v2.teams.map((x) => x.members.length));
t = await text(pg);
ok(!/lost a player/.test(t), "banner gone once fixed");
// live: remove team
await api("POST", "/api/admin/tournament/status", { status: "live", formats: { [v2.brackets[0].id]: "single" } });
await pg.reload({ waitUntil: "networkidle0" });
ok(/remove team/.test(await text(pg)) && /A whole team not showing/.test(await text(pg)), "live: remove team buttons and note");
const victim = await pg.$eval("[data-outteam]", (b) => b.dataset.name);
await pg.click("[data-outteam]"); await settle();
t = await text(pg);
ok(/removed/.test(t) && /out/.test(await pg.evaluate(() => document.querySelector(".bracket, .bs")?.closest(".box")?.innerText ?? "")), "live: team shows removed in the list and 'out' in the bracket", victim);
await pg.screenshot({ path: `${OUT}/late-live.png`, fullPage: true });
ok(errs.length === 0, "no page errors", errs);
await br.close(); reset();
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
