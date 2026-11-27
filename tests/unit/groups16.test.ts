import { splitGroups, buildGroups, groupFeeds } from "../../src/bracket";
let f = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) f++; };

// ---- split: 16 teams → 4 groups of 4, one team per strength pot, balanced totals ----
let allOk = true, potsOk = true, betterOrEqual = true, worst = 0;
for (let run = 0; run < 300; run++) {
  const teams = Array.from({ length: 16 }, (_, i) => ({ id: i + 1, avg: 900 + Math.floor(Math.random() * 900) }));
  const g = splitGroups(teams);
  const ids = g.flat();
  if (g.length !== 4 || g.some((x) => x.length !== 4) || new Set(ids).size !== 16) allOk = false;
  const rank = new Map([...teams].sort((a, b) => b.avg - a.avg || a.id - b.id).map((t, i) => [t.id, i]));
  if (g.some((x) => new Set(x.map((id) => rank.get(id)! >> 2)).size !== 4)) potsOk = false;
  const avg = new Map(teams.map((t) => [t.id, t.avg]));
  const sums = g.map((x) => x.reduce((s, id) => s + avg.get(id)!, 0));
  const spread = Math.max(...sums) - Math.min(...sums);
  worst = Math.max(worst, spread);
  // plain snake draft for comparison
  const order = [...teams].sort((a, b) => b.avg - a.avg || a.id - b.id);
  const snake = [0, 0, 0, 0]; order.forEach((t, k) => { const row = k >> 2, col = k & 3; snake[row % 2 === 0 ? col : 3 - col] += t.avg; });
  if (spread > Math.max(...snake) - Math.min(...snake) + 1e-9) betterOrEqual = false;
  // draw order inside a group follows the input order
  if (g.some((x) => x.some((id, i) => i > 0 && id < x[i - 1]))) allOk = false;
}
ok(allOk, "16 teams → 4 groups of 4, every team once, input order kept (300 random draws)");
ok(potsOk, "each group gets one team from each strength pot (strongest four start apart)");
ok(betterOrEqual, `group totals are never less balanced than a plain snake draft (worst spread ${worst})`);
let bad = false;
try { splitGroups(Array.from({ length: 12 }, (_, i) => ({ id: i, avg: 1000 }))); } catch { bad = true; }
ok(bad, "12 teams is refused");

// ---- build: 24 group series + 8-team playoff ----
const groups = [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16]];
const sp = buildGroups(groups, { group: "fixed3", early: 3, semis: 5, final: 7 });
const G = sp.filter((x) => x.bracket === "G"), W = sp.filter((x) => x.bracket === "W");
ok(G.length === 24 && W.length === 7 && sp.length === 31, "24 group series + 4 quarters + 2 semis + final = 31");
ok(new Set(sp.map((x) => x.id)).size === 31 && sp.every((x, i) => x.id === i + 1), "series ids are 1..31");
ok(G.every((x) => x.fixed && x.bestOf === 3 && x.status === "ready"), "group series are fixed 3 games, all ready");
const pairs = (l: string) => new Set(G.filter((x) => x.grp === l).map((x) => [x.teamA, x.teamB].sort().join("-")));
ok(["A", "B", "C", "D"].every((l) => pairs(l).size === 6 && G.filter((x) => x.grp === l).length === 6), "every pair in each group plays exactly once");
const played = new Map<number, number>(); for (const x of G) for (const t of [x.teamA!, x.teamB!]) played.set(t, (played.get(t) ?? 0) + 1);
ok([...played.values()].every((n) => n === 3) && played.size === 16, "every team plays 3 group series");
ok(new Set(G.filter((x) => x.grp === "C").flatMap((x) => [x.teamA, x.teamB])).size === 4 && G.filter((x) => x.grp === "D").every((x) => x.teamA! >= 13), "group letters match the teams");
ok(G.filter((x) => x.round === 1).length === 8 && G.every((x) => x.round >= 1 && x.round <= 3), "3 rounds, 2 series per group per round");
const q = W.filter((x) => x.round === 1), s = W.filter((x) => x.round === 2), fin = W.filter((x) => x.round === 3);
ok(q.length === 4 && s.length === 2 && fin.length === 1, "playoff is 4 quarters, 2 semis, a final");
ok(q.every((x) => x.bestOf === 3) && s.every((x) => x.bestOf === 5) && fin[0].bestOf === 7, "quarters use the early-round length, semis and final their own");
ok(W.every((x) => x.status === "waiting" && x.teamA === null && x.teamB === null), "playoff starts empty and waiting");
const byId = new Map(sp.map((x) => [x.id, x]));
ok(q.every((x) => byId.get(x.nextWin!)!.round === 2 && byId.get(x.nextWin!)!.slot === Math.floor(x.slot / 2)), "quarter slot s feeds semi floor(s/2)");
ok(fin[0].nextWin === null && s.every((x) => x.nextWin === fin[0].id), "semis feed the final");

// ---- feeds: who meets whom ----
const feeds = groupFeeds(4);
const slotsFilled = new Map<string, string>();
feeds.forEach((fd, gi) => { const L = "ABCD"[gi]; slotsFilled.set(`${fd.first[0]}${fd.first[1]}`, L + "1"); slotsFilled.set(`${fd.second[0]}${fd.second[1]}`, L + "2"); });
ok(slotsFilled.size === 8, "every quarter slot (4 x a/b) gets exactly one group place");
const quarter = (n: number) => `${slotsFilled.get(`${n}a`)} v ${slotsFilled.get(`${n}b`)}`;
ok([0, 1, 2, 3].map(quarter).join(", ") === "A1 v B2, C1 v D2, B1 v A2, D1 v C2", `quarters: ${[0, 1, 2, 3].map(quarter).join(", ")}`);
let noEarlyRematch = true;
feeds.forEach((fd, gi) => { const semi = (slot: number) => Math.floor(slot / 2); if (semi(fd.first[0]) === semi(fd.second[0])) noEarlyRematch = false; });
ok(noEarlyRematch, "a group's winner and runner-up are in opposite halves (they can only meet in the final)");
const f2 = groupFeeds(2);
ok(f2[0].first.join() === "0,a" && f2[0].second.join() === "1,b" && f2[1].first.join() === "1,a" && f2[1].second.join() === "0,b", "8 teams keep A1 v B2 and B1 v A2");
const sp8 = buildGroups([[1, 2, 3, 4], [5, 6, 7, 8]], { group: "bo5", early: 5, semis: 5, final: 7 });
ok(sp8.length === 15 && sp8.filter((x) => x.bracket === "W").length === 3 && sp8.filter((x) => x.bracket === "G").every((x) => !x.fixed && x.bestOf === 5), "8 teams: 12 group + 2 semis + final, Bo5 groups");
console.log(f ? `${f} FAILED` : "ALL PASSED"); process.exit(f ? 1 : 0);
