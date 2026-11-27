// Final placements for a finished bracket, any format. Pure, no I/O.
//
// Playoff teams (everyone in single/double elimination) are ranked by how late they were knocked out: the champion,
// the final loser, then each earlier knockout round as a tied group ("3rd–4th", "5th–8th"). Teams that didn't reach
// the playoff (groups, Swiss) come after, in the stage order given (tied groups again).

export interface PlacementSeries {
  bracket: string;            // W | L | GF | G | S
  round: number;
  teamA: number | null;
  teamB: number | null;
  winner: number | null;
  status: string;
  nextWin: number | null;
  nextLose: number | null;
}

export interface Placement { place: number; label: string }

export const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};
const label = (place: number, size: number) => (size > 1 ? `${ordinal(place)}–${ordinal(place + size - 1)}` : ordinal(place));

/**
 * `stageOrder`: teams that didn't reach the playoff, best first, as tied groups (e.g. groups: [[A3, B3], [A4, B4]]).
 * Returns null if the bracket isn't finished.
 */
export function placements(series: PlacementSeries[], stageOrder: number[][] = []): Map<number, Placement> | null {
  const ko = series.filter((s) => ["W", "L", "GF"].includes(s.bracket) && s.status !== "bye");
  const final = ko.find((s) => s.bracket === "GF") ?? ko.filter((s) => s.bracket === "W" && s.nextWin === null).sort((a, b) => b.round - a.round)[0];
  if (!final || final.status !== "complete" || final.winner === null) return null;
  const champion = final.winner;
  // Knockout depth: the grand final is last; otherwise later rounds of the same bracket are deeper.
  const depth = (s: PlacementSeries) => (s.bracket === "GF" ? 10_000 : s === final ? 9_999 : s.round);
  const out = new Map<number, number>(); // team → depth of the series that eliminated it
  for (const s of ko) {
    if (s.status !== "complete" || s.winner === null || s.teamA === null || s.teamB === null) continue;
    if (s.nextLose !== null) continue; // losing here isn't elimination (double elimination upper bracket)
    const loser = s.winner === s.teamA ? s.teamB : s.teamA;
    out.set(loser, depth(s));
  }
  const res = new Map<number, Placement>();
  res.set(champion, { place: 1, label: "1st" });
  let next = 2;
  const byDepth = new Map<number, number[]>();
  for (const [t, d] of out) if (t !== champion) (byDepth.get(d) ?? byDepth.set(d, []).get(d)!).push(t);
  for (const d of [...byDepth.keys()].sort((a, b) => b - a)) {
    const g = byDepth.get(d)!;
    for (const t of g) res.set(t, { place: next, label: label(next, g.length) });
    next += g.length;
  }
  for (const g0 of stageOrder) {
    const g = g0.filter((t) => !res.has(t));
    if (!g.length) continue;
    for (const t of g) res.set(t, { place: next, label: label(next, g.length) });
    next += g.length;
  }
  return res;
}

export interface PointsConfig { first: number; second: number; top4: number; top8: number; played: number; series_win: number }
export const DEFAULT_POINTS: PointsConfig = { first: 100, second: 70, top4: 50, top8: 35, played: 20, series_win: 5 };

/** Points for one result: placement bucket + a bonus per series won. */
export function pointsFor(place: number, seriesWon: number, p: PointsConfig): number {
  const base = place === 1 ? p.first : place === 2 ? p.second : place <= 4 ? p.top4 : place <= 8 ? p.top8 : p.played;
  return base + seriesWon * p.series_win;
}
