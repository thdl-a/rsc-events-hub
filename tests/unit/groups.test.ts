import { splitGroups, buildGroups, standings, type GroupMatch } from "../../src/bracket";
let f = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) f++; };
const avgs = [1500, 1400, 1300, 1250, 1200, 1100, 1000, 900];
const [a, b] = splitGroups(avgs.map((v, i) => ({ id: i + 1, avg: v })));
const sum = (g: number[]) => g.reduce((s, id) => s + avgs[id - 1], 0);
ok(a.length === 4 && b.length === 4 && new Set([...a, ...b]).size === 8, "8 teams → 4 + 4");
ok(Math.abs(sum(a) - sum(b)) === 50, `groups balanced (${sum(a) / 4} vs ${sum(b) / 4})`);
const sp = buildGroups([[1, 2, 3, 4], [5, 6, 7, 8]]);
const g = sp.filter((x) => x.bracket === "G");
ok(g.length === 12 && g.every((x) => x.status === "ready" && x.bestOf === 3), "12 three-game group series, all ready");
const pairs = (grp: string) => new Set(g.filter((x) => x.grp === grp).map((x) => [x.teamA, x.teamB].sort().join("-")));
ok(pairs("A").size === 6 && pairs("B").size === 6, "every pair plays exactly once");
for (const grp of ["A", "B"]) for (let r = 1; r <= 3; r++) { const ts = g.filter((x) => x.grp === grp && x.round === r).flatMap((x) => [x.teamA, x.teamB]); ok(new Set(ts).size === 4, `group ${grp} round ${r}: each team plays once`); }
const w = sp.filter((x) => x.bracket === "W");
const fin = w.find((x) => x.round === 2)!;
ok(w.length === 3 && w.filter((x) => x.round === 1).every((x) => x.bestOf === 5 && x.nextWin === fin.id) && fin.bestOf === 7, "2 semis (Bo5) + final (Bo7) by default");
process.exit(f ? 1 : 0);
