#!/usr/bin/env node
// LOCAL DEV ONLY: fake player accounts for testing signups, withdrawals and team review.
// Fake Discord IDs (999000000000000xxx) are linked to real Contracts players with MMR,
// read at runtime from the sheet configured in your local D1. Nothing here touches --remote.
//
// Needs `npm run dev` running (actions go through the real API, so all rules apply).
//
//   npm run fake -- add 12        link 12 fake accounts
//   npm run fake -- list          show fake accounts
//   npm run fake -- signup [n]    solo: first n (default all) fake players sign up
//   npm run fake -- teams [n]     full-team/mixed: first n free fake players form teams (create + accept)
//   npm run fake -- remove        delete fake accounts and their signups/teams
//   npm run fake -- status <s>    set tournament status as admin (signups_open, signups_closed, team_review, live, ...)
//   npm run fake -- dates         set the current tournament's dates so signups are open now (close in ~2h)

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(path.join(path.dirname(fileURLToPath(import.meta.url)), ".."));
const BASE = process.env.BASE_URL || "http://localhost:8787";
const PREFIX = "999000000000000";
const fakeId = (i) => PREFIX + String(i + 1).padStart(3, "0");

function sql(q) {
  const out = execFileSync("npx", ["wrangler", "d1", "execute", "events", "--local", "--json", "--command", q], { stdio: ["ignore", "pipe", "ignore"] });
  return JSON.parse(out.toString())[0].results;
}

const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)?.[1]?.trim();
if (!secret) throw new Error("SESSION_SECRET missing from .dev.vars");
function cookie(discordId) {
  const v = Buffer.from(JSON.stringify({ discordId, username: `fake-${discordId.slice(-3)}`, exp: Math.floor(Date.now() / 1000) + 3600 })).toString("base64url");
  return `session=${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`;
}
async function call(discordId, method, p, body) {
  const res = await fetch(BASE + p, {
    method,
    headers: { Cookie: cookie(discordId), Origin: BASE, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, ...(await res.json().catch(() => ({}))) };
}

const fakes = () => sql(`SELECT discord_id AS d, rsc_id AS r FROM links WHERE discord_id LIKE '${PREFIX}%' ORDER BY discord_id`);

function parseCsv(text) {
  const rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  return rows;
}

async function serverUp() {
  try { await fetch(BASE + "/api/me"); return true; } catch { return false; }
}

const [cmd, arg] = process.argv.slice(2);
const n = arg ? Number(arg) : Infinity;

if (cmd === "add") {
  const count = Number(arg);
  if (!Number.isInteger(count) || count < 1 || count > 300) throw new Error("usage: add <1-300>");
  const sheetId = sql("SELECT contracts_sheet_id AS s FROM settings WHERE id = 1")[0]?.s;
  if (!sheetId) throw new Error("Set the Contracts sheet ID on the admin page first.");
  const csv = await (await fetch(`https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?tqx=out:csv&sheet=Contracts`)).text();
  const taken = new Set(sql("SELECT rsc_id AS r FROM links").map((x) => x.r));
  const existing = fakes().length;
  const pool = parseCsv(csv).filter((r) => /^RSC\d+$/.test(r[0]?.trim()) && Number(r[5]) > 0 && r[9]?.trim() && !taken.has(r[0].trim()));
  // Shuffle so you get a spread of tiers/MMRs.
  for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
  const pick = pool.slice(0, count);
  if (!pick.length) throw new Error("No unlinked Contracts players with MMR found.");
  sql(pick.map((r, i) => `INSERT INTO links (discord_id, rsc_id, linked_by) VALUES ('${fakeId(existing + i)}', '${r[0].trim()}', 'fake')`).join("; "));
  console.log(`Linked ${pick.length} fake accounts (total ${existing + pick.length}).`);
} else if (cmd === "list") {
  const rows = fakes();
  console.log(rows.length ? rows.map((x) => `${x.d}  ${x.r}`).join("\n") : "No fake accounts.");
} else if (cmd === "signup" || cmd === "teams") {
  if (!(await serverUp())) throw new Error(`Dev server not reachable at ${BASE}. Run \`npm run dev\` first.`);
  let rows = fakes();
  if (!rows.length) throw new Error("No fake accounts. Run: npm run fake -- add 12");
  const tally = {};
  const note = (r) => { const k = r.ok ? "ok" : r.error ?? `HTTP ${r.status}`; tally[k] = (tally[k] ?? 0) + 1; };
  if (cmd === "signup") {
    for (const x of rows.slice(0, n)) note(await call(x.d, "POST", "/api/tournament/signup"));
  } else {
    const size = Number(JSON.parse(sql("SELECT config FROM tournament WHERE id = 1")[0]?.config ?? "{}").teamSize ?? 3);
    if (size < 2) throw new Error("1v1 has no teams. Use: signup");
    const signed = new Set(sql("SELECT rsc_id AS r FROM signups").map((x) => x.r));
    const free = rows.filter((x) => !signed.has(x.r)).slice(0, Number.isFinite(n) ? n : undefined);
    for (let i = 0; i + size <= free.length; i += size) {
      const [a, ...mates] = free.slice(i, i + size);
      const r = await call(a.d, "POST", "/api/tournament/team", { name: `Fake Team ${a.d.slice(-3)}`, members: mates.map((m) => m.r) });
      note(r);
      if (r.ok) for (const m of mates) await call(m.d, "POST", `/api/tournament/invites/${r.teamId}/accept`);
    }
  }
  console.log(Object.entries(tally).map(([k, v]) => `${v} × ${k}`).join("\n") || "Nothing to do.");
} else if (cmd === "dates") {
  if (!(await serverUp())) throw new Error(`Dev server not reachable at ${BASE}. Run \`npm run dev\` first.`);
  const admin = sql("SELECT discord_id AS d FROM admins ORDER BY protected DESC LIMIT 1")[0]?.d;
  if (!admin) throw new Error("No admin in local D1.");
  // On 15-minute boundaries (matches the Setup time picker). Signups close in ~2h; the start is 30 minutes after that,
  // moved forward into the 12:00 PM–11:30 PM US Eastern window if needed.
  const base = Math.floor(Date.now() / 900000) * 900000;
  const etHour = (ms) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(ms)));
  let start = base + 150 * 60000; while (etHour(start) < 12) start += 900000;
  const iso = (ms) => new Date(ms).toISOString();
  const config = { signupClose: iso(start - 30 * 60000), startTime: iso(start) };
  const r = await call(admin, "PUT", "/api/admin/tournament", { config });
  console.log(r.ok ? `Dates set: signups close 30 min before the start, ${new Date(start).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" })} ET.` : `Failed: ${r.error}`);
} else if (cmd === "status") {
  if (!(await serverUp())) throw new Error(`Dev server not reachable at ${BASE}. Run \`npm run dev\` first.`);
  const admin = sql("SELECT discord_id AS d FROM admins ORDER BY protected DESC LIMIT 1")[0]?.d;
  const r = await call(admin, "POST", "/api/admin/tournament/status", { status: arg });
  console.log(r.ok ? `Status → ${arg}` : `Failed: ${r.error}`);
} else if (cmd === "remove") {
  const sub = `SELECT rsc_id FROM links WHERE discord_id LIKE '${PREFIX}%'`;
  sql([
    `DELETE FROM team_members WHERE team_id IN (SELECT team_id FROM team_members WHERE rsc_id IN (${sub}))`,
    `DELETE FROM signups WHERE rsc_id IN (${sub})`,
    `DELETE FROM teams WHERE id NOT IN (SELECT team_id FROM team_members)`,
    `DELETE FROM links WHERE discord_id LIKE '${PREFIX}%'`,
  ].join("; "));
  console.log("Removed fake accounts and their signups/teams.");
} else {
  console.log(fs.readFileSync(fileURLToPath(import.meta.url), "utf8").split("\n").filter((l) => l.startsWith("//")).map((l) => l.replace(/^\/\/ ?/, "")).join("\n"));
}
