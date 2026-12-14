// Browser: tier headings on the signed-up list, the final standings box at the top of a finished event, the "Last updated · Refresh" bar,
// the modmail link, and the Players tab (RSC ID column on the left, one search box for both lists).
import { execFileSync } from "node:child_process";
import fs from "node:fs"; import crypto from "node:crypto"; import puppeteer from "puppeteer-core";
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.log("FAIL crashed: " + String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ")); process.exit(1); });
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "Tester", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const A = mint("998000000000000001");
const call = async (tok, m, p, b) => { const r = await fetch(B + p, { method: m, headers: { Cookie: "session=" + tok, Origin: B, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
const api = (m, p, b) => call(A, m, p, b);
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament");
const ET = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
let start = Date.now() + 26 * 3600e3; while (ET(start) < 12 || ET(start) > 22) start += 3600e3;
const D = { startTime: new Date(start).toISOString(), signupClose: new Date(start - 30 * 60e3).toISOString() };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const page = async (path, w = 1300, pre) => {
  const pg = await br.newPage(); await pg.setViewport({ width: w, height: 1000 });
  pg.on("pageerror", (e) => errs.push(path + ": " + e.message)); pg.on("dialog", (d) => d.accept());
  if (pre) await pg.evaluateOnNewDocument(pre);
  await pg.setCookie({ name: "session", value: A, domain: "localhost", path: "/" });
  await pg.goto(B + path, { waitUntil: "networkidle0" });
  return pg;
};
const text = (pg) => pg.evaluate(() => document.body.innerText);

// ===== signed-up list grouped by tier, highest first =====
reset();
await api("POST", "/api/admin/tournament", { name: "Tier headings", test: true });
await api("PUT", "/api/admin/tournament", { config: { ...D, teamSize: 3, signupType: "solo" } });
await api("POST", "/api/admin/tournament/status", { status: "signups_open" });
await api("POST", "/api/admin/test/players", { count: 30 });
const order = (await api("GET", "/api/admin/settings")).tierOrder;
let pg = await page("/");
const heads = await pg.$$eval(".box h3", (h) => h.map((x) => x.innerText));
const idx = heads.findIndex((h) => /^Signed up/.test(h));
ok(idx >= 0, "home page has the Signed up box", heads);
const tierHeads = await pg.evaluate(() => {
  const box = [...document.querySelectorAll(".box")].find((b) => /^Signed up/.test(b.querySelector("h3")?.innerText ?? ""));
  return [...box.querySelectorAll(":scope > div > b")].map((b) => b.innerText);
});
const rk = (t) => order.findIndex((x) => x.toLowerCase() === t.toLowerCase());
ok(tierHeads.length >= 2 && tierHeads.every((t, i) => i === 0 || rk(tierHeads[i - 1]) < rk(t)), "signed-up list: a heading per tier, highest first", [tierHeads, order]);
ok(await pg.evaluate(() => !!document.querySelector("#refreshBar:not([hidden]) #updatedAt")), "refresh bar is shown on the home page");
ok(/^Updated \d{1,2}:\d{2}/.test(await pg.$eval("#updatedAt", (e) => e.textContent)), "bar shows a last-updated time", await pg.$eval("#updatedAt", (e) => e.textContent));
const first = await pg.$eval("#updatedAt", (e) => e.textContent);
await wait(1100);
await pg.click("#refreshBtn"); await wait(1200);
const second = await pg.$eval("#updatedAt", (e) => e.textContent);
ok(second !== first && await pg.$eval("#refreshBtn", (b) => !b.disabled && /Refresh/.test(b.textContent)), "pressing Refresh reloads and updates the time", [first, second]);
const barBox = await pg.$eval("#refreshBar", (e) => { const r = e.getBoundingClientRect(); return { top: r.top, h: r.height }; });
const mainTop = await pg.$eval("main", (e) => e.getBoundingClientRect().top);
ok(barBox.top < mainTop && barBox.h > 0, "the bar sits above the page content", [barBox, mainTop]);
const modmail = await pg.$eval("footer a", (a) => ({ href: a.href, text: a.textContent, target: a.target }));
ok(modmail.href === "https://discord.com/users/1489437974008565840" && modmail.text === "Message the modmail bot" && modmail.target === "_blank", "footer: modmail links to the bot", modmail);
ok(await pg.$eval("footer a", (a) => a.dataset.app) === "discord://-/users/1489437974008565840", "footer: the link also carries the discord:// app address");
// Desktop: nothing takes over, so after a moment the web page opens in a new tab.
const opened = [];
br.on("targetcreated", (t) => opened.push(t.url()));
await pg.click("footer a"); await wait(2200);
ok(opened.some((u) => u.startsWith("https://discord.com/users/1489437974008565840")) && pg.url().startsWith(B), "no app answers: the web profile opens in a new tab and this page stays", [opened, pg.url()]);
// Close the tab it opened and come back to this one (a backgrounded page stalls the next click).
for (const p of await br.pages()) if (/discord\.com/.test(p.url())) await p.close().catch(() => {});
await pg.bringToFront(); await wait(300);
// The app took over (this window lost focus): no web tab.
opened.length = 0;
await pg.click("footer a"); await wait(300);
await pg.evaluate(() => window.dispatchEvent(new Event("blur"))); await wait(2200);
ok(!opened.some((u) => u.includes("discord.com")), "app took over (window blurred): no web tab is opened", opened);
// Ctrl/Cmd-click keeps the normal link behaviour.
for (const p of await br.pages()) if (/discord\.com/.test(p.url())) await p.close().catch(() => {});
await pg.bringToFront(); await wait(300);
opened.length = 0;
await pg.keyboard.down("Control"); await pg.click("footer a"); await pg.keyboard.up("Control"); await wait(2200);
ok(opened.filter((u) => u.includes("discord.com")).length <= 1 && pg.url().startsWith(B), "ctrl-click is left alone", opened);
for (const p of await br.pages()) if (/discord\.com/.test(p.url())) await p.close().catch(() => {});
await pg.bringToFront();
br.removeAllListeners("targetcreated");
// A phone keeps the plain link (it already opens the app).
const ph = await br.newPage(); await ph.setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148");
await ph.setCookie({ name: "session", value: A, domain: "localhost", path: "/" }); await ph.goto(B + "/", { waitUntil: "networkidle0" });
const intercepted = (page) => page.evaluate(() => { const ev = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }); document.querySelector("footer a").dispatchEvent(ev); return ev.defaultPrevented; });
ok(await intercepted(ph) === false, "phone: the plain link is left alone (it already opens the app)");
ok(await intercepted(pg) === true, "desktop: the click is handled by the app-first script");
await ph.close();
await pg.screenshot({ path: `${OUT}/lists-home.png`, fullPage: true });
await pg.close();
reset();

// ===== final standings at the top of a finished event =====
sql("DELETE FROM events WHERE id = 9001");
sql(`INSERT INTO events (id, name, game_mode, team_size, signup_type, team_count) VALUES (9001, 'Seeded Cup', 'standard', 3, 'solo', 2)`);
sql(`INSERT INTO event_brackets (id, event_id, pos, name, format, team_count) VALUES (9001, 9001, 0, 'All', 'single', 2)`);
sql(`INSERT INTO entries (id, event_id, bracket_id, team_name, seed, placement, place_label, series_won, series_lost) VALUES (9001, 9001, 9001, 'Gold Squad', 1, 1, '1st', 3, 0), (9002, 9001, 9001, 'Silver Squad', 2, 2, '2nd', 1, 1), (9003, 9001, 9001, 'Bronze Squad', 3, 3, '3rd–4th', 0, 1)`);
sql(`INSERT INTO entry_members (entry_id, rsc_id, name, tier, mmr) VALUES (9001, 'F001', 'Alice A', 'Veteran', 1500), (9001, 'F002', 'Bob B', 'Veteran', 1400), (9002, 'F003', 'Cara C', 'Rival', 1300)`);
await api("POST", "/api/admin/tournament", { name: "Seeded Cup" });
sql("UPDATE tournament SET status = 'complete', event_id = 9001");
pg = await page("/");
const fin = await pg.evaluate(() => {
  const box = document.querySelector(".box.final"); if (!box) return null;
  const panel = document.querySelector("#tournament .panel"), kids = [...panel.children];
  return { text: box.innerText, h3: parseFloat(getComputedStyle(box.querySelector("h3")).fontSize), td: parseFloat(getComputedStyle(box.querySelector("td")).fontSize), body: parseFloat(getComputedStyle(document.body).fontSize),
    pos: kids.indexOf(box), settings: kids.findIndex((k) => k.querySelector?.(".set")) };
});
ok(fin && /Final standings and points/.test(fin.text) && /Gold Squad/.test(fin.text) && /Silver Squad/.test(fin.text) && /Bronze Squad/.test(fin.text), "finished event: the full list of standings is on the home page", fin?.text);
ok(fin && /1st/.test(fin.text) && /3rd–4th/.test(fin.text) && /Points/.test(fin.text), "…with places and points", fin?.text);
ok(fin && fin.h3 >= 22 && fin.td > fin.body, "…in a bigger font than the rest", fin && [fin.h3, fin.td, fin.body]);
ok(fin && fin.pos >= 0 && fin.pos < fin.settings, "…above the event details", fin && [fin.pos, fin.settings]);
ok(/Full results and brackets/.test(fin?.text ?? ""), "…with a link to the full event page");
await pg.screenshot({ path: `${OUT}/lists-final.png`, fullPage: true });
await pg.close();
pg = await page("/", 420);
ok(await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, "final standings: no sideways scroll on a phone");
await pg.screenshot({ path: `${OUT}/lists-final-phone.png`, fullPage: true });
await pg.close();
reset();
sql("DELETE FROM events WHERE id = 9001");

// ===== Players tab =====
sql("DELETE FROM mmr_overrides WHERE rsc_id IN ('SRCH001','SRCH002')");
sql("DELETE FROM test_players; DELETE FROM links WHERE discord_id LIKE '99600000000000090%'");
sql("INSERT INTO test_players (rsc_id, name, mmr, tier) VALUES ('SRCH001', 'Searchable Sam', 1200, NULL), ('SRCH002', 'Another Person', 1100, NULL)");
sql("INSERT INTO mmr_overrides (rsc_id, mmr, tier) VALUES ('SRCH001', 1200, NULL), ('SRCH002', 1100, NULL)");
sql("INSERT INTO links (discord_id, rsc_id, linked_by) VALUES ('996000000000000901', 'SRCH001', NULL), ('996000000000000902', 'SRCH002', 'x')");
pg = await page("/admin", 1300, () => localStorage.setItem("rscev_admintab", "players"));
await wait(500);
const cols = await pg.evaluate(() => [...document.querySelectorAll("table")].map((t) => [...t.querySelectorAll("thead th")].map((h) => h.innerText)));
ok(cols.some((c) => c[0] === "RSC ID" && c[1] === "Player" && c.includes("MMR")), "overrides table: RSC ID is its own column, left of Player", cols);
ok(cols.some((c) => c[0] === "RSC ID" && c[1] === "Player" && c.includes("Discord ID")), "links table: RSC ID is its own column, left of Player", cols);
ok(await pg.$("#plSearch") !== null, "Players tab has a search box");
const rows = () => pg.evaluate(() => ({ ov: [...document.querySelectorAll("#ovBody tr")].map((r) => r.innerText.replace(/\s+/g, " ")), lk: [...document.querySelectorAll("#lkBody tr")].map((r) => r.innerText.replace(/\s+/g, " ")), ovc: document.getElementById("ovCount").textContent, lkc: document.getElementById("lkCount").textContent }));
await pg.type("#plSearch", "searchable"); await wait(1200);
let r = await rows();
ok(r.ov.length === 1 && /SRCH001/.test(r.ov[0]) && /Searchable Sam/.test(r.ov[0]) && r.lk.length === 1 && /SRCH001/.test(r.lk[0]) && /manual/.test(r.lk[0]) === false, "search by player name filters both lists", r);
ok(r.ovc === "1 of 2" && r.lkc === "1 found", "…and the counts say so", [r.ovc, r.lkc]);
await pg.$eval("#plSearch", (i) => { i.value = ""; }); await pg.type("#plSearch", "SRCH002"); await wait(1200);
r = await rows();
ok(r.ov.length === 1 && /SRCH002/.test(r.ov[0]) && r.lk.length === 1 && /SRCH002/.test(r.lk[0]) && /manual/.test(r.lk[0]), "search by RSC ID works too (the manual link keeps its tag)", r);
await pg.$eval("#plSearch", (i) => { i.value = ""; }); await pg.type("#plSearch", "zzzzz"); await wait(1200);
r = await rows();
ok(/No overrides match/.test(r.ov[0]) && /No links match/.test(r.lk[0]), "no match: both lists say so", r);
await pg.$eval("#plSearch", (i) => { i.value = ""; }); await pg.type("#plSearch", "a"); await wait(300);
await pg.$eval("#plSearch", (i) => { i.value = ""; i.dispatchEvent(new Event("input", { bubbles: true })); }); await wait(1200);
r = await rows();
ok(r.ov.length >= 2 && r.lk.length >= 2 && /^latest/.test(r.lkc), "clearing the search shows everything again", r);
await pg.screenshot({ path: `${OUT}/lists-players.png`, fullPage: true });
await pg.close();
sql("DELETE FROM mmr_overrides WHERE rsc_id IN ('SRCH001','SRCH002'); DELETE FROM test_players; DELETE FROM links WHERE discord_id LIKE '99600000000000090%'");

// ===== Admin page refresh bar =====
await api("POST", "/api/admin/tournament", { name: "Bar" });
pg = await page("/admin", 1300);
ok(await pg.evaluate(() => !!document.querySelector("#refreshBar:not([hidden])")) && /^Updated \d/.test(await pg.$eval("#updatedAt", (e) => e.textContent)), "Admin page: Refresh bar with a last-updated time");
const a1 = await pg.$eval("#updatedAt", (e) => e.textContent); await wait(1100); await pg.click("#refreshBtn"); await wait(1500);
ok(await pg.$eval("#updatedAt", (e) => e.textContent) !== a1, "Admin page: Refresh updates the time");
await pg.close();
reset();
ok(errs.length === 0, "no page errors", errs);
await br.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
