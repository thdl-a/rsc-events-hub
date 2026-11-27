// Solo auto-balancing: split players into teams of `size`, every team total <= cap (if set),
// minimizing the spread of team MMR (equal team sizes, so total ∝ average).
// Pure functions, no I/O.

export interface BalancePlayer {
  rscId: string;
  mmr: number | null;
  order: number; // signup order, lower = earlier
}

export interface BalanceResult {
  teams: string[][];
  waitlist: string[]; // in signup order
}

type Score = [overage: number, spread: number, sumsq: number];

function score(totals: number[], cap: number | null): Score {
  let over = 0, max = -Infinity, min = Infinity, sum = 0;
  for (const t of totals) {
    if (cap !== null && t > cap) over += t - cap;
    if (t > max) max = t;
    if (t < min) min = t;
    sum += t;
  }
  const mean = sum / totals.length;
  let sq = 0;
  for (const t of totals) sq += (t - mean) ** 2;
  return [over, max - min, sq];
}

const better = (a: Score, b: Score) => {
  for (let i = 0; i < 3; i++) {
    if (a[i] < b[i] - 1e-9) return true;
    if (a[i] > b[i] + 1e-9) return false;
  }
  return false;
};

/** Partition exactly size*k players into k teams. Snake draft, then pairwise-swap local search. */
export function partition(players: { rscId: string; mmr: number }[], cap: number | null, size = 3): { rscId: string; mmr: number }[][] {
  const k = players.length / size;
  const sorted = [...players].sort((a, b) => b.mmr - a.mmr);
  const teams: { rscId: string; mmr: number }[][] = Array.from({ length: k }, () => []);
  sorted.forEach((p, i) => {
    const round = Math.floor(i / k);
    const pos = i % k;
    teams[round % 2 === 0 ? pos : k - 1 - pos].push(p);
  });
  const totals = teams.map((t) => t.reduce((s, p) => s + p.mmr, 0));
  let cur = score(totals, cap);

  for (let pass = 0; pass < 100; pass++) {
    let improved = false;
    for (let i = 0; i < k; i++) for (let j = i + 1; j < k; j++) for (let a = 0; a < size; a++) for (let b = 0; b < size; b++) {
      const d = teams[j][b].mmr - teams[i][a].mmr;
      if (d === 0) continue;
      totals[i] += d; totals[j] -= d;
      const s = score(totals, cap);
      if (better(s, cur)) {
        [teams[i][a], teams[j][b]] = [teams[j][b], teams[i][a]];
        cur = s;
        improved = true;
      } else {
        totals[i] -= d; totals[j] += d;
      }
    }
    if (!improved) break;
  }
  return teams;
}

export function balance(players: BalancePlayer[], cap: number | null, size = 3): BalanceResult {
  const byOrder = [...players].sort((a, b) => a.order - b.order);
  const waitlist = new Set<string>(byOrder.filter((p) => p.mmr === null).map((p) => p.rscId)); // no MMR → can't place
  let pool = byOrder.filter((p) => p.mmr !== null) as { rscId: string; mmr: number; order: number }[];

  // Anyone who can't fit even with the lowest-MMR teammates can never be placed.
  if (cap !== null && pool.length >= size) {
    const lows = [...pool].sort((a, b) => a.mmr - b.mmr);
    pool = pool.filter((p) => {
      const others = lows.filter((q) => q.rscId !== p.rscId);
      const ok = p.mmr + others.slice(0, size - 1).reduce((s, q) => s + q.mmr, 0) <= cap;
      if (!ok) waitlist.add(p.rscId);
      return ok;
    });
  }

  for (;;) {
    const k = Math.floor(pool.length / size);
    if (k === 0) {
      pool.forEach((p) => waitlist.add(p.rscId));
      return { teams: [], waitlist: byOrder.filter((p) => waitlist.has(p.rscId)).map((p) => p.rscId) };
    }
    // Count trim: latest signups wait.
    const active = pool.slice(0, size * k);
    const teams = partition(active, cap, size);
    const overTeams = cap === null ? [] : teams.filter((t) => t.reduce((s, p) => s + p.mmr, 0) > cap);
    if (!overTeams.length) {
      pool.slice(size * k).forEach((p) => waitlist.add(p.rscId));
      return {
        teams: teams.map((t) => t.map((p) => p.rscId)),
        waitlist: byOrder.filter((p) => waitlist.has(p.rscId)).map((p) => p.rscId),
      };
    }
    // Still over cap: the highest-MMR player in an over-cap team can't fit → waitlist, retry.
    const worst = overTeams.flat().reduce((m, p) => (p.mmr > m.mmr ? p : m));
    waitlist.add(worst.rscId);
    pool = pool.filter((p) => p.rscId !== worst.rscId);
  }
}

export { teamNames } from "./names";
