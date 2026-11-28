// Browser: maintenance page for visitors, staff banner, Admin tab switch.
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import crypto from "node:crypto"; import puppeteer from "puppeteer-core";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "Tester", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 300)}`); if (!c) fails++; };
sql("UPDATE settings SET maintenance_on = 0, maintenance_message = NULL");
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const open = async (tok, path, w = 1200) => {
  const ctx = await br.createBrowserContext(); const pg = await ctx.newPage(); await pg.setViewport({ width: w, height: 900 });
  pg.on("pageerror", (e) => errs.push(e.message)); pg.on("dialog", (d) => d.accept());
  if (tok) await pg.setCookie({ name: "session", value: tok, domain: "localhost", path: "/" });
  await pg.goto(B + path, { waitUntil: "networkidle0" }); return pg;
};
const body = (pg) => pg.evaluate(() => document.body.innerText);
const settle = () => new Promise((r) => setTimeout(r, 1200));
// Wait until the page text matches (up to 10s) so a busy machine can't make the test flaky.
const until = async (pg, re, neg) => { for (let i = 0; i < 40; i++) { const x = await body(pg); if (re.test(x) && !(neg && neg.test(x))) return; await new Promise((r) => setTimeout(r, 250)); } };

const head = await open(mint("998000000000000001"), "/admin");
await head.click('[data-tab="season"]'); await settle();
let t = await body(head);
ok(/Maintenance mode/.test(t) && /Off\. The site is open to everyone/.test(t) && /Turn on maintenance/.test(t), "Admin tab: maintenance box, off", t.slice(0, 300));
await head.type("#maintMsg", "Back in about 15 minutes");
await head.click("#maintToggle"); await settle(); await until(head, /Maintenance mode is on: only staff/);
t = await body(head);
ok(/Turn off maintenance/.test(t) && /On\. Only staff can use the site/.test(t) && /Maintenance mode is on: only staff/.test(t), "turned on: box and staff banner show", t.slice(0, 300));
await head.screenshot({ path: `${OUT}/maint-season.png`, fullPage: true });

const anon = await open(null, "/", 420);
t = await body(anon);
ok(/Down for maintenance/.test(t) && /Back in about 15 minutes/.test(t) && /Staff sign in/.test(t), "visitor: maintenance page with message and staff sign-in", t.slice(0, 300));
await anon.screenshot({ path: `${OUT}/maint-visitor.png`, fullPage: true });
const stats = await open(null, "/stats"); t = await body(stats);
ok(/Down for maintenance/.test(t), "stats page shows it too");
const player = await open(mint("996000000000000002"), "/");
t = await body(player);
ok(/Down for maintenance/.test(t) && !/Staff sign in/.test(t), "signed-in player: maintenance page, no staff sign-in button", t.slice(0, 300));
const staff = await open(mint("998000000000000001"), "/");
t = await body(staff);
ok(!/Down for maintenance/.test(t) && /Maintenance mode is on/.test(t), "staff on the public page: works, with a banner", t.slice(0, 200));

await head.click("#maintToggle"); await settle(); await until(head, /Off\. The site is open to everyone/, /Maintenance mode is on/);
t = await body(head);
ok(/Off\. The site is open to everyone/.test(t) && !/Maintenance mode is on/.test(t), "turned off: box and banner gone", t.slice(0, 300));
await anon.reload({ waitUntil: "networkidle0" });
ok(!/Down for maintenance/.test(await body(anon)), "visitor is back in");
ok(errs.length === 0, "no page errors", errs);
await br.close(); sql("UPDATE settings SET maintenance_on = 0, maintenance_message = NULL");
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
