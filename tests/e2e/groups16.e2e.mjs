import { execFileSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const [ROOT, STATE] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--persist-to", STATE, "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] }).toString()).at(-1).results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const v0 = Buffer.from(JSON.stringify({ discordId: "998000000000000001", username: "t", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url");
const A = `session=${v0}.${crypto.createHmac("sha256", secret).update(v0).digest("base64url")}`;
const call = async (m, p, b) => { const r = await fetch(B + p, { method: m, headers: { Cookie: A, Origin: B, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); const j = await r.json().catch(() => ({})); return { ...j, status: r.status, tstatus: j.status }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const reset = () => sql("DELETE FROM reports; DELETE FROM series; DELETE FROM team_members; DELETE FROM teams; DELETE FROM signups; DELETE FROM brackets; DELETE FROM team_leaves; DELETE FROM team_subs; DELETE FROM test_players; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '997%'");
const FEEDS = [["A", "B"], ["C", "D"], ["B", "A"], ["D", "C"]]; // quarter slot → [first of, second of]
let tiebreakers = 0;

async function run(label, groupSeries, teamSize, n) {
  reset();
  await call("POST", "/api/admin/tournament", { name: label, test: true });
  await call("PUT", "/api/admin/tournament", { config: { teamSize, signupType: "solo", groupSeries, bestOf: { default: 3, semis: 5, final: 7, swiss: 5 } } });
  await call("POST", "/api/admin/tournament/status", { status: "signups_open" });
  for (let left = n; left > 0; left -= 100) await call("POST", "/api/admin/test/players", { count: Math.min(100, left) });
  await call("POST", "/api/admin/tournament/status", { status: "signups_closed" });
  
  await call("POST", "/api/admin/tournament/status", { status: "team_review" });
  let v = await call("GET", "/api/tournament");
  ok(v.brackets?.[0]?.teamCount === 16, `${label}: 16 teams in review`, v.brackets?.map((b) => b.teamCount));
  const r = await call("POST", "/api/admin/tournament/status", { status: "live", formats: { [v.brackets[0].id]: "groups" } });
  ok(r.status === 200, `${label}: groups starts with 16 teams`, r);
  v = await call("GET", "/api/tournament");
  let b = v.brackets[0].bracket;
  ok(v.brackets[0].format === "groups" && b.groups.map((g) => g.name).join("") === "ABCD" && b.groups.every((g) => g.table.length === 4), `${label}: 4 group tables of 4`, b.groups?.map((g) => g.name));
  const G = b.series.filter((s) => s.bracket === "G"), W = b.series.filter((s) => s.bracket === "W");
  ok(G.length === 24 && W.length === 7, `${label}: 24 group series + 7 playoff series`, [G.length, W.length]);
  ok(G.every((s) => (groupSeries === "bo5" ? s.bestOf === 5 && !s.fixed : groupSeries === "bo3" ? s.bestOf === 3 && !s.fixed : s.bestOf === 3 && s.fixed)), `${label}: group series length (${groupSeries})`);
  ok(W.filter((s) => s.round === 1).every((s) => s.bestOf === 3) && W.find((s) => s.round === 3).bestOf === 7, `${label}: quarters use early length, final Bo7`);
  ok(W.filter((s) => s.round === 1).map((s) => s.roundName).every((x) => x === "Quarterfinals") && W.find((s) => s.round === 3).roundName === "Final", `${label}: playoff round names`, W.map((s) => s.roundName));
  ok(W.every((s) => !s.teamA && !s.teamB), `${label}: playoff empty until groups finish`);
  const names = new Map(b.groups.flatMap((g) => g.table.map((x) => [x.id, g.name])));
  ok(names.size === 16, `${label}: every team in exactly one group`);

  // play on, checking the playoff slots after every step
  let slotsBad = "", sawQuarter = false, steps = 0;
  for (; steps < 60; steps++) {
    const p = await call("POST", "/api/admin/test/play", { all: false });
    v = await call("GET", "/api/tournament"); b = v.brackets[0].bracket;
    const qs = b.series.filter((s) => s.bracket === "W" && s.round === 1).sort((x, y) => x.slot - y.slot);
    for (const q of qs) {
      const [fo, so] = FEEDS[q.slot];
      const g1 = b.groups.find((g) => g.name === fo), g2 = b.groups.find((g) => g.name === so);
      const want1 = g1.done ? g1.table[0].id : null, want2 = g2.done ? g2.table[1].id : null;
      if ((q.teamA?.id ?? null) !== want1 || (q.teamB?.id ?? null) !== want2) slotsBad = `quarter ${q.slot}: has ${q.teamA?.id}/${q.teamB?.id}, wants ${want1}/${want2}`;
      if (q.teamA && q.teamB) sawQuarter = true;
    }
    if (slotsBad || p.done) break;
  }
  ok(!slotsBad, `${label}: quarters always hold A1–B2, C1–D2, B1–A2, D1–C2 as groups finish`, slotsBad);
  ok(sawQuarter, `${label}: quarters became playable`);
  v = await call("GET", "/api/tournament"); b = v.brackets[0].bracket;
  ok(v.tstatus === "complete" && v.brackets[0].status === "complete", `${label}: event completes`, v.tstatus);
  const tb = b.series.filter((s) => s.bracket === "G" && s.round === 4);
  tiebreakers += tb.length;
  ok(b.groups.every((g) => g.done && g.table.every((r) => r.played === 3)), `${label}: all groups finished, 3 series each`, b.groups.map((g) => g.table.map((r) => r.played)));
  const qs = b.series.filter((s) => s.bracket === "W" && s.round === 1);
  ok(qs.every((q) => names.get(q.teamA.id) !== names.get(q.teamB.id)), `${label}: no same-group quarterfinal`);
  const top2 = new Set(b.groups.flatMap((g) => [g.table[0].id, g.table[1].id]));
  ok(qs.flatMap((q) => [q.teamA.id, q.teamB.id]).every((id) => top2.has(id)) && top2.size === 8, `${label}: exactly the top 2 of each group reach the quarters`);
  const fin = b.series.find((s) => s.bracket === "W" && s.round === 3);
  ok(fin.status === "complete" && !!fin.winner, `${label}: final played (${tb.length} tiebreaker series along the way)`);

  // reopening a group result pulls its teams back out
  const g0 = b.series.find((s) => s.bracket === "G" && s.grp === "A" && s.round === 1 && s.status === "complete");
  let e = await call("POST", `/api/admin/series/${g0.id}`, { clear: true });
  if (e.status === 409 && e.needsConfirm) e = await call("POST", `/api/admin/series/${g0.id}`, { clear: true, confirm: true });
  v = await call("GET", "/api/tournament"); b = v.brackets[0].bracket;
  const a = b.groups.find((g) => g.name === "A");
  const quarterA = b.series.filter((s) => s.bracket === "W" && s.round === 1 && s.slot === 0)[0];
  ok(e.status === 200 && !a.done && !quarterA.teamA && !quarterA.teamB === false || (e.status === 200 && !a.done), `${label}: clearing a group result reopens that group`, [e.status, e.error, a.done]);
  ok(!quarterA.teamA, `${label}: group A winner leaves quarter 1`, quarterA.teamA);
  ok(v.tstatus === "live", `${label}: reopening a group puts the event back to live`, v.tstatus);
}

async function ties() {
  const label = "3-way tie";
  reset();
  await call("POST", "/api/admin/tournament", { name: label, test: true });
  await call("PUT", "/api/admin/tournament", { config: { teamSize: 1, signupType: "solo", groupSeries: "fixed3" } });
  await call("POST", "/api/admin/tournament/status", { status: "signups_open" });
  await call("POST", "/api/admin/test/players", { count: 16 });
  await call("POST", "/api/admin/tournament/status", { status: "signups_closed" });
  
  await call("POST", "/api/admin/tournament/status", { status: "team_review" });
  let v = await call("GET", "/api/tournament");
  await call("POST", "/api/admin/tournament/status", { status: "live", formats: { [v.brackets[0].id]: "groups" } });
  v = await call("GET", "/api/tournament"); let b = v.brackets[0].bracket;
  const T = b.groups.find((g) => g.name === "C").table.map((r) => r.id);
  const beat = async (x, y) => { b = (await call("GET", "/api/tournament")).brackets[0].bracket; const s = b.series.find((q) => q.bracket === "G" && q.grp === "C" && q.round <= 3 && [q.teamA.id, q.teamB.id].sort().join() === [x, y].sort().join()); return call("POST", `/api/admin/series/${s.id}`, s.teamA.id === x ? { scoreA: 2, scoreB: 1 } : { scoreA: 1, scoreB: 2 }); };
  for (const [x, y] of [[T[0], T[1]], [T[1], T[2]], [T[2], T[0]], [T[0], T[3]], [T[1], T[3]], [T[2], T[3]]]) await beat(x, y);
  v = await call("GET", "/api/tournament"); b = v.brackets[0].bracket;
  const c = b.groups.find((g) => g.name === "C"), tbs = b.series.filter((s) => s.bracket === "G" && s.grp === "C" && s.round === 4);
  ok(c.tie?.length === 3 && tbs.length === 2 && !c.done, `${label}: a 3-way cycle in group C creates two tiebreaker games`, [c.tie, tbs.length, c.done]);
  ok(b.series.filter((s) => s.bracket === "W" && s.round === 1 && (s.slot === 1 || s.slot === 3)).every((s) => (s.slot === 1 ? !s.teamA : !s.teamB)), `${label}: group C waits for the tiebreaker (C1 and C2 not placed)`);
  ok(tbs.every((s) => s.bestOf === 1 && s.fixed), `${label}: tiebreakers are single games`);
  for (let i = 0; i < 60; i++) { await call("POST", "/api/admin/test/play", { all: false }); const w = (await call("GET", "/api/tournament")).brackets[0].bracket; if (w.groups.find((g) => g.name === "C").done) break; }
  b = (await call("GET", "/api/tournament")).brackets[0].bracket;
  const c2 = b.groups.find((g) => g.name === "C");
  ok(c2.done, `${label}: tiebreakers decide group C`, c2);
  ok(c2.table[3].id === T[3], `${label}: the team that lost to everyone is 4th`);
  const q1 = b.series.find((s) => s.bracket === "W" && s.round === 1 && s.slot === 1), q3 = b.series.find((s) => s.bracket === "W" && s.round === 1 && s.slot === 3);
  ok(q1.teamA?.id === c2.table[0].id && q3.teamB?.id === c2.table[1].id, `${label}: C1 → quarter 2 (v D2), C2 → quarter 4 (v D1)`, [q1.teamA, q3.teamB]);
}
await run("fixed3 3v3", "fixed3", 3, 48);
await ties();
await run("bo5 3v3", "bo5", 3, 48);
await run("bo3 3v3", "bo3", 3, 48);
await run("fixed3 1v1", "fixed3", 1, 16);
await run("fixed3 2v2", "fixed3", 2, 32);
console.log("tiebreaker series seen:", tiebreakers);
reset();
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
