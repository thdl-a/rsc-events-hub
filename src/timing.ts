// Per-request timing, sent as a Server-Timing header so the browser's Network tab shows where the time went:
// total time, the number of D1 queries and the time spent waiting on them, and everything else (mostly the Google Sheet
// and the Worker's own work). A db.batch() counts as one query, as D1 counts it. Nothing here changes what a request does.

export interface Timing { start: number; dbCount: number; dbMs: number }

export const newTiming = (): Timing => ({ start: Date.now(), dbCount: 0, dbMs: 0 });

const UNWRAP = Symbol("unwrap");
const RUNS = new Set(["first", "all", "run", "raw"]);

async function timed<T>(t: Timing, p: () => Promise<T>): Promise<T> {
  const s = Date.now();
  try { return await p(); } finally { t.dbCount++; t.dbMs += Date.now() - s; }
}

function wrapStmt(stmt: D1PreparedStatement, t: Timing): D1PreparedStatement {
  return new Proxy(stmt, {
    get(target, prop) {
      if (prop === UNWRAP) return target;
      const v = Reflect.get(target, prop, target);
      if (typeof v !== "function") return v;
      if (prop === "bind") return (...args: unknown[]) => wrapStmt(v.apply(target, args), t);
      if (RUNS.has(String(prop))) return (...args: unknown[]) => timed(t, () => v.apply(target, args));
      return v.bind(target);
    },
  });
}

const unwrap = (s: D1PreparedStatement): D1PreparedStatement => (s as unknown as Record<symbol, D1PreparedStatement | undefined>)[UNWRAP] ?? s;

const PER_REQUEST = Symbol("perRequest");

/**
 * Within one request, run fn once per key and share the result (e.g. the signed-in user's role, read by several parts
 * of the same request). Only for the per-request database handle from timedDb; anything else runs fn every time, so
 * nothing is ever shared between requests.
 */
export function oncePerRequest<T>(db: D1Database, key: string, fn: () => Promise<T>): Promise<T> {
  const memo = (db as unknown as Record<symbol, Map<string, Promise<unknown>> | undefined>)[PER_REQUEST];
  if (!memo) return fn();
  if (!memo.has(key)) memo.set(key, fn());
  return memo.get(key) as Promise<T>;
}

/** The same database, counting and timing every query made through it during one request. */
export function timedDb(db: D1Database, t: Timing): D1Database {
  const memo = new Map<string, Promise<unknown>>();
  return new Proxy(db, {
    get(target, prop) {
      if (prop === PER_REQUEST) return memo;
      const v = Reflect.get(target, prop, target);
      if (typeof v !== "function") return v;
      if (prop === "prepare") return (q: string) => wrapStmt(v.call(target, q), t);
      if (prop === "batch") return (stmts: D1PreparedStatement[]) => timed(t, () => v.call(target, stmts.map(unwrap)));
      return v.bind(target);
    },
  });
}

/** The Server-Timing header value for this request. */
export function serverTiming(t: Timing): string {
  const total = Date.now() - t.start;
  return `total;dur=${total}, db;dur=${t.dbMs};desc="${t.dbCount} D1 queries", other;dur=${Math.max(0, total - t.dbMs)};desc="Sheet and Worker"`;
}
