// Tier/division split: which bracket a player or team belongs in, and how small groups merge. Pure, no I/O.
//
// Keys are the units a split works in, high → low:
//   none     → ["all"]
//   division → ["upper", "mid", "lower"] (from the tier order: top 3 Upper, bottom 3 Lower, rest Mid)
//   tier     → the tier order itself
// A bracket covers a run of adjacent offered keys, e.g. ["Legend", "Premier"].

export type Split = "none" | "division" | "tier";
export const SPLITS: Split[] = ["none", "division", "tier"];
export const DIVISION_KEYS = ["upper", "mid", "lower"] as const;
export const DIVISION_LABEL: Record<string, string> = { upper: "Upper", mid: "Mid", lower: "Lower" };
/** A bracket must have at least this many teams, unless it's the only bracket. */
export const MIN_BRACKET_TEAMS = 4;

const tierIdx = (order: string[], t: string | null) => (t ? order.findIndex((x) => x.toLowerCase() === t.toLowerCase()) : -1);

/** Division of a tier (null if the tier isn't in the tier order). */
export function divisionOf(order: string[], tier: string | null): "upper" | "mid" | "lower" | null {
  const i = tierIdx(order, tier);
  if (i < 0) return null;
  if (i < 3) return "upper";
  if (i >= order.length - 3) return "lower";
  return "mid";
}

/** All keys for a split, high → low. */
export function splitKeys(split: Split, order: string[]): string[] {
  if (split === "division") return [...DIVISION_KEYS];
  if (split === "tier") return [...order];
  return ["all"];
}

/** A player's key from their tier. null = tier unknown (or not in the tier order). */
export function keyOf(split: Split, order: string[], tier: string | null): string | null {
  if (split === "none") return "all";
  if (split === "division") return divisionOf(order, tier);
  const i = tierIdx(order, tier);
  return i < 0 ? null : order[i];
}

/** Offered keys in high → low order. `offered` null/empty = all. Unknown keys are ignored. */
export function offeredKeys(split: Split, order: string[], offered: string[] | null): string[] {
  const all = splitKeys(split, order);
  if (!offered?.length) return all;
  const want = new Set(offered.map((k) => k.toLowerCase()));
  return all.filter((k) => want.has(k.toLowerCase()));
}

/** Highest (strongest) of several keys. null if any is unknown. */
export function highestKey(split: Split, order: string[], keys: (string | null)[]): string | null {
  if (keys.some((k) => k === null)) return null;
  const all = splitKeys(split, order);
  return [...keys].sort((a, b) => all.indexOf(a!) - all.indexOf(b!))[0] ?? null;
}

/**
 * Where an entry with `key` plays: its own key if offered, otherwise the nearest higher offered key
 * (lower levels may play up, never down). null = nowhere (key unknown, or above every offered key).
 */
export function assignKey(split: Split, order: string[], offered: string[], key: string | null): string | null {
  if (key === null) return null;
  if (split === "none") return "all";
  const all = splitKeys(split, order);
  const mine = all.indexOf(key);
  if (mine < 0) return null;
  for (let i = mine; i >= 0; i--) if (offered.includes(all[i])) return all[i];
  return null;
}

export function keyLabel(split: Split, key: string): string {
  if (split === "division") return DIVISION_LABEL[key] ?? key;
  if (key === "all") return "Main";
  return key;
}

/** "Legend + Premier", "Upper", "Main". */
export function bracketName(split: Split, keys: string[]): string {
  return keys.map((k) => keyLabel(split, k)).join(" + ");
}

export interface KeyCount { premade: number; solos: number }

/** Teams a run of keys would make: premade teams + solos grouped into teams of `size`. */
export function teamsFor(keys: string[], counts: Map<string, KeyCount>, size: number): number {
  let premade = 0, solos = 0;
  for (const k of keys) { premade += counts.get(k)?.premade ?? 0; solos += counts.get(k)?.solos ?? 0; }
  return premade + Math.floor(solos / size);
}

/**
 * Default grouping at team review. Each offered key with entries starts as its own bracket; while some bracket
 * has fewer than MIN_BRACKET_TEAMS teams (and there's more than one), the smallest merges with the smaller of its
 * neighbours (ties go upward). Keys with no entries are skipped, so "adjacent" means adjacent among keys in play.
 */
export function autoGroup(offered: string[], counts: Map<string, KeyCount>, size: number, min = MIN_BRACKET_TEAMS): string[][] {
  const has = (k: string) => (counts.get(k)?.premade ?? 0) + (counts.get(k)?.solos ?? 0) > 0;
  const groups = offered.filter(has).map((k) => [k]);
  if (!groups.length) return [offered.slice(0, 1)].filter((g) => g.length);
  const n = (g: string[]) => teamsFor(g, counts, size);
  while (groups.length > 1) {
    let worst = -1;
    groups.forEach((g, i) => { if (n(g) < min && (worst < 0 || n(g) < n(groups[worst]))) worst = i; });
    if (worst < 0) break;
    const up = worst - 1, down = worst + 1;
    const into = up < 0 ? down : down >= groups.length ? up : n(groups[down]) < n(groups[up]) ? down : up;
    const [a, b] = [Math.min(worst, into), Math.max(worst, into)];
    groups.splice(a, 2, [...groups[a], ...groups[b]]);
  }
  return groups;
}
