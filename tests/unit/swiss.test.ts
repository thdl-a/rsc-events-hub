import { buildSwiss, swissOrder, swissPairings, swissPlayoffSlots, swissRecords, swissRules, standings, type GroupMatch } from "../../src/bracket";
let f = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) f++; };
const BO = { default: 5, semis: 5, final: 7 };
for (const n of [8, 16]) {
  const ids = Array.from({ length: n }, (_, i) => 100 + i);
  const rules = swissRules(n);
  const specs = buildSwiss(ids, 5, BO);
  const s1 = specs.filter((s) => s.bracket === "S");
  const po = specs.filter((s) => s.bracket === "W");
  ok(s1.length === n / 2 && s1.every((s) => s.status === "ready" && s.bestOf === 5), `n=${n}: round 1 has ${n / 2} Bo5 series`);
  ok(s1.every((s, i) => s.teamA === ids[i] && s.teamB === ids[i + n / 2]), `n=${n}: round 1 = seed i vs seed i+${n / 2}`);
  ok(po.filter((s) => s.round === 1).length === n / 4 && po.every((s) => s.status === "waiting" && (s.round > 1 || (s.teamA === null && s.teamB === null))), `n=${n}: empty ${n / 2}-team playoff`);
  ok(po.find((s) => s.nextWin === null)!.bestOf === 7 && (n === 16 ? po.filter((s) => s.round === 1).every((s) => s.bestOf === 5) : true), `n=${n}: playoff final Bo7`);
  let bad = 0, rematches = 0, maxRounds = 0;
  for (let trial = 0; trial < 500; trial++) {
    const matches: GroupMatch[] = [];
    let round = s1.map((s) => [s.teamA!, s.teamB!] as [number, number]);
    let r = 1;
    while (round.length) {
      const seen = new Set<number>();
      for (const [a, b] of round) {
        if (seen.has(a) || seen.has(b)) bad++;
        seen.add(a); seen.add(b);
        const aw = Math.random() < 0.5;
        const loser = Math.floor(Math.random() * 3);
        matches.push({ teamA: a, teamB: b, scoreA: aw ? 3 : loser, scoreB: aw ? loser : 3, winner: aw ? a : b, forfeit: null, bestOf: 5, complete: true });
      }
      const rec = swissRecords(ids, matches);
      round = swissPairings(ids, rec);
      for (const [a, b] of round) if (rec.get(a)!.opps.includes(b)) rematches++;
      if (round.length) r++;
      if (r > 10) { bad++; break; }
    }
    maxRounds = Math.max(maxRounds, r);
    const rec = swissRecords(ids, matches);
    const adv = [...rec.values()].filter((x) => x.status === "advanced");
    const out = [...rec.values()].filter((x) => x.status === "eliminated");
    if (adv.length !== n / 2 || out.length !== n / 2) bad++;
    const order = swissOrder(ids, rec);
    if (order.slice(0, n / 2).some((x) => x.status !== "advanced")) bad++;
    // advanced seeded: fewer losses first
    for (let i = 1; i < n / 2; i++) if (order[i].l < order[i - 1].l) bad++;
  }
  ok(bad === 0, `n=${n}: 500 random runs: exactly ${n / 2} advance, ${n / 2} out, no team twice in a round, seeding by losses (${bad} bad)`);
  ok(maxRounds <= rules.rounds, `n=${n}: never more than ${rules.rounds} rounds (max seen ${maxRounds})`);
  ok(rematches === 0, `n=${n}: no rematches (${rematches})`);
}
const slots = swissPlayoffSlots([1, 2, 3, 4, 5, 6, 7, 8]);
ok(slots.map((s) => `${s.a}v${s.b}`).join(" ") === "1v8 4v5 2v7 3v6", "playoff slots: 1v8, 4v5, 2v7, 3v6");
// Group standings: Bo5 forfeit = 3-0, game difference before games won
const st = standings([1, 2], [{ teamA: 1, teamB: 2, scoreA: null, scoreB: null, winner: 1, forfeit: "b", bestOf: 5, complete: true, fixed: false }]);
ok(st.table[0].gw === 3 && st.table[1].gl === 3, "Bo5 group forfeit counts 3-0");
const st3 = standings([1, 2], [{ teamA: 1, teamB: 2, scoreA: null, scoreB: null, winner: 1, forfeit: "b", bestOf: 3, complete: true, fixed: true }]);
ok(st3.table[0].gw === 3, "fixed-3 group forfeit still counts 3-0");
process.exit(f ? 1 : 0);
