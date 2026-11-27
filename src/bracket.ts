// Pure bracket construction. No I/O.

export interface SeriesSpec {
  id: number;
  round: number;
  bracket: "W" | "L" | "GF" | "G" | "S";
  slot: number;
  teamA: number | null;
  teamB: number | null;
  bestOf: number;
  status: "waiting" | "ready" | "bye";
  winner: number | null;
  nextWin: number | null;
  nextWinSide: "a" | "b" | null;
  /** Double elimination: where the loser drops to. */
  nextLose?: number | null;
  nextLoseSide?: "a" | "b" | null;
  grp?: string | null;
  /** Fixed-length series (every game is played), e.g. group series of 3 games. Otherwise best-of. */
  fixed?: boolean;
}

/** Standard bracket seed order, e.g. size 8 → [1,8,4,5,2,7,3,6]: top seeds meet late, byes go to top seeds. */
export function seedOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((s) => [s, n + 1 - s]);
  }
  return order;
}

export const winsNeeded = (bestOf: number) => Math.floor(bestOf / 2) + 1;

/** Valid completed series score for a best-of-N. */
export function validScore(bestOf: number, a: number, b: number): boolean {
  const need = winsNeeded(bestOf);
  return Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && Math.max(a, b) === need && Math.min(a, b) < need;
}

export function roundName(round: number, rounds: number): string {
  if (round === rounds) return "Final";
  if (round === rounds - 1) return "Semifinals";
  if (round === rounds - 2) return "Quarterfinals";
  return `Round ${round}`;
}

/**
 * Single elimination. `seeded` = team IDs in seed order (index 0 = seed 1).
 * Round 1 byes are marked 'bye' and their team is already placed in round 2.
 */
export function buildSingleElim(seeded: number[], bestOf: { default: number; semis: number; final: number }): SeriesSpec[] {
  const n = seeded.length;
  if (n < 2) throw new Error("Need at least 2 teams.");
  let size = 1;
  while (size < n) size *= 2;
  const rounds = Math.log2(size);
  const bo = (r: number) => (r === rounds ? bestOf.final : r === rounds - 1 ? bestOf.semis : bestOf.default);

  const out: SeriesSpec[] = [];
  const idOf = new Map<string, number>();
  let id = 1;
  for (let r = 1; r <= rounds; r++) {
    const count = size / 2 ** r;
    for (let s = 0; s < count; s++) {
      idOf.set(`${r}:${s}`, id);
      out.push({ id: id++, round: r, bracket: "W", slot: s, teamA: null, teamB: null, bestOf: bo(r), status: "waiting", winner: null, nextWin: null, nextWinSide: null });
    }
  }
  for (const sp of out) {
    if (sp.round < rounds) {
      sp.nextWin = idOf.get(`${sp.round + 1}:${Math.floor(sp.slot / 2)}`)!;
      sp.nextWinSide = sp.slot % 2 === 0 ? "a" : "b";
    }
  }
  const byId = new Map(out.map((s) => [s.id, s]));
  const order = seedOrder(size);
  const team = (seed: number) => (seed <= n ? seeded[seed - 1] : null);
  for (let s = 0; s < size / 2; s++) {
    const sp = byId.get(idOf.get(`1:${s}`)!)!;
    sp.teamA = team(order[2 * s]);
    sp.teamB = team(order[2 * s + 1]);
    if (sp.teamA !== null && sp.teamB !== null) sp.status = "ready";
    else {
      sp.status = "bye";
      sp.winner = sp.teamA ?? sp.teamB;
      const next = byId.get(sp.nextWin!)!;
      if (sp.nextWinSide === "a") next.teamA = sp.winner; else next.teamB = sp.winner;
    }
  }
  for (const sp of out) if (sp.round === 2 && sp.teamA !== null && sp.teamB !== null) sp.status = "ready";
  return out;
}

// ---------- double elimination: 3–8 teams, upper + lower bracket, Bo7 grand final with a 1-0 head start ----------

export const DOUBLE_MIN = 3;
export const DOUBLE_MAX = 8;
/** Grand final length. The upper bracket team starts 1-0, so it's first to 4 with a free game. */
export const GRAND_FINAL_BO = 7;

/** Grand final score includes the upper bracket team's (side a) free game: first to 4, side a has at least 1. */
export const validGrandFinal = (a: number, b: number) => validScore(GRAND_FINAL_BO, a, b) && a >= 1;

/**
 * Double elimination. Upper bracket = single elim (byes to top seeds). Losers drop into the lower bracket:
 * round 1 pairs the upper round 1 losers; each later upper round's losers drop in (crossed over, so nobody
 * replays the team that just beat them), alternating with lower-only rounds. Grand final: upper winner (side a)
 * vs lower winner (side b), Bo7, upper starts 1-0. No bracket reset.
 * Lower slots that would only ever get one team (because of upper byes) are skipped: that team goes straight on.
 * Lengths: early rounds of both brackets = bestOf.default; upper final and lower final = bestOf.semis.
 */
export function buildDoubleElim(seeded: number[], bestOf: { default: number; semis: number; final: number }): SeriesSpec[] {
  const n = seeded.length;
  if (n < DOUBLE_MIN || n > DOUBLE_MAX) throw new Error(`Double elimination needs ${DOUBLE_MIN} to ${DOUBLE_MAX} teams.`);
  const upper = buildSingleElim(seeded, bestOf);
  const k = Math.max(...upper.map((s) => s.round));
  const size = 2 ** k;
  for (const s of upper) s.bestOf = s.round === k ? bestOf.semis : bestOf.default;
  const W = (r: number, slot: number) => upper.find((s) => s.round === r && s.slot === slot)!;

  let id = upper.length + 1;
  type Src = { kind: "lose" | "win"; from: SeriesSpec };
  const lower: SeriesSpec[] = [];
  const src = new Map<SeriesSpec, { a: Src; b: Src }>();
  const mk = (round: number, slot: number, a: Src, b: Src) => {
    const s: SeriesSpec = { id: id++, round, bracket: "L", slot, teamA: null, teamB: null, bestOf: bestOf.default, status: "waiting", winner: null, nextWin: null, nextWinSide: null };
    lower.push(s); src.set(s, { a, b });
    return s;
  };
  // Lower round 1: upper round 1 losers in pairs.
  let prev = Array.from({ length: size / 4 }, (_, i) => mk(1, i, { kind: "lose", from: W(1, 2 * i) }, { kind: "lose", from: W(1, 2 * i + 1) }));
  let lr = 1;
  for (let r = 2; r <= k; r++) {
    // Drop-in round: upper round r losers (reversed) vs lower survivors.
    const count = size / 2 ** r;
    lr++;
    prev = Array.from({ length: count }, (_, i) => mk(lr, i, { kind: "lose", from: W(r, count - 1 - i) }, { kind: "win", from: prev[i] }));
    if (r < k) {
      lr++;
      const p = prev;
      prev = Array.from({ length: p.length / 2 }, (_, i) => mk(lr, i, { kind: "win", from: p[2 * i] }, { kind: "win", from: p[2 * i + 1] }));
    }
  }
  const gf: SeriesSpec = { id: id++, round: 1, bracket: "GF", slot: 0, teamA: null, teamB: null, bestOf: GRAND_FINAL_BO, status: "waiting", winner: null, nextWin: null, nextWinSide: null };
  W(k, 0).nextWin = gf.id; W(k, 0).nextWinSide = "a";
  const lowerFinal = prev[0];
  lowerFinal.bestOf = bestOf.semis;
  lowerFinal.nextWin = gf.id; lowerFinal.nextWinSide = "b";

  // Wire every source to its series, then skip slots that only ever see one team.
  const link = (x: Src, to: SeriesSpec, side: "a" | "b") => {
    if (x.kind === "lose") { x.from.nextLose = to.id; x.from.nextLoseSide = side; }
    else { x.from.nextWin = to.id; x.from.nextWinSide = side; }
  };
  for (const s of lower) { link(src.get(s)!.a, s, "a"); link(src.get(s)!.b, s, "b"); }
  const dead = new Set<SeriesSpec>(); // lower series that never get a team
  const live = (x: Src) => (x.kind === "lose" ? x.from.status !== "bye" : !dead.has(x.from));
  const target = (s: SeriesSpec): { to: SeriesSpec; side: "a" | "b" } => ({ to: s.nextWin === gf.id ? gf : lower.find((x) => x.id === s.nextWin)!, side: s.nextWinSide! });
  for (const s of lower) {
    const { a, b } = src.get(s)!;
    const [la, lb] = [live(a), live(b)];
    if (la && lb) continue;
    dead.add(s);
    if (!la && !lb) continue;
    // One live input: send it straight to where this series' winner would have gone.
    const only = la ? a : b;
    const { to, side } = target(s);
    link(only, to, side);
    if (to !== gf) src.get(to)![side] = only;
  }
  for (const s of upper) if (s.status === "bye") { s.nextLose = null; s.nextLoseSide = null; }
  // Renumber lower rounds so skipped rounds leave no gaps.
  const kept = lower.filter((s) => !dead.has(s));
  const roundsLeft = [...new Set(kept.map((s) => s.round))].sort((x, y) => x - y);
  for (const s of kept) s.round = roundsLeft.indexOf(s.round) + 1;
  return [...upper, ...kept, gf];
}

// ---------- groups format ----------
// 8 teams: 2 groups of 4, top 2 → semis + final.
// 16 teams: 4 groups of 4, top 2 → quarterfinals (A1–B2, C1–D2, B1–A2, D1–C2) → semis → final.
// Round robin of fixed 3-game series (or best of 5) inside each group.

/** Group series: a fixed 3 games (always all played) or best of 5. Tiebreaker games: 1. */
export const GROUP_GAMES = 3;
export const TIEBREAK_GAMES = 1;
export const GROUP_SIZES = [8, 16];
export type GroupSeries = "fixed3" | "bo3" | "bo5";
export const groupLength = (g: GroupSeries) => (g === "bo5" ? { bestOf: 5, fixed: false } : g === "bo3" ? { bestOf: 3, fixed: false } : { bestOf: GROUP_GAMES, fixed: true });
export const GROUP_LETTERS = ["A", "B", "C", "D"];

/**
 * Split teams into groups of 4 with similar strength (team average MMR). Input order breaks ties (shuffle it first)
 * and is kept inside each group (draw order).
 * 8 teams → [A, B] with the closest average. 16 teams → [A, B, C, D]: pots of 4 by MMR, one team from each pot per
 * group, then swaps inside a pot to even out the group totals (the strongest teams always start apart).
 */
export function splitGroups(teams: { id: number; avg: number }[]): number[][] {
  if (teams.length === 16) return splitGroups16(teams);
  if (teams.length !== 8) throw new Error("Groups need exactly 8 or 16 teams.");
  let best: number[] = [], bestDiff = Infinity;
  const total = teams.reduce((s, t) => s + t.avg, 0);
  // Fix team 0 in group A to skip mirror splits: C(7,3) = 35 options.
  for (let m = 0; m < 128; m++) {
    const pick = [0, ...[1, 2, 3, 4, 5, 6, 7].filter((_, i) => m & (1 << i))];
    if (pick.length !== 4) continue;
    const sumA = pick.reduce((s, i) => s + teams[i].avg, 0);
    const diff = Math.abs(2 * sumA - total);
    if (diff < bestDiff) { bestDiff = diff; best = pick; }
  }
  const a = best.map((i) => teams[i].id);
  return [a, teams.filter((t) => !a.includes(t.id)).map((t) => t.id)];
}

function splitGroups16(teams: { id: number; avg: number }[]): number[][] {
  const order = teams.map((_, i) => i).sort((x, y) => teams[y].avg - teams[x].avg || x - y);
  const pots = [0, 1, 2, 3].map((p) => order.slice(p * 4, p * 4 + 4)); // strongest four first
  // grp[p][g] = index (into `teams`) of the pot-p team placed in group g. Snake start: A B C D, D C B A, ...
  const grp = pots.map((pot, p) => (p % 2 === 0 ? [...pot] : [...pot].reverse()));
  const sums = () => [0, 1, 2, 3].map((g) => grp.reduce((s, row) => s + teams[row[g]].avg, 0));
  const cost = () => { const s = sums(); const m = s.reduce((a, c) => a + c, 0) / 4; return s.reduce((a, c) => a + (c - m) ** 2, 0); };
  for (let pass = 0; pass < 50; pass++) {
    let best = cost(), swap: [number, number, number] | null = null;
    for (let p = 0; p < 4; p++) for (let g1 = 0; g1 < 4; g1++) for (let g2 = g1 + 1; g2 < 4; g2++) {
      [grp[p][g1], grp[p][g2]] = [grp[p][g2], grp[p][g1]];
      const c = cost();
      if (c < best - 1e-9) { best = c; swap = [p, g1, g2]; }
      [grp[p][g1], grp[p][g2]] = [grp[p][g2], grp[p][g1]];
    }
    if (!swap) break;
    const [p, g1, g2] = swap;
    [grp[p][g1], grp[p][g2]] = [grp[p][g2], grp[p][g1]];
  }
  return [0, 1, 2, 3].map((g) => { const members = new Set(grp.map((row) => row[g])); return teams.map((t, i) => (members.has(i) ? t.id : -1)).filter((x) => x !== -1); });
}

/** Round-robin rounds for positions 0..3. */
const RR: [number, number][][] = [[[0, 3], [1, 2]], [[0, 2], [3, 1]], [[0, 1], [2, 3]]];

/**
 * Where each group's winner and runner-up go in the first playoff round: [slot, side].
 * 8 teams: A1–B2, B1–A2 (semis). 16 teams: A1–B2, C1–D2, B1–A2, D1–C2 (quarters; slots 0,1 feed semi 1, slots 2,3 feed semi 2),
 * so two teams from the same group can only meet in the final.
 */
export function groupFeeds(groups: number): { first: [number, "a" | "b"]; second: [number, "a" | "b"] }[] {
  return groups === 2
    ? [{ first: [0, "a"], second: [1, "b"] }, { first: [1, "a"], second: [0, "b"] }]
    : [{ first: [0, "a"], second: [2, "b"] }, { first: [2, "a"], second: [0, "b"] }, { first: [1, "a"], second: [3, "b"] }, { first: [3, "a"], second: [1, "b"] }];
}

/** Group series (bracket 'G'), then the playoff (bracket 'W'): semis + final for 2 groups, quarters + semis + final for 4. */
export function buildGroups(groups: number[][], opts: { group: GroupSeries; early: number; semis: number; final: number } = { group: "fixed3", early: 5, semis: 5, final: 7 }): SeriesSpec[] {
  if (groups.length !== 2 && groups.length !== 4) throw new Error("Groups need 2 or 4 groups.");
  const out: SeriesSpec[] = [];
  const len = groupLength(opts.group);
  let id = 1;
  groups.forEach((teams, gi) => {
    RR.forEach((pairs, r) => pairs.forEach(([x, y], i) => out.push({
      id: id++, round: r + 1, bracket: "G", slot: gi * 2 + i, grp: GROUP_LETTERS[gi], fixed: len.fixed,
      teamA: teams[x], teamB: teams[y], bestOf: len.bestOf, status: "ready", winner: null, nextWin: null, nextWinSide: null,
    })));
  });
  // Playoff with empty first-round slots; syncGroups fills them as the groups finish.
  const playoff = buildSingleElim(Array.from({ length: groups.length * 2 }, (_, i) => -(i + 1)), { default: opts.early, semis: opts.semis, final: opts.final });
  const shift = id - 1;
  for (const s of playoff) {
    s.id += shift;
    if (s.nextWin !== null) s.nextWin += shift;
    if (s.round === 1) { s.teamA = null; s.teamB = null; }
    s.status = "waiting";
  }
  return [...out, ...playoff];
}

export interface GroupMatch { teamA: number; teamB: number; scoreA: number | null; scoreB: number | null; winner: number | null; forfeit: "a" | "b" | null; bestOf: number; complete: boolean; fixed?: boolean }
export interface Standing { id: number; played: number; w: number; l: number; gw: number; gl: number; gd: number }

/** Group series are a fixed number of games (all played): 3 → 3-0 or 2-1; a tiebreaker (1) → 1-0. */
export function validFixedScore(games: number, a: number, b: number): boolean {
  return Number.isInteger(a) && Number.isInteger(b) && a >= 0 && b >= 0 && a + b === games && a !== b;
}

/**
 * Group table. Order: series wins → head-to-head among the tied teams → game difference → games won.
 * Ties are re-run from the top on each smaller tied set. A forfeit counts as a clean sweep (3-0 in a fixed 3 or a Bo5).
 * With fixed-length series every team plays the same games, so game difference orders exactly like games won.
 * `tie`: teams still level after all of that (only possible as a 3-way cycle) when the tie
 * touches 1st/2nd or the 2nd/3rd cutoff, in draw order. That needs tiebreaker games.
 */
export function standings(ids: number[], matches: GroupMatch[]): { table: Standing[]; tie: number[] | null } {
  const row = new Map(ids.map((id) => [id, { id, played: 0, w: 0, l: 0, gw: 0, gl: 0, gd: 0 }]));
  const done = matches.filter((m) => m.complete && m.winner !== null);
  for (const m of done) {
    const sweep = m.fixed === false ? winsNeeded(m.bestOf) : m.bestOf;
    const [ga, gb] = m.forfeit ? (m.forfeit === "a" ? [0, sweep] : [sweep, 0]) : [m.scoreA ?? 0, m.scoreB ?? 0];
    for (const [id, gf, ga2] of [[m.teamA, ga, gb], [m.teamB, gb, ga]] as const) {
      const r = row.get(id); if (!r) continue;
      r.played++; r.gw += gf; r.gl += ga2; r.gd = r.gw - r.gl;
      if (m.winner === id) r.w++; else r.l++;
    }
  }
  const draw = (a: Standing, b: Standing) => ids.indexOf(a.id) - ids.indexOf(b.id);
  const unresolved: Standing[][] = [];
  const split = (rows: Standing[], key: (r: Standing) => number) => {
    const m = new Map<number, Standing[]>();
    for (const r of rows) (m.get(key(r)) ?? m.set(key(r), []).get(key(r))!).push(r);
    return [...m.keys()].sort((x, y) => y - x).map((k) => m.get(k)!);
  };
  // Rank a set of teams level on series wins.
  const rank = (tied: Standing[]): Standing[] => {
    if (tied.length === 1) return tied;
    const among = new Set(tied.map((r) => r.id));
    const h2h = (r: Standing) => done.filter((m) => m.winner === r.id && among.has(m.teamA) && among.has(m.teamB)).length;
    let parts = split(tied, h2h);
    if (parts.length === 1) parts = split(tied, (r) => r.gd);
    if (parts.length === 1) parts = split(tied, (r) => r.gw);
    if (parts.length === 1) { const t = [...tied].sort(draw); unresolved.push(t); return t; }
    return parts.flatMap(rank);
  };
  const table = split([...row.values()], (r) => r.w).flatMap(rank);
  // Only ties that decide who advances (2nd/3rd) or the semi pairing (1st/2nd) need tiebreaker games.
  const tie = unresolved.find((t) => { const first = table.indexOf(t[0]); return first <= 1 && first + t.length - 1 >= 1; }) ?? null;
  return { table, tie: tie ? tie.map((r) => r.id) : null };
}

// ---------- Swiss (thresholds style): 8 teams → 2 wins / 2 losses, 16 teams → 3 wins / 3 losses ----------
// Teams with the same record play each other each round (no rematches unless unavoidable). Reaching the win
// threshold advances, the loss threshold eliminates. Exactly half advance to a single-elimination playoff.

export const SWISS_SIZES = [8, 16];
export const swissRules = (n: number) => (n === 16 ? { wins: 3, losses: 3, rounds: 5 } : { wins: 2, losses: 2, rounds: 3 });

export interface SwissRecord { id: number; w: number; l: number; gw: number; gl: number; gd: number; buch: number; opps: number[]; status: "active" | "advanced" | "eliminated" }

/** Records from finished Swiss series. `ids` in draw order (the final tiebreak). Buchholz = opponents' total wins. */
export function swissRecords(ids: number[], matches: GroupMatch[], rules = swissRules(ids.length)): Map<number, SwissRecord> {
  const rec = new Map(ids.map((id) => [id, { id, w: 0, l: 0, gw: 0, gl: 0, gd: 0, buch: 0, opps: [] as number[], status: "active" as SwissRecord["status"] }]));
  for (const m of matches.filter((x) => x.complete && x.winner !== null)) {
    const need = winsNeeded(m.bestOf);
    const [ga, gb] = m.forfeit ? (m.forfeit === "a" ? [0, need] : [need, 0]) : [m.scoreA ?? 0, m.scoreB ?? 0];
    for (const [id, opp, gf, gag] of [[m.teamA, m.teamB, ga, gb], [m.teamB, m.teamA, gb, ga]] as const) {
      const r = rec.get(id); if (!r) continue;
      r.opps.push(opp); r.gw += gf; r.gl += gag; r.gd = r.gw - r.gl;
      if (m.winner === id) r.w++; else r.l++;
    }
  }
  for (const r of rec.values()) {
    r.buch = r.opps.reduce((s, o) => s + (rec.get(o)?.w ?? 0), 0);
    r.status = r.w >= rules.wins ? "advanced" : r.l >= rules.losses ? "eliminated" : "active";
  }
  return rec;
}

/** Final order: advanced (fewest losses first), then active, then eliminated (most wins first); then game diff, Buchholz, draw. */
export function swissOrder(ids: number[], rec: Map<number, SwissRecord>): SwissRecord[] {
  const band = (r: SwissRecord) => (r.status === "advanced" ? 0 : r.status === "active" ? 1 : 2);
  return ids.map((id) => rec.get(id)!).sort((a, b) =>
    band(a) - band(b) || (b.w - b.l) - (a.w - a.l) || b.w - a.w || b.gd - a.gd || b.buch - a.buch || ids.indexOf(a.id) - ids.indexOf(b.id));
}

/**
 * Pairings for the next round: active teams grouped by record (best first). Within a group, teams are ranked by
 * Buchholz, game difference, draw order, and the top team meets the lowest it hasn't played (high vs low).
 * An odd group floats its lowest team down. Rematches only if there's no other way.
 */
export function swissPairings(ids: number[], rec: Map<number, SwissRecord>): [number, number][] {
  const active = ids.map((id) => rec.get(id)!).filter((r) => r.status === "active");
  const key = (r: SwissRecord) => `${r.w}-${r.l}`;
  const groups = [...new Set(active.sort((a, b) => b.w - a.w || a.l - b.l).map(key))].map((k) => active.filter((r) => key(r) === k));
  const rank = (g: SwissRecord[]) => [...g].sort((a, b) => b.buch - a.buch || b.gd - a.gd || ids.indexOf(a.id) - ids.indexOf(b.id));
  const played = (a: SwissRecord, b: SwissRecord) => a.opps.includes(b.id);
  // Perfect matching within a group, preferring high vs low; `allowRematch` relaxes the no-rematch rule.
  const match = (g: SwissRecord[], allowRematch: boolean): [number, number][] | null => {
    if (!g.length) return [];
    const [top, ...rest] = g;
    for (let i = rest.length - 1; i >= 0; i--) {
      if (!allowRematch && played(top, rest[i])) continue;
      const sub = match(rest.filter((_, j) => j !== i), allowRematch);
      if (sub) return [[top.id, rest[i].id], ...sub];
    }
    return null;
  };
  const out: [number, number][] = [];
  let carry: SwissRecord[] = [];
  groups.forEach((g0, gi) => {
    let g = rank([...carry, ...g0]);
    carry = [];
    if (g.length % 2 && gi < groups.length - 1) { carry = [g[g.length - 1]]; g = g.slice(0, -1); }
    out.push(...(match(g, false) ?? match(g, true) ?? []));
  });
  return out;
}

/**
 * Swiss bracket at go-live: round 1 (seed i vs seed i + n/2) and an empty single-elimination playoff for the n/2
 * teams that advance (filled in seed order when Swiss finishes). Later rounds are paired as rounds finish.
 */
export function buildSwiss(seeded: number[], swissBo: number, bestOf: { default: number; semis: number; final: number }): SeriesSpec[] {
  const n = seeded.length;
  if (!SWISS_SIZES.includes(n)) throw new Error("Swiss needs exactly 8 or 16 teams.");
  const k = n / 2;
  // Build the playoff with placeholder teams, then empty round 1 (seeds are placed later via swissPlayoffSlots).
  const playoff = buildSingleElim(Array.from({ length: k }, (_, i) => -(i + 1)), bestOf);
  for (const s of playoff) { if (s.round === 1) { s.teamA = null; s.teamB = null; } s.status = "waiting"; }
  let id = playoff.length + 1;
  const r1: SeriesSpec[] = Array.from({ length: k }, (_, i) => ({
    id: id++, round: 1, bracket: "S", slot: i, teamA: seeded[i], teamB: seeded[i + k], bestOf: swissBo, status: "ready", winner: null, nextWin: null, nextWinSide: null,
  }));
  return [...playoff, ...r1];
}

/** Playoff round 1 slots for advanced teams in seed order: slot s gets seeds order[2s] (a) and order[2s+1] (b). */
export function swissPlayoffSlots(advanced: number[]): { slot: number; a: number; b: number }[] {
  const order = seedOrder(advanced.length);
  return Array.from({ length: advanced.length / 2 }, (_, s) => ({ slot: s, a: advanced[order[2 * s] - 1], b: advanced[order[2 * s + 1] - 1] }));
}
