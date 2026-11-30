// Batch A lists: solo signups and the waitlist come back highest tier first (with the tier, never MMR or RSC ID, for players),
// and the Players tab's links list can be searched by player name, RSC ID or Discord ID across every link.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 1800 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, p, body) => { const r = await fetch(B + p, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json().catch(() => ({}))) }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 500)}`); if (!c) fails++; };
const A = mint("998000000000000001");
const P = (n) => mint("997000000000000" + String(n).padStart(3, "0"));
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament");
const asPlayers = (on) => sql(`UPDATE tournament SET config = json_set(config, '$.test', json('${on ? "false" : "true"}'))`);
const ET = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
let start = Date.now() + 26 * 3600e3; while (ET(start) < 12 || ET(start) > 22) start += 3600e3;
const D = { startTime: new Date(start).toISOString(), signupClose: new Date(start - 30 * 60e3).toISOString() };

// ===== solo signups by tier, highest first =====
reset();
await call(A, "POST", "/api/admin/tournament", { name: "Tier list", test: true });
ok((await call(A, "PUT", "/api/admin/tournament", { config: { ...D, teamSize: 3, signupType: "solo" } })).status === 200, "event configured");
await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
await call(A, "POST", "/api/admin/test/players", { count: 24 });
const order = (await call(A, "GET", "/api/admin/settings")).tierOrder;
ok(order.length > 1, "tier order is set", order);
asPlayers(true);
const rank = (t) => { const i = order.findIndex((x) => x.toLowerCase() === String(t).toLowerCase()); return i < 0 ? order.length : i; };
const mono = (list) => list.every((p, i) => i === 0 || rank(list[i - 1].tier) <= rank(p.tier));
let v = await call(P(1), "GET", "/api/tournament");
ok(v.players.length === 24 && v.players.every((p) => p.tier), "player view: every signed-up player has a tier", v.players.slice(0, 3));
ok(mono(v.players), "player view: highest tier first", v.players.map((p) => p.tier));
ok(v.players.every((p) => !("rscId" in p) && !("mmr" in p)), "player view: no RSC ID or MMR leaks", v.players[0]);
const va = await call(A, "GET", "/api/tournament");
ok(mono(va.players) && va.players.every((p) => "rscId" in p && "mmr" in p), "staff view: same order, with RSC ID and MMR", va.players.slice(0, 2));
// within one tier, alphabetical
const sameTier = v.players.filter((p) => p.tier === v.players[0].tier).map((p) => p.name);
ok(sameTier.join() === [...sameTier].sort((a, b) => a.localeCompare(b)).join(), "within a tier: by name", sameTier);
// the waitlist is ordered too
sql("UPDATE signups SET status = 'waitlist' WHERE rsc_id IN ('TEST001','TEST002','TEST003','TEST004','TEST005','TEST006')");
v = await call(P(10), "GET", "/api/tournament");
ok(v.waitlist.length === 6 && v.waitlist.every((p) => p.tier) && mono(v.waitlist) && v.players.length === 18, "waitlist: tiers shown, highest first", v.waitlist.map((p) => p.tier));
reset();

// ===== Players tab: search the links =====
sql("DELETE FROM links WHERE discord_id LIKE '99600000000000080%'");
sql("INSERT INTO test_players (rsc_id, name, mmr, tier) VALUES ('SRCH001', 'Searchable Sam', 1200, NULL), ('SRCH002', 'Another Person', 1100, NULL)");
sql("INSERT INTO links (discord_id, rsc_id, linked_by) VALUES ('996000000000000801', 'SRCH001', NULL), ('996000000000000802', 'SRCH002', 'x')");
const q = async (s) => (await call(A, "GET", `/api/admin/links?q=${encodeURIComponent(s)}`)).links?.map((l) => l.rscId).sort().join() ?? "ERR";
ok(await q("searchable") === "SRCH001", "search by player name (any case)", await q("searchable"));
ok(await q("srch002") === "SRCH002", "search by RSC ID", await q("srch002"));
ok(await q("996000000000000802") === "SRCH002", "search by Discord ID", await q("996000000000000802"));
ok(await q("nobody-has-this-name") === "", "no match: empty list");
ok(await q("%") === "" && await q("_") === "", "% and _ are searched literally, not as wildcards", [await q("%"), await q("_")]);
const all = await call(A, "GET", "/api/admin/links");
ok(all.links.length >= 2 && all.links.every((l) => "name" in l && "manual" in l), "no search: the latest links, as before", all.links.length);
const one = (await call(A, "GET", "/api/admin/links?q=sam")).links[0];
ok(one.name === "Searchable Sam" && one.manual === false, "result carries the name and manual flag", one);
sql("DELETE FROM links WHERE discord_id LIKE '99600000000000080%'; DELETE FROM test_players");
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
