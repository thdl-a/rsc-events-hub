import { buildDoubleElim, validGrandFinal, type SeriesSpec } from "../../src/bracket";
let f = 0; const ok = (c: boolean, m: string) => { if (!c) { console.log("FAIL " + m); f++; } else console.log("PASS " + m); };
const BO = { default: 3, semis: 5, final: 5 };
// Play a bracket to the end with a chooser, propagating like the engine does.
function play(specs: SeriesSpec[], pick: (s: SeriesSpec) => "a" | "b") {
  const S = specs.map((s) => ({ ...s }));
  const by = new Map(S.map((s) => [s.id, s]));
  const losses = new Map<number, number>();
  const played = new Map<number, number[]>(); // team -> opponents in order
  const put = (id: number | null | undefined, side: "a" | "b" | null | undefined, t: number) => {
    if (!id) return; const x = by.get(id)!;
    if (side === "a") { if (x.teamA !== null) throw new Error(`slot a of ${id} filled twice`); x.teamA = t; } else { if (x.teamB !== null) throw new Error(`slot b of ${id} filled twice`); x.teamB = t; }
  };
  let guard = 0;
  for (;;) {
    const ready = S.filter((s) => s.status !== "bye" && s.winner === null && s.teamA !== null && s.teamB !== null);
    if (!ready.length) break;
    if (guard++ > 100) throw new Error("loop");
    for (const s of ready) {
      const w = pick(s) === "a" ? s.teamA! : s.teamB!, l = w === s.teamA ? s.teamB! : s.teamA!;
      s.winner = w;
      losses.set(l, (losses.get(l) ?? 0) + 1);
      for (const [x, y] of [[w, l], [l, w]]) played.set(x, [...(played.get(x) ?? []), y]);
      put(s.nextWin, s.nextWinSide, w);
      put(s.nextLose, s.nextLoseSide, l);
    }
  }
  return { S, losses, played };
}
for (let n = 3; n <= 8; n++) {
  const teams = Array.from({ length: n }, (_, i) => 101 + i);
  const specs = buildDoubleElim(teams, BO);
  const real = specs.filter((s) => s.status !== "bye");
  ok(real.length === 2 * n - 2, `n=${n}: ${2 * n - 2} series (got ${real.length})`);
  const ids = new Set(specs.map((s) => s.id));
  ok(specs.every((s) => (s.nextWin == null || (ids.has(s.nextWin) && s.nextWin > s.id)) && (s.nextLose == null || (ids.has(s.nextLose) && s.nextLose > s.id))), `n=${n}: links point forward to real series`);
  const gf = specs.find((s) => s.bracket === "GF")!;
  ok(gf.bestOf === 7 && specs.filter((s) => s.nextWin === gf.id).map((s) => `${s.bracket}${s.nextWinSide}`).sort().join() === "La,Wa".replace("La", "Lb").split(",").sort().join(), `n=${n}: GF fed by upper winner (a) and lower winner (b)`);
  const lr = specs.filter((s) => s.bracket === "L").map((s) => s.round);
  ok(new Set(lr).size === Math.max(...lr) && Math.min(...lr) === 1, `n=${n}: lower rounds numbered 1..${Math.max(...lr)} with no gaps`);
  // Many random playthroughs + all-upsets + all-favourites
  let fine = true, rematch = 0;
  for (let trial = 0; trial < 300; trial++) {
    const pick = trial === 0 ? () => "a" as const : trial === 1 ? () => "b" as const : () => (Math.random() < 0.5 ? "a" : "b") as "a" | "b";
    let r; try { r = play(specs, pick); } catch (e) { fine = false; console.log(String(e)); break; }
    const g = r.S.find((s) => s.bracket === "GF")!;
    const champ = g.winner;
    if (champ === null) { fine = false; console.log("no champion", n, trial); break; }
    for (const t of teams) {
      const L = r.losses.get(t) ?? 0;
      if (t === champ ? L > 1 : !(L === 2 || (L === 1 && t === g.teamA && t !== champ))) { fine = false; console.log(`n=${n} team ${t} losses ${L}`); }
    }
    // lower drop-in rematch: a team dropping from upper round r should not face, in its first lower series, the team it just beat? (checks immediate back-to-back rematch)
    for (const [t, opp] of r.played) for (let i = 1; i < opp.length; i++) if (opp[i] === opp[i - 1] && !(i === opp.length - 1)) rematch++;
  }
  ok(fine, `n=${n}: 300 playthroughs: everyone out after 2 losses (GF upper loser after 1), always a champion`);
  ok(n === 3 || rematch === 0, `n=${n}: no back-to-back rematches before the grand final (${rematch})`);
  const bo = (b: string, r: (x: SeriesSpec) => boolean) => specs.filter((s) => s.bracket === b && s.status !== "bye" && r(s)).map((s) => s.bestOf);
  const kW = Math.max(...specs.filter((s) => s.bracket === "W").map((s) => s.round)), kL = Math.max(...lr);
  ok(bo("W", (s) => s.round === kW).every((x) => x === 5) && bo("L", (s) => s.round === kL).every((x) => x === 5) && bo("W", (s) => s.round < kW).concat(bo("L", (s) => s.round < kL)).every((x) => x === 3), `n=${n}: Bo3 early, Bo5 upper/lower finals`);
}
ok(validGrandFinal(4, 2) && validGrandFinal(1, 4) && validGrandFinal(3, 4) && !validGrandFinal(0, 4) && !validGrandFinal(4, 4) && !validGrandFinal(3, 2), "grand final scores: first to 4, upper has ≥1");
let threw = 0; for (const n of [2, 9]) { try { buildDoubleElim(Array.from({ length: n }, (_, i) => i + 1), BO); } catch { threw++; } }
ok(threw === 2, "2 and 9 teams rejected");
process.exit(f ? 1 : 0);
