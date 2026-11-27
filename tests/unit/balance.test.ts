import { balance, teamNames } from "../../src/balance";
let fail = 0;
const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) fail++; };
let seed = 42; const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const mk = (n: number, lo = 800, hi = 2000) => Array.from({ length: n }, (_, i) => ({ rscId: "P" + i, mmr: Math.round(lo + rnd() * (hi - lo)), order: i }));
const tot = (ps: any[], ids: string[]) => ids.reduce((s, id) => s + ps.find((p) => p.rscId === id).mmr, 0);

// 1. no cap, 30 players
let ps = mk(30); let r = balance(ps, null);
let totals = r.teams.map((t) => tot(ps, t));
ok(r.teams.length === 10 && r.waitlist.length === 0, "30 players -> 10 teams, empty waitlist");
ok(Math.max(...totals) - Math.min(...totals) <= 60, `spread small (${Math.max(...totals) - Math.min(...totals)})`);
// 2. count trim: 32 players -> latest 2 wait
ps = mk(32); r = balance(ps, null);
ok(r.teams.length === 10 && r.waitlist.join() === "P30,P31", "32 players: latest 2 signups waitlisted");
// 3. cap respected
ps = mk(45); r = balance(ps, 4200);
totals = r.teams.map((t) => tot(ps, t));
ok(totals.every((t) => t <= 4200), `cap 4200 respected (max ${Math.max(...totals)}), teams ${r.teams.length}, waitlist ${r.waitlist.length}`);
ok(r.teams.flat().length + r.waitlist.length === 45 && new Set([...r.teams.flat(), ...r.waitlist]).size === 45, "every player placed exactly once");
ok(r.teams.flat().length % 3 === 0, "teams are all size 3");
// 4. impossible single player
ps = [{ rscId: "BIG", mmr: 4000, order: 0 }, ...mk(6, 900, 1000).map((p) => ({ ...p, order: p.order + 1 }))];
r = balance(ps, 3500);
ok(r.waitlist.includes("BIG") && r.teams.length === 2, "player who can't fit under cap -> waitlist");
// 5. missing MMR
r = balance([{ rscId: "X", mmr: null, order: 0 }, ...mk(3)], null);
ok(r.waitlist.join() === "X" && r.teams.length === 1, "no-MMR player waitlisted");
// 6. <3 players
r = balance(mk(2), null);
ok(r.teams.length === 0 && r.waitlist.length === 2, "2 players -> no teams");
// 7. perf: 300 players with cap
ps = mk(300); const t0 = Date.now(); r = balance(ps, 4300);
ok(Date.now() - t0 < 2000, `300 players balanced in ${Date.now() - t0}ms`);
totals = r.teams.map((t) => tot(ps, t));
ok(totals.every((t) => t <= 4300), `300: cap ok, spread ${Math.max(...totals) - Math.min(...totals)}, waitlist ${r.waitlist.length}`);
// 8. names unique
const n = teamNames(200); ok(new Set(n.map((x) => x.toLowerCase())).size === 200, "200 unique team names");
process.exit(fail ? 1 : 0);
