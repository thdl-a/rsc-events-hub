import { buildSingleElim, seedOrder, validScore } from "../../src/bracket";
let f = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) f++; };
const bo = { default: 3, semis: 5, final: 7 };
ok(seedOrder(8).join() === "1,8,4,5,2,7,3,6", "seed order 8");
for (const n of [2, 3, 4, 5, 6, 7, 8, 9, 13, 16, 17, 33]) {
  const s = buildSingleElim(Array.from({ length: n }, (_, i) => 100 + i), bo);
  let size = 1; while (size < n) size *= 2;
  const r1 = s.filter((x) => x.round === 1);
  const byes = r1.filter((x) => x.status === "bye");
  const noDoubleBye = r1.every((x) => x.teamA !== null || x.teamB !== null);
  const placed = new Set(r1.flatMap((x) => [x.teamA, x.teamB]).filter((x) => x !== null));
  const final = s.filter((x) => x.nextWin === null);
  const rounds = Math.log2(size);
  ok(s.length === size - 1 && byes.length === size - n && noDoubleBye && placed.size === n && final.length === 1 && final[0].bestOf === (rounds === 1 ? 7 : 7),
    `n=${n}: ${s.length} series, ${byes.length} byes, all teams placed once, 1 final`);
  // every bye winner landed in its next series
  ok(byes.every((b) => { const nx = s.find((x) => x.id === b.nextWin)!; return (b.nextWinSide === "a" ? nx.teamA : nx.teamB) === b.winner; }), `n=${n}: bye winners advanced`);
}
const s4 = buildSingleElim([1, 2, 3, 4], bo);
ok(s4.filter((x) => x.round === 1).every((x) => x.bestOf === 5) && s4.find((x) => x.round === 2)!.bestOf === 7, "Bo per round: semis 5, final 7");
ok(validScore(5, 3, 1) && validScore(5, 0, 3) && !validScore(5, 3, 3) && !validScore(5, 2, 1) && !validScore(5, 4, 0) && !validScore(7, 4, -1), "score validation");
process.exit(f ? 1 : 0);
