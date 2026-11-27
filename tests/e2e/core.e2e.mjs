import { execSync } from "node:child_process";
import fs from "node:fs";
import crypto from "node:crypto";
const __D = (() => { const H = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
  const fwd = (m) => { while (H(m) < 12) m += 1800e3; return m; }; const now = Date.now(); const slot = Math.floor(now / 1800e3) * 1800e3;
  let open = slot; while (H(open) < 12) open -= 1800e3; const close = fwd(slot + 3600e3), cc = fwd(slot + 3600e3), start = fwd(Math.max(close, cc) + 3600e3);
  const I = (m) => new Date(m).toISOString(); return { startTime: I(start), signupClose: I(close), withdrawDeadline: I(close), checkinOpen: I(open), checkinClose: I(cc) }; })();

const ROOT = process.argv[2]; process.chdir(ROOT);
const B = "http://localhost:8788";
const sql = (q) => JSON.parse(execSync(`npx wrangler d1 execute events --local --persist-to ${process.argv[3]} --json --command ${JSON.stringify(q)}`, { stdio: ["ignore", "pipe", "ignore"] }).toString())[0].results;
const secret = fs.readFileSync(".dev.vars", "utf8").match(/SESSION_SECRET=(.*)/)[1].trim();
const mint = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "t", exp: Math.floor(Date.now() / 1000) + 900 })).toString("base64url"); return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const call = async (who, method, path, body) => { const r = await fetch(B + path, { method, headers: { Cookie: who, Origin: B, ...(body ? { "Content-Type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, ...(await r.json()) }; };
let fails = 0; const ok = (c, m, extra = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(extra).slice(0, 300)}`); if (!c) fails++; };

// --- fixtures: 12 fake discord accounts linked to real Contracts players with MMR (local only) ---
const adminId = sql("SELECT discord_id FROM admins LIMIT 1")[0].discord_id;
const adminRsc = sql(`SELECT rsc_id FROM links WHERE discord_id='${adminId}'`)[0]?.rsc_id;
const sheetId = sql("SELECT contracts_sheet_id s FROM settings")[0].s;
const csv = await (await fetch(`https://docs.google.com/spreadsheets/d/${sheetId}/gviz/tq?tqx=out:csv&sheet=Contracts`)).text();
const rows = csv.split("\n").slice(1).map((l) => l.split('","').map((x) => x.replace(/"/g, "")));
const pick = rows.filter((r) => /^RSC\d+$/.test(r[0]) && r[0] !== adminRsc && Number(r[5]) > 0 && r[9]).slice(0, 12);
const players = pick.map((r, i) => ({ discord: String(100000000000000001n + BigInt(i)), rsc: r[0], mmr: Number(r[5]) }));
sql("DELETE FROM team_members; DELETE FROM reports; DELETE FROM series; DELETE FROM teams; DELETE FROM brackets; DELETE FROM signups; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '1000000000000000%'");
sql(players.map((p) => `INSERT INTO links (discord_id, rsc_id) VALUES ('${p.discord}','${p.rsc}')`).join(";"));
const A = mint(adminId); const P = players.map((p) => mint(p.discord));
const iso = (s) => new Date(Date.now() + s * 1000).toISOString();
const dates = { startTime: __D.startTime, signupClose: __D.signupClose, withdrawDeadline: __D.withdrawDeadline, checkinOpen: __D.checkinOpen, checkinClose: __D.checkinClose };

try {
  // ===== SOLO =====
  await call(A, "POST", "/api/admin/tournament", { name: "Solo Test" });
  await call(A, "PUT", "/api/admin/tournament", { config: { ...dates, tier: null, mmrCap: null, signupType: "solo" } });
  await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
  for (let i = 0; i < 11; i++) await call(P[i], "POST", "/api/tournament/signup");
  let v = await call(A, "GET", "/api/tournament");
  ok(v.signupCount === 11, "solo: 11 signed up");
  ok((await call(P[0], "POST", "/api/tournament/team", { name: "x", members: [] })).status === 400, "solo: team create rejected");
  await call(A, "POST", "/api/admin/tournament/status", { status: "signups_closed" });
  const r1 = await call(A, "POST", "/api/admin/tournament/status", { status: "team_review" });
  ok(r1.ok, "solo: signups closed -> team_review", r1);
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams.length === 3 && v.teams.every((t) => t.members.length === 3), "solo: 11 signed up (no check-in) -> 3 teams of 3", v.teams);
  ok(v.waitlist.length === 2 && v.dropped.length === 0, `solo: 2 waitlist (latest), nobody dropped`, { w: v.waitlist.length, d: v.dropped.length });
  const latest = [players[9].rsc, players[10].rsc].sort().join();
  ok(v.waitlist.map((p) => p.rscId).sort().join() === latest, "solo: waitlist = 2 latest signups");
  ok(v.teams.every((t) => t.name && t.issues.length === 0), "solo: teams named, no issues", v.teams.map((t) => t.issues));
  const pub = await call(P[0], "GET", "/api/tournament");
  ok(pub.teams[0].members[0].mmr === undefined && pub.teams[0].members[0].rscId === undefined, "public view hides MMR/RSC IDs");
  // swap across teams
  const [t1, t2] = v.teams; const a = t1.members[0].rscId, b = t2.members[0].rscId;
  ok((await call(A, "POST", "/api/admin/review/swap", { a, b })).ok, "review: swap across teams");
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams.find((t) => t.id === t1.id).members.some((m) => m.rscId === b), "review: swap applied");
  // swap team player with waitlist
  const w = v.waitlist[0].rscId;
  ok((await call(A, "POST", "/api/admin/review/swap", { a, b: w })).ok, "review: swap team <-> waitlist");
  v = await call(A, "GET", "/api/tournament");
  ok(v.waitlist.some((p) => p.rscId === a) && v.teams.some((t) => t.members.some((m) => m.rscId === w)), "review: waitlist player in, team player benched");
  // bench + place
  const bench = v.teams[0].members[1].rscId;
  ok((await call(A, "POST", "/api/admin/review/bench", { rscId: bench })).ok, "review: bench");
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams[0].issues.some((x) => x.startsWith("Needs 3")), "review: benched team flagged 'Needs 3'");
  const spare = v.waitlist.find((p) => p.rscId !== bench).rscId;
  ok((await call(A, "POST", "/api/admin/review/place", { rscId: spare, teamId: v.teams[0].id })).ok, "review: place waitlisted player as sub");
  ok((await call(A, "POST", "/api/admin/review/place", { rscId: bench, teamId: v.teams[0].id })).status === 400, "review: place on full team rejected");
  // rebalance with cap
  const capped = await call(A, "POST", "/api/admin/review/rebalance");
  ok(capped.ok, "review: rebalance");
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams.length === 3 && v.waitlist.length === 2, `review: rebalance uses all 11 -> 3 teams + 2 waitlist`, { t: v.teams.length, w: v.waitlist.length });
  // drop team
  ok((await call(A, "DELETE", `/api/admin/review/teams/${v.teams[0].id}`)).ok, "review: drop team");
  // undo back to check-in
  ok((await call(A, "POST", "/api/admin/tournament/status", { status: "signups_closed" })).ok, "review -> signups closed undo");
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams.length === 0 && v.signupCount === 8 && v.dropped.length === 3, "undo: teams cleared, waitlist back, the dropped team stays dropped", { t: v.teams.length, n: v.signupCount, d: v.dropped.length });
  ok((await call(A, "POST", "/api/admin/tournament/status", { status: "live" })).status === 400, "can't go live yet (step 6)");

  // cap balance via fresh review with tight cap
  await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
  const ms = players.slice(0, 8).map((p) => p.mmr).sort((x, y) => x - y);
  const cap = ms[0] + ms[1] + ms[7]; // forces some exclusion likely
  await call(A, "PUT", "/api/admin/tournament", { config: { mmrCap: cap } });
  await call(A, "POST", "/api/admin/tournament/status", { status: "signups_closed" });
  await call(A, "POST", "/api/admin/tournament/status", { status: "team_review" });
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams.every((t) => t.total <= cap), `cap ${cap}: every team total ≤ cap (${v.teams.map((t) => t.total).join(",")}), waitlist ${v.waitlist.length}`);

  // reset
  sql("DELETE FROM team_members; DELETE FROM reports; DELETE FROM series; DELETE FROM teams; DELETE FROM brackets; DELETE FROM signups; DELETE FROM tournament");

  // ===== FULL TEAM =====
  await call(A, "POST", "/api/admin/tournament", { name: "Team Test" });
  await call(A, "PUT", "/api/admin/tournament", { config: { ...dates, signupType: "team", teamJoin: "invite", mmrCap: null } });
  await call(A, "POST", "/api/admin/tournament/status", { status: "signups_open" });
  const R = players.map((p) => p.rsc);
  ok((await call(P[0], "POST", "/api/tournament/signup")).status === 400, "team: solo signup rejected");
  ok((await call(P[0], "POST", "/api/tournament/team", { name: "Alpha", members: [R[1]] })).status === 400, "team: needs 2 teammates");
  ok((await call(P[0], "POST", "/api/tournament/team", { name: "Alpha", members: [R[1], "RSC000000000"] })).status === 400, "team: unlinked teammate rejected");
  const c1 = await call(P[0], "POST", "/api/tournament/team", { name: "Alpha", members: [R[1], R[2]] });
  ok(c1.ok, "team: create Alpha", c1);
  ok((await call(P[3], "POST", "/api/tournament/team", { name: "alpha", members: [R[4], R[5]] })).status === 409, "team: duplicate name rejected");
  const c2 = await call(P[3], "POST", "/api/tournament/team", { name: "Bravo", members: [R[1], R[5]] });
  ok(c2.ok, "team: invited-but-not-accepted player can be invited elsewhere");
  let me1 = (await call(P[1], "GET", "/api/tournament")).me;
  ok(me1.invites.length === 2, "team: P1 sees 2 invites", me1.invites);
  ok((await call(P[1], "POST", `/api/tournament/invites/${c1.teamId}/accept`)).ok, "team: P1 accepts Alpha");
  me1 = (await call(P[1], "GET", "/api/tournament")).me;
  ok(me1.teamId === c1.teamId && me1.invites.length === 0, "team: P1 on Alpha, other invite cleared");
  ok((await call(P[2], "POST", `/api/tournament/invites/${c1.teamId}/decline`)).ok, "team: P2 declines");
  ok((await call(P[0], "POST", "/api/tournament/team/invite", { rscId: R[6] })).ok, "team: re-invite replacement");
  ok((await call(P[6], "POST", `/api/tournament/invites/${c1.teamId}/accept`)).ok, "team: replacement accepts");
  ok((await call(P[0], "POST", "/api/tournament/team/invite", { rscId: R[7] })).status === 400, "team: full team can't invite");
  // cap check on accept: tighten cap below Bravo's total, then accept fails
  const bravoTotal = players[3].mmr + players[1].mmr + players[5].mmr;
  await call(A, "PUT", "/api/admin/tournament", { config: { mmrCap: players[3].mmr + players[5].mmr - 1 } });
  ok((await call(P[5], "POST", `/api/tournament/invites/${c2.teamId}/accept`)).status === 403, "team: accept re-checks MMR cap");
  await call(A, "PUT", "/api/admin/tournament", { config: { mmrCap: null } });
  // withdraw whole team via any member
  ok((await call(P[3], "DELETE", "/api/tournament/signup")).ok, "team: Bravo creator withdraws team");
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams.length === 1 && v.teams[0].name === "Alpha", "team: only Alpha remains", v.teams.map((t) => t.name));
  // no check-in: a full team is ready as signed up; staff bench a no-show and sub in someone else
  await call(A, "POST", "/api/admin/tournament/status", { status: "signups_closed" });
  await call(A, "POST", "/api/admin/tournament/status", { status: "team_review" });
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams[0].issues.length === 0 && !v.teams[0].members.some((m) => "checkedIn" in m), "team review: full team ready with no check-in", v.teams[0].issues);
  const noShow = v.teams[0].members[2].rscId;
  await call(A, "POST", "/api/admin/review/bench", { rscId: noShow });
  ok((await call(A, "POST", "/api/admin/review/place", { rscId: R[9], teamId: v.teams[0].id })).ok, "team review: admin subs in a non-signed-up player");
  v = await call(A, "GET", "/api/tournament");
  ok(v.teams[0].issues.length === 0, "team review: issues resolved", v.teams[0].issues);
} finally {
  sql("DELETE FROM team_members; DELETE FROM reports; DELETE FROM series; DELETE FROM teams; DELETE FROM brackets; DELETE FROM signups; DELETE FROM tournament; DELETE FROM links WHERE discord_id LIKE '1000000000000000%'");
  console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED"); console.log("local test data cleaned");
}
