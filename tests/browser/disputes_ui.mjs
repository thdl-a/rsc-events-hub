// Browser: staff see where each dispute is (teams, round, bracket, note) and can jump straight to it, across brackets;
// a player disputing a result can add a short note, and the draft survives a refresh.
for (const ev of ["uncaughtException", "unhandledRejection"]) process.on(ev, (e) => { console.log("FAIL crashed: " + String(e?.stack ?? e).split("\n").slice(0, 3).join(" | ")); process.exit(1); });
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
import puppeteer from "puppeteer-core";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (tok, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: "session=" + tok, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const D = (() => { const H = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
  const fwd = (m) => { while (H(m) < 12) m += 1800e3; return m; }; const slot = Math.floor(Date.now() / 1800e3) * 1800e3;
  let open = slot; while (H(open) < 12) open -= 1800e3; const close = fwd(slot + 3600e3), start = fwd(close + 3600e3);
  const I = (m) => new Date(m).toISOString(); return { startTime: I(start), signupClose: I(close), withdrawDeadline: I(close), checkinOpen: I(open), checkinClose: I(close) }; })();

const { s: sheetId } = sql("SELECT contracts_sheet_id s FROM settings")[0];
const csv = await (await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Contracts`)).text();
const rows = csv.split("\n").slice(1).map((l) => l.split('","').map((x) => x.replace(/"/g, ""))).filter((r) => /^RSC\d+$/.test(r[0]) && Number(r[5]) > 0 && r[9]);
const want = { Elite: 12, Veteran: 12, Rival: 9, Challenger: 3 };
let n = 0; const people = [];
sql("DELETE FROM links WHERE discord_id LIKE '9930000000000%'");
for (const [tier, k] of Object.entries(want)) for (const r of rows.filter((x) => x[9] === tier).slice(0, k)) people.push({ d: String(993000000000000001n + BigInt(n++)), rsc: r[0], tier });
sql(people.map((p) => `INSERT INTO links (discord_id, rsc_id) VALUES ('${p.d}','${p.rsc}')`).join(";"));
people.forEach((p) => (p.c = mint(p.d)));
const A = mint("998000000000000001");
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM tournament");
reset();
await call(A, "POST", "/api/admin/tournament", { name: "Dispute UI" });
await call(A, "PUT", "/api/admin/tournament", { config: { ...D, teamSize: 3, signupType: "solo", split: "tier", offered: ["Elite", "Veteran", "Rival", "Challenger"] } });
await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
for (const p of people) await call(p.c, "POST", "/api/tournament/signup");
for (const s of ["signups_closed", "team_review"]) await call(A, "POST", "/api/admin/tournament/status", { status: s });
let v = await call(A, "GET", "/api/tournament");
await call(A, "POST", "/api/admin/tournament/status", { status: "live", formats: Object.fromEntries(v.brackets.map((b) => [b.id, "single"])) });
v = await call(A, "GET", "/api/tournament");
ok(v.brackets.length >= 2, "a split event with several brackets is live", v.brackets.length);

const cookieOfTeam = (tid) => people.find((p) => v.teams.find((t) => t.id === tid)?.members.some((m) => m.rscId === p.rsc))?.c;
const readySeries = (b) => b.bracket.series.find((x) => x.status === "ready" && x.teamA && x.teamB);
const picks = v.brackets.slice(0, 2).map((b) => ({ b, s: readySeries(b) }));
const NOTES = ["Game 2 <b>disconnected</b> at 3-3", "I typed the score wrong"];
for (const [i, { s }] of picks.entries()) {
  const need = Math.floor(s.bestOf / 2) + 1;
  await call(cookieOfTeam(s.teamA.id), "POST", `/api/series/${s.id}/report`, { us: need, them: 0 });
  const r = await call(cookieOfTeam(s.teamB.id), "POST", `/api/series/${s.id}/dispute`, { note: NOTES[i] });
  ok(r.ok, `bracket ${i + 1}: a dispute with a note is filed`, r);
}

const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const open = async (tok, path, w, store) => {
  const pg = await br.newPage(); await pg.setViewport({ width: w, height: 1000 });
  pg.on("pageerror", (e) => errs.push(path + ": " + e.message)); pg.on("dialog", (d) => d.accept());
  await pg.evaluateOnNewDocument((st) => { for (const [k, val] of Object.entries(st)) localStorage.setItem(k, val); }, store ?? {});
  await pg.setCookie({ name: "session", value: tok, domain: "localhost", path: "/" });
  await pg.goto(B + path, { waitUntil: "networkidle0" });
  return pg;
};

// ===== staff: the list of disputes =====
let pg = await open(A, "/admin", 1300, { rscev_admintab: "run", rscev_admin_bracket: "all" });
await wait(600);
const items = await pg.$$eval("ul.disputes li", (li) => li.map((x) => ({ text: x.innerText.replace(/\s+/g, " "), b: x.querySelector("[data-jump]")?.dataset.jb, id: x.querySelector("[data-jump]")?.dataset.jump, html: x.innerHTML })));
ok(items.length === 2, "the All tab lists both disputes", items.map((i) => i.text));
picks.forEach(({ b, s }, i) => {
  const it = items.find((x) => x.id === String(s.id));
  ok(it && it.text.includes(s.teamA.name) && it.text.includes(s.teamB.name) && it.text.includes(s.roundName) && it.text.includes(b.name), `dispute ${i + 1} names both teams, the round and the bracket`, it?.text);
});
ok(items.find((x) => x.id === String(picks[1].s.id))?.text.includes("“I typed the score wrong”"), "the player's note is shown in the list");
const esc1 = items.find((x) => x.id === String(picks[0].s.id));
ok(esc1.text.includes("<b>disconnected</b>") && !/<b>disconnected/.test(esc1.html.replace(/&lt;b&gt;/g, "")), "a note with HTML is shown as text, not run", esc1.html.slice(0, 300));
await pg.screenshot({ path: `${OUT}/disputes-all.png`, fullPage: true });

// ===== jump to a series in another bracket =====
const target = picks[1];
await pg.click(`[data-jump="${target.s.id}"]`); await wait(1800);
const ed = await pg.evaluate(() => ({ card: document.querySelector("#seriesEdit .series-card")?.innerText.replace(/\s+/g, " ") ?? "", sel: document.querySelector(".bs.sel")?.dataset.series, tab: document.querySelector(".btabs .on")?.innerText }));
ok(ed.tab === target.b.name, "clicking a dispute switches to its bracket", ed.tab);
ok(ed.sel === String(target.s.id), "…and highlights that series", ed);
ok(ed.card.includes("Disputed") && ed.card.includes(target.s.teamB.name + " disputed") && ed.card.includes("I typed the score wrong"), "…and opens its editor with who disputed and the note", ed.card);
ok(ed.card.includes(target.b.name), "the editor says which bracket it is in", ed.card);
// jump within the same bracket (no reload needed)
const other = picks[0];
ok(await pg.$(`.disputes [data-jump="${other.s.id}"]`) !== null, "the bracket page still lists the other dispute");
await pg.click(`[data-jump="${other.s.id}"]`); await wait(1800);
ok(await pg.evaluate(() => document.querySelector(".btabs .on")?.innerText) === other.b.name && await pg.$eval("#seriesEdit", (e) => e.innerText.includes("disconnected")), "jumping to the other bracket's dispute works too");
await pg.screenshot({ path: `${OUT}/disputes-editor.png`, fullPage: true });

// ===== resolve one: the list shrinks =====
const sc = Math.floor(other.s.bestOf / 2) + 1;
await pg.$eval("#eA", (i, x) => { i.value = x; }, String(sc)); await pg.$eval("#eB", (i) => { i.value = "0"; });
await pg.click("#eSave"); await wait(1800);
const left = await pg.$$eval("ul.disputes li", (li) => li.length);
ok(left === 1, "after setting a result only the other dispute is listed", left);
await pg.close();

// ===== player: dispute with a note =====
sql("UPDATE reports SET status = 'overridden' WHERE status IN ('pending','disputed')");
// a fresh pending report in bracket 2 for the player to dispute
const s2 = picks[1].s, need2 = Math.floor(s2.bestOf / 2) + 1;
const repCk = cookieOfTeam(s2.teamA.id), disCk = cookieOfTeam(s2.teamB.id);
await call(repCk, "POST", `/api/series/${s2.id}/report`, { us: need2, them: 0 });
pg = await open(disCk, "/", 420);
await wait(500);
ok(await pg.$('[data-act="dispute"]') !== null, "the other team sees Confirm and Dispute");
const dReq = []; pg.on("request", (r) => /\/dispute$/.test(r.url()) && dReq.push(r.url()));
await pg.click('[data-act="dispute"]'); await wait(900);
ok(dReq.length === 0 && await pg.$("#dNote") !== null, "Dispute opens a note box; nothing is sent yet", dReq);
ok(await pg.$eval("#dNote", (e) => e.maxLength) === 140 && await pg.$eval("#dCount", (e) => e.textContent) === "0", "the note box allows 140 characters and shows a counter");
ok(await pg.evaluate(() => document.activeElement?.id) === "dNote", "…and is ready to type in");
await pg.type("#dNote", "Wrong score, we won 3-1"); await wait(200);
ok(await pg.$eval("#dCount", (e) => e.textContent) === "23", "the counter follows the typing");
await pg.click("#refreshBtn"); await wait(1500); // a refresh must not wipe a half-written note
ok(await pg.$eval("#dNote", (e) => e.value).catch(() => null) === "Wrong score, we won 3-1", "a refresh keeps the draft and the open box");
await pg.click('[data-act="disputeCancel"]'); await wait(900);
ok(await pg.$("#dNote") === null && dReq.length === 0, "Cancel closes the box and sends nothing");
await pg.click('[data-act="dispute"]'); await wait(900);
ok(await pg.$eval("#dNote", (e) => e.value) === "", "reopening starts empty");
await pg.type("#dNote", "x".repeat(150)); await wait(200);
ok(await pg.$eval("#dNote", (e) => e.value.length) === 140, "typing stops at 140 characters");
await pg.$eval("#dNote", (e) => { e.value = ""; e.dispatchEvent(new Event("input", { bubbles: true })); });
await pg.type("#dNote", "Game 3 disconnected"); await wait(100);
await pg.screenshot({ path: `${OUT}/disputes-player-box.png`, fullPage: true });
await pg.click('[data-act="disputeSend"]'); await wait(1800);
ok(dReq.length === 1, "Send dispute sends it once", dReq);
const mine = await pg.evaluate(() => document.querySelector(".series-card")?.innerText.replace(/\s+/g, " "));
ok(/Disputed/.test(mine) && /Your note: “Game 3 disconnected”/.test(mine), "the disputing player sees the dispute and their own note", mine);
const staffRep = (await call(A, "GET", "/api/tournament")).brackets.flatMap((b) => b.bracket.series).find((x) => x.id === s2.id).report;
ok(staffRep.status === "disputed" && staffRep.note === "Game 3 disconnected", "staff receive that note", staffRep);
await pg.close();
const rp = await open(repCk, "/", 420); await wait(500);
const theirs = await rp.evaluate(() => document.querySelector(".series-card")?.innerText.replace(/\s+/g, " "));
ok(/Disputed/.test(theirs) && !/disconnected|Your note/.test(theirs), "the team that reported sees only that it is disputed", theirs);
await rp.close();
ok(errs.length === 0, "no page errors", errs);
await br.close();
reset();
sql("DELETE FROM links WHERE discord_id LIKE '9930000000000%'");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
