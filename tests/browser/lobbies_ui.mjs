// Browser: the lobby (room + passcode) on a player's series card, the extra lobbies of a team with several open group series,
// the staff series editor and the staff Lobbies list (which stays open across a refresh). Nobody else's page shows a lobby.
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
const call = async (tok, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: "session=" + tok, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { ...(await r.json().catch(() => ({}))), http: r.status }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const A = mint("998000000000000001");
const asPlayer = (rsc) => mint("997000000000000" + rsc.slice(4));
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM lobbies; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '997%'");
const ET = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
let start = Date.now() + 26 * 3600e3; while (ET(start) < 12 || ET(start) > 22) start += 3600e3;
const D = { startTime: new Date(start).toISOString(), signupClose: new Date(start - 30 * 60e3).toISOString() };
const setup = async (name, count, format) => {
  reset();
  await call(A, "POST", "/api/admin/tournament", { name, test: true });
  await call(A, "PUT", "/api/admin/tournament", { config: { ...D, teamSize: 3, signupType: "solo" } });
  await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
  await call(A, "POST", "/api/admin/test/players", { count });
  for (const s of ["signups_closed", "team_review"]) await call(A, "POST", "/api/admin/tournament/status", { status: s });
  const pre = await call(A, "GET", "/api/tournament");
  await call(A, "POST", "/api/admin/tournament/status", { status: "live", formats: Object.fromEntries(pre.brackets.map((b) => [b.id, format])) });
  sql(`UPDATE tournament SET config = json_set(config, '$.test', json('false'))`);
  return call(A, "GET", "/api/tournament");
};
const memberOf = (v, teamId) => v.teams.find((t) => t.id === teamId).members[0].rscId;
const seriesOf = (v) => v.brackets.flatMap((b) => b.bracket?.series ?? []);

const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const open = async (tok, path, w = 420, store = {}, theme) => {
  const pg = await br.newPage(); await pg.setViewport({ width: w, height: 1000 });
  pg.on("pageerror", (e) => errs.push(path + ": " + e.message));
  await pg.evaluateOnNewDocument((st) => { for (const [k, val] of Object.entries(st)) localStorage.setItem(k, val); }, store);
  if (theme) await pg.emulateMediaFeatures([{ name: "prefers-color-scheme", value: theme }]);
  await pg.setCookie({ name: "session", value: tok, domain: "localhost", path: "/" });
  await pg.goto(B + path, { waitUntil: "networkidle0" }); await wait(300);
  return pg;
};
const text = (pg) => pg.evaluate(() => document.body.innerText.replace(/\s+/g, " "));

// ===== single elimination: the player's series card =====
let v = await setup("Lobby UI", 12, "single");
const [s1, s2] = seriesOf(v).filter((x) => x.status === "ready");
let pg = await open(asPlayer(memberOf(v, s1.teamA.id)), "/");
let card = await pg.evaluate(() => document.querySelector(".series-card")?.innerText.replace(/\s+/g, " ") ?? "");
ok(card.includes(`Lobby ${s1.lobby.room}`) && card.includes(`Password ${s1.lobby.pass}`), "a player's series card shows the lobby and password", card);
ok(!(await text(pg)).includes(s2.lobby.room), "…and nothing about the other series' lobby");
ok(await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, "no sideways scroll on a phone");
ok(await pg.$eval(".lobby code", (c) => getComputedStyle(c).userSelect === "all" || getComputedStyle(c).webkitUserSelect === "all"), "one tap selects the whole room name, ready to copy");
await pg.screenshot({ path: `${OUT}/lobby-player.png`, fullPage: true });
await pg.close();
pg = await open(asPlayer(memberOf(v, s1.teamB.id)), "/", 420, {}, "dark");
card = await pg.evaluate(() => document.querySelector(".series-card")?.innerText.replace(/\s+/g, " ") ?? "");
ok(card.includes(s1.lobby.room) && card.includes(s1.lobby.pass), "the other team sees the same lobby", card);
const contrast = await pg.$eval(".lobby code", (c) => { const fg = getComputedStyle(c).color; return fg; });
ok(contrast && contrast !== "rgb(0, 0, 0)", "dark mode: the lobby text is light on dark", contrast);
await pg.screenshot({ path: `${OUT}/lobby-player-dark.png`, fullPage: true });
await pg.close();
// a signed-in player who is not in the event
pg = await open(mint("996000000000000777"), "/");
ok(!/Lobby RSC|Password \d{4}/.test(await text(pg)), "someone not in the event sees no lobby");
await pg.close();

// ===== staff: the editor and the Lobbies list =====
pg = await open(A, "/admin", 1300, { rscev_admintab: "run" });
const lob = await pg.$("details.lobbies");
ok(lob !== null && !(await pg.$eval("details.lobbies", (d) => d.open)), "staff: a closed Lobbies list on the Run tab");
const rowsT = await pg.$$eval("details.lobbies tbody tr", (r) => r.map((x) => [...x.cells].map((c) => c.textContent).join(" ").replace(/\s+/g, " ")));
ok(rowsT.length === 2 && [s1, s2].every((x) => rowsT.some((r) => r.includes(x.teamA.name) && r.includes(x.lobby.room) && r.includes(x.lobby.pass))), "…listing each open series with its lobby and password", rowsT);
await pg.click("details.lobbies summary"); await wait(200);
await pg.click("#refreshBtn"); await wait(1500);
ok(await pg.$eval("details.lobbies", (d) => d.open), "the list stays open across a refresh");
await pg.click(`[data-series="${s2.id}"]`); await wait(400);
const ed = await pg.$eval("#seriesEdit", (e) => e.innerText.replace(/\s+/g, " "));
ok(ed.includes(`Lobby ${s2.lobby.room}`) && ed.includes(`Password ${s2.lobby.pass}`), "the series editor shows that series' lobby", ed);
await pg.screenshot({ path: `${OUT}/lobby-admin.png`, fullPage: true });
await pg.close();

// ===== groups: several open series at once =====
v = await setup("Lobby groups UI", 24, "groups");
const ready = seriesOf(v).filter((x) => x.status === "ready");
const teamId = ready[0].teamA.id;
const mine = ready.filter((x) => x.teamA.id === teamId || x.teamB.id === teamId);
pg = await open(asPlayer(memberOf(v, teamId)), "/");
const all = await text(pg);
const other = await pg.evaluate(() => [...document.querySelectorAll(".box")].find((b) => /Your other open series/.test(b.innerText))?.innerText.replace(/\s+/g, " ") ?? "");
ok(mine.length >= 2 && mine.every((x) => all.includes(x.lobby.room) && all.includes(x.lobby.pass)), "groups: the player sees a lobby for each of their open series", mine.map((x) => x.lobby.room));
ok(other && mine.filter((x) => other.includes(x.lobby.room)).length === mine.length - 1, "…the extra ones under Your other open series", other);
ok(ready.filter((x) => !mine.includes(x)).every((x) => !all.includes(x.lobby.room)), "…and none of anyone else's");
await pg.screenshot({ path: `${OUT}/lobby-groups.png`, fullPage: true });
await pg.close();

// ===== the demo =====
pg = await open("", "/demo", 1300);
ok(!/Lobby RSC|Password \d{4}/.test(await text(pg)), "the demo shows no lobby");
await pg.close();

ok(errs.length === 0, "no page errors", errs);
await br.close();
reset();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
