// Stats page: leaderboards (overall + by tier), events, hall of fame, player and event pages.
// Routes (query string): ?tab=leaderboard|tiers|events|hof, ?player=RSC…, ?event=N. Filters: season, size, mode, tier, division.
const TABS = [["leaderboard", "Leaderboard"], ["tiers", "By tier"], ["events", "Events"], ["hof", "Hall of fame"]];
const Q = new URLSearchParams(location.search);
const app = $("app");
let META = null;

const sizeText = (n) => `${n}v${n}`;
const evMode = (e) => `${MODE_LABEL[e.gameMode] ?? e.gameMode} ${sizeText(e.teamSize)}`;
const day = (iso) => (iso ? new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "—");
const pct = (x) => `${Math.round(x * 100)}%`;
const pts = (n) => (Number.isInteger(n) ? n : n.toFixed(1));
const playerLink = (p) => `<a href="/stats?player=${encodeURIComponent(p.rscId)}">${esc(p.name)}</a>`;
const subTag = (p) => (p.sub === "in" ? ' <span class="muted">(sub)</span>' : p.sub === "out" ? ' <span class="muted">(subbed out)</span>' : "");
const withSub = (p) => playerLink(p) + subTag(p);
const eventTitle = (e) => `${e.season != null ? `S${e.season}` : ""}${e.number != null ? ` #${e.number}` : ""}`.trim();
const eventLink = (e) => `<a href="/stats?event=${e.id ?? e.eventId}">${esc(e.name ?? e.event)}</a>`;
const medal = (place) => (place === 1 ? "🥇" : place === 2 ? "🥈" : place <= 4 ? "🥉" : "");
const STATS = window.DEMO ? "/demo/stats" : "/stats"; // the demo reuses this page
const go = (params) => { const u = new URLSearchParams(params); location.href = `${STATS}${u.toString() ? `?${u}` : ""}`; };
/** Update the query string without reloading (filters). */
function setQ(k, v) { if (v === null || v === "" || v === "all") Q.delete(k); else Q.set(k, v); history.replaceState(null, "", `${STATS}?${Q}`); }

function filterBar({ tier = false } = {}) {
  const season = Q.get("season") ?? (META.current != null ? String(META.current) : "all");
  const opt = (v, l, cur) => `<option value="${esc(v)}" ${String(cur) === String(v) ? "selected" : ""}>${esc(l)}</option>`;
  return `<div class="row filters">
    <select id="fSeason" aria-label="Season">${opt("all", "All-time", season)}${META.seasons.map((s) => opt(s.number, s.name, season)).join("")}</select>
    <select id="fSize" aria-label="Team size">${opt("all", "All sizes", Q.get("size") ?? "all")}${[1, 2, 3].map((n) => opt(n, sizeText(n), Q.get("size"))).join("")}</select>
    <select id="fMode" aria-label="Game mode">${opt("all", "All modes", Q.get("mode") ?? "all")}${Object.entries(MODE_LABEL).map(([k, l]) => opt(k, l, Q.get("mode"))).join("")}</select>
    ${tier ? "" : `<input id="fSearch" type="search" placeholder="Search players" aria-label="Search players" value="${esc(Q.get("q") ?? "")}">`}
  </div>`;
}
const seasonParam = () => Q.get("season") ?? (META.current != null ? String(META.current) : "all");
const lbQuery = (extra = {}) => new URLSearchParams({ season: seasonParam(), size: Q.get("size") ?? "all", mode: Q.get("mode") ?? "all", ...extra }).toString();

const ord = (n) => (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
/** Why you're ranked where you are: the points table, one tap away above the leaderboard rather than under 100 rows. */
const pointsHelp = () => { const P = META.points; return `<details class="help"><summary>How points work</summary>
  <p>Each official event gives points by finish: 1st ${P.first} · 2nd ${P.second} · 3rd–4th ${P.top4} · 5th–8th ${P.top8} · everyone else who played ${P.played}. Plus ${P.series_win} for every series won. Some brackets multiply these, shown as “points ×” on the event page.</p>
  <p>Equal points are split by titles, then best finish, then series win %. Players level on all of those share a rank, shown as T1, T7 and so on.</p></details>`; };
let ME_ID = null; // the signed-in player's RSC ID: their leaderboard row is highlighted and can be jumped to
/** Sortable leaderboard columns (highest first); "points" is the ranking itself. */
const SORTS = { events: (r) => r.events, titles: (r) => r.titles, top4: (r) => r.top4, series: (r) => r.sw, win: (r) => r.winPct, points: (r) => r.points };
function lbTable(rows, { search = "", limit = 100, sort = null } = {}) {
  const q = search.trim().toLowerCase();
  let shown = q ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.rscId.toLowerCase() === q) : rows;
  if (sort && sort.key !== "points") shown = [...shown].sort((a, b) => (SORTS[sort.key](b) - SORTS[sort.key](a)) * (sort.dir === "asc" ? -1 : 1) || a.rank - b.rank);
  else if (sort?.dir === "asc") shown = [...shown].reverse();
  // Header: a sort button when sortable, else the plain label. aria-sort marks the active column.
  const th = (key, label, cls, title = "") => {
    const on = sort && (sort.key === key);
    const inner = sort && key ? `<button class="sort" data-sort="${key}">${label}</button>` : label;
    return `<th class="${cls}"${title ? ` title="${title}"` : ""}${on ? ` aria-sort="${sort.dir === "asc" ? "ascending" : "descending"}"` : ""}>${inner}</th>`;
  };
  if (!rows.length) return `<p class="muted">No results yet.</p>`;
  if (!shown.length) return `<p class="muted">No players match “${esc(search)}”.</p>`;
  // On phones the .x columns are hidden and .lbm (tier · titles · series · win %) shows under the name instead.
  // Players level on points and every tiebreak share a rank: shown as "T1" so a column of 1s doesn't read as a bug.
  const n = new Map(); for (const r of rows) n.set(r.rank, (n.get(r.rank) ?? 0) + 1);
  const rk = (r) => (n.get(r.rank) > 1 ? `<span title="Tied for ${r.rank}${ord(r.rank)} with ${n.get(r.rank) - 1} other${n.get(r.rank) > 2 ? "s" : ""}">T${r.rank}</span>` : r.rank);
  const lbm = (r) => [r.tier, r.titles ? `${r.titles} ${r.titles === 1 ? "title" : "titles"}` : "", `${r.sw}–${r.sl}`, pct(r.winPct)].filter(Boolean).map(esc).join(" · ");
  return `<div class="scroll"><table class="lb"><thead><tr><th class="n">#</th><th>Player</th><th class="x">Tier</th>${th("events", "Events", "n x")}${th("titles", "Titles", "n x", "Events won")}${th("top4", "Top 4", "n x", "Events finished in the top 4")}<th class="x">Best finish</th>${th("series", "Series W–L", "n x", "Series won–lost")}${th("win", "Win %", "n x")}${th("points", "Points", "n")}</tr></thead>
    <tbody>${shown.slice(0, limit).map((r) => `<tr${r.rscId === ME_ID ? ' class="me" id="lbMe"' : ""}><td class="n rk${r.rank <= 3 ? ` r${r.rank}` : ""}">${rk(r)}</td><td class="pl">${playerLink(r)}<div class="lbm">${lbm(r)}</div></td><td class="muted x">${esc(r.tier ?? "—")}</td>
      <td class="n x">${r.events}</td><td class="n x">${r.titles || ""}</td><td class="n x">${r.top4 || ""}</td><td class="x">${esc(r.bestLabel ?? "—")}</td>
      <td class="n x">${r.sw}–${r.sl}</td><td class="n x">${pct(r.winPct)}</td><td class="n"><b>${pts(r.points)}</b></td></tr>`).join("")}</tbody></table></div>
    ${shown.length > limit ? `<div class="row" style="margin-top:8px"><button id="more">Show all ${shown.length}</button></div>` : ""}`;
}

function bindFilters(reload) {
  for (const [id, k] of [["fSeason", "season"], ["fSize", "size"], ["fMode", "mode"]]) {
    const el = $(id);
    if (el) el.onchange = () => { if (k === "season") { Q.set("season", el.value); history.replaceState(null, "", `${STATS}?${Q}`); } else setQ(k, el.value); reload().catch(failIn); };
  }
}

async function leaderboardTab() {
  app.innerHTML = `<div class="box"><h2 class="dtitle">Leaderboard</h2>${filterBar()}${pointsHelp()}<div id="lb" class="loading">Loading…</div><p class="sr" id="lbStatus" role="status"></p></div>`;
  let rows = [], limit = 100, sort = { key: "points", dir: "desc" };
  const draw = () => {
    const lb = $("lb"); lb.classList.remove("loading");
    // You, on this board: a highlighted row and a one-tap jump to it (it may be far down, or past the first 100).
    const mine = !$("fSearch").value.trim() && rows.find((r) => r.rscId === ME_ID);
    lb.innerHTML = (mine ? `<button class="link jump" id="jumpMe">You're ${rows.filter((r) => r.rank === mine.rank).length > 1 ? "T" : "#"}${mine.rank} of ${rows.length} · jump to your row</button>` : "")
      + lbTable(rows, { search: $("fSearch").value, limit, sort });
    // Screen readers hear what changed after a filter, search or sort.
    const SORT_NAME = { events: "events", titles: "titles", top4: "top 4 finishes", series: "series won", win: "win %", points: "points" };
    const q = $("fSearch").value.trim(), count = q ? rows.filter((r) => r.name.toLowerCase().includes(q.toLowerCase())).length : rows.length;
    $("lbStatus").textContent = `${count} ${count === 1 ? "player" : "players"}${q ? ` matching “${q}”` : ""}, sorted by ${SORT_NAME[sort.key]}, ${sort.dir === "asc" ? "lowest" : "highest"} first.`;
    if ($("more")) $("more").onclick = () => { limit = 1e9; draw(); };
    if ($("jumpMe")) $("jumpMe").onclick = () => { if (!$("lbMe")) { limit = 1e9; draw(); } const row = $("lbMe"); row?.scrollIntoView({ block: "center", behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" }); row?.querySelector("a")?.focus({ preventScroll: true }); };
    lb.querySelectorAll("button.sort").forEach((b) => (b.onclick = () => { const k = b.dataset.sort; sort = { key: k, dir: sort.key === k && sort.dir === "desc" ? "asc" : "desc" }; draw(); lb.querySelector(`button.sort[data-sort="${k}"]`)?.focus(); }));
  };
  const load = async () => { $("lb").innerHTML = "Loading…"; rows = (await api(`/api/stats/leaderboard?${lbQuery()}`)).rows; draw(); };
  bindFilters(load);
  $("fSearch").oninput = () => { setQ("q", $("fSearch").value); limit = 100; draw(); };
  await load();
}

async function tiersTab() {
  const order = META.tierOrder;
  const div = Q.get("division") ?? "all";
  const divOf = (i) => (i < 3 ? "upper" : i >= order.length - 3 ? "lower" : "mid");
  const tiers = order.filter((_, i) => div === "all" || divOf(i) === div);
  const tier = Q.get("tier") && tiers.includes(Q.get("tier")) ? Q.get("tier") : tiers[0] ?? null;
  app.innerHTML = `<div class="box"><h2 class="dtitle">Leaderboard by tier</h2>${filterBar({ tier: true })}
    <div class="row filters"><span class="muted">Division</span>${["all", "upper", "mid", "lower"].map((d) => `<button class="chipb ${d === div ? "on" : ""}" data-div="${d}">${d === "all" ? "All" : DIV_LABEL[d]}</button>`).join("")}</div>
    <div class="btabs">${tiers.map((t) => `<button class="${t === tier ? "on" : ""}" data-tier="${esc(t)}">${esc(t)}</button>`).join("")}${div !== "all" ? `<button class="${tier === null ? "on" : ""}" data-tier="">All ${DIV_LABEL[div]}</button>` : ""}</div>
    ${pointsHelp()}<div id="lb" class="loading">Loading…</div>
    <p class="note">Results count toward the tier the player had at the time of the event. In a single-tier bracket everyone counts toward that tier (including players who played up).</p></div>`;
  const load = async () => {
    const t = Q.get("tier") === "" ? null : tier;
    const extra = t ? { tier: t } : div !== "all" ? { division: div } : {};
    $("lb").innerHTML = lbTable((await api(`/api/stats/leaderboard?${lbQuery(extra)}`)).rows, { limit: 1e9 });
    $("lb").classList.remove("loading");
  };
  bindFilters(load);
  app.querySelectorAll("[data-div]").forEach((b) => (b.onclick = () => { setQ("division", b.dataset.div); Q.delete("tier"); history.replaceState(null, "", `${STATS}?${Q}`); tiersTab(); }));
  app.querySelectorAll("[data-tier]").forEach((b) => (b.onclick = () => { if (b.dataset.tier) setQ("tier", b.dataset.tier); else { Q.set("tier", ""); history.replaceState(null, "", `${STATS}?${Q}`); } tiersTab(); }));
  if (!order.length) { $("lb").innerHTML = `<p class="muted">No tier order set yet.</p>`; return; }
  await load();
}

async function eventsTab() {
  const season = seasonParam();
  app.innerHTML = `<div class="box"><h2 class="dtitle">Events</h2><div class="row filters"><select id="fSeason" aria-label="Season"><option value="all">All seasons</option>${META.seasons.map((s) => `<option value="${s.number}" ${String(s.number) === season ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select></div><div id="ev" class="loading">Loading…</div></div>`;
  const load = async () => {
    const { events } = await api(`/api/stats/archive?season=${seasonParam()}`);
    $("ev").classList.remove("loading");
    $("ev").innerHTML = events.length ? `<div class="scroll"><table><thead><tr><th>Date</th><th>Event</th><th></th><th>Mode</th><th class="n">Teams</th><th>Champions</th></tr></thead><tbody>
      ${events.map((e) => `<tr><td class="muted">${day(e.startedAt ?? e.archivedAt)}</td><td class="muted">${esc(eventTitle(e))}</td><td>${eventLink(e)}</td><td>${esc(evMode(e))}</td><td class="n">${e.teamCount}</td>
        <td>${e.champions.map((c) => `${e.champions.length > 1 ? `<span class="muted">${esc(c.bracket)}:</span> ` : ""}${e.teamSize === 1 ? playerLink(c.players[0]) : `${esc(c.team)} <span class="muted">(${c.players.map(playerLink).join(", ")})</span>`}`).join("<br>")}</td></tr>`).join("")}</tbody></table></div>`
      : `<p class="muted">No events in this season yet.</p>`;
  };
  bindFilters(load);
  await load();
}

async function hofTab() {
  app.innerHTML = `<div class="loading">Loading…</div>`;
  const h = await api("/api/stats/hof");
  const small = (rows, col, val) => rows.length ? `<table><thead><tr><th class="n">#</th><th>Player</th><th class="n">${col}</th></tr></thead><tbody>${rows.map((r, i) => `<tr><td class="n rk${i < 3 ? ` r${i + 1}` : ""}">${i + 1}</td><td>${playerLink(r)}</td><td class="n"><b>${val(r)}</b></td></tr>`).join("")}</tbody></table>` : `<p class="muted">Nothing yet.</p>`;
  app.innerHTML = `<div class="grid2 wide">
    <div class="box"><h2>Most titles</h2>${small(h.titles, "Titles", (r) => `${r.titles}${r.finals > r.titles ? ` <span class="muted">· ${r.finals} finals</span>` : ""}`)}</div>
    <div class="box"><h2>All-time points</h2>${small(h.points, "Points", (r) => pts(r.points))}</div></div>
    <div class="box"><h2>Season leaders</h2>${h.seasonLeaders.length ? `<div class="scroll"><table><thead><tr><th>Season</th><th>1st</th><th>2nd</th><th>3rd</th></tr></thead><tbody>
      ${h.seasonLeaders.map((s) => `<tr><td>${esc(s.name)}</td>${[0, 1, 2].map((i) => `<td>${s.top[i] ? `${playerLink(s.top[i])} <span class="muted">${pts(s.top[i].points)}</span>` : ""}</td>`).join("")}</tr>`).join("")}</tbody></table></div>` : `<p class="muted">Nothing yet.</p>`}</div>`;
}

async function playerPage(id) {
  $("tabs").innerHTML = `<button data-back>← Leaderboard</button>`;
  app.innerHTML = `<div class="loading">Loading…</div>`;
  let p;
  try { p = await api(`/api/stats/players/${encodeURIComponent(id)}`); } catch (e) { app.innerHTML = `<div class="box"><p class="muted" style="margin:0">${esc(e.message)}</p></div>`; return; }
  document.title = `RSC Events · ${p.name}`;
  const a = p.allTime;
  const tile = (k, v) => `<div class="tile"><div class="v">${v}</div><div class="k">${k}</div></div>`;
  app.innerHTML = `<div class="box"><h2 class="dtitle">${esc(p.name)} <span class="count">${esc(p.rscId)}${p.tier ? ` · ${esc(p.tier)}` : ""}</span></h2>
    <div class="tiles">${tile("All-time rank", `#${a.rank} <span class="muted">of ${a.of}</span>`)}${tile("Points", pts(a.points))}${tile("Events", a.events)}${tile("Titles", a.titles)}
      ${tile("Finals", a.finals)}${tile("Top 4", a.top4)}${tile("Series", `${a.sw}–${a.sl} <span class="muted">${pct(a.winPct)}</span>`)}${tile("Games", `${a.gw}–${a.gl}`)}</div></div>
    ${p.seasons.length ? `<div class="box"><h3>By season</h3><div class="scroll"><table><thead><tr><th>Season</th><th class="n">Rank</th><th class="n">Events</th><th class="n">Titles</th><th>Best finish</th><th class="n" title="Series won–lost">Series W–L</th><th class="n">Points</th></tr></thead><tbody>
      ${p.seasons.map((s) => `<tr><td><a href="/stats?season=${s.season}">Season ${s.season}</a></td><td class="n">#${s.rank} <span class="muted">/ ${s.of}</span></td><td class="n">${s.events}</td><td class="n">${s.titles || ""}</td><td>${esc(s.bestLabel)}</td><td class="n">${s.sw}–${s.sl}</td><td class="n"><b>${pts(s.points)}</b></td></tr>`).join("")}</tbody></table></div></div>` : ""}
    <div class="box"><h3>Event history <span class="count">(${p.history.length})</span></h3><div class="scroll"><table><thead><tr><th>Date</th><th>Event</th><th>Mode</th><th>Team</th><th>Finish</th><th class="n">Series</th><th class="n">Games</th><th>Tier</th><th class="n">Points</th></tr></thead><tbody>
      ${p.history.map((h) => `<tr><td class="muted">${day(h.date)}</td><td>${eventLink(h)} <span class="muted">${esc(eventTitle(h))}${h.bracket ? ` · ${esc(h.bracket)}` : ""}</span></td><td>${esc(MODE_LABEL[h.gameMode] ?? h.gameMode)} ${sizeText(h.teamSize)}</td>
        <td>${h.teamSize > 1 ? `${esc(h.team)}${h.sub ? ` <span class="muted">· ${h.sub === "in" ? "came in as a sub" : "subbed out"}</span>` : ""}<div class="note">${h.teammates.map(withSub).join(", ")}</div>` : "—"}</td>
        <td>${medal(h.placement)} ${esc(h.place)} <span class="muted">of ${h.of}</span></td><td class="n">${h.sw}–${h.sl}</td><td class="n">${h.gw}–${h.gl}</td>
        <td class="muted">${esc(h.tier ?? "—")}${h.lbTier && h.tier && h.lbTier !== h.tier ? ` → ${esc(h.lbTier)}` : ""}</td><td class="n"><b>${pts(h.points)}</b></td></tr>`).join("")}</tbody></table></div></div>
    ${p.teammates.length ? `<div class="box"><h3>Frequent teammates</h3><div class="row">${p.teammates.map((m) => `<span class="chip">${playerLink(m)} <span class="muted">×${m.n}</span></span>`).join("")}</div></div>` : ""}`;
}

async function eventPage(id) {
  $("tabs").innerHTML = `<button data-back="events">← Events</button>`;
  app.innerHTML = `<div class="loading">Loading…</div>`;
  let d;
  try { d = await api(`/api/stats/archive/${encodeURIComponent(id)}`); } catch (e) { app.innerHTML = `<div class="box"><p class="muted" style="margin:0">${esc(e.message)}</p></div>`; return; }
  const e = d.event;
  document.title = `RSC Events · ${e.name}`;
  const multi = d.brackets.length > 1;
  const FMT = { single: "Single elimination", double: "Double elimination", groups: "Groups → playoffs", swiss: "Swiss → playoffs" };
  app.innerHTML = `<div class="box"><h2 class="dtitle">${esc(e.name)} <span class="count">${esc([e.seasonName, e.number != null ? `Event #${e.number}` : null].filter(Boolean).join(" · "))}</span></h2>
    ${e.official ? "" : `<div class="banner warn">Unofficial event: these results don't count toward any leaderboard.</div>`}
    <div class="muted">${day(e.startedAt ?? e.archivedAt)} · ${esc(evMode(e))} · ${e.teamCount} ${e.teamSize === 1 ? "players" : "teams"}${multi ? ` · ${d.brackets.length} brackets` : ""}</div></div>
    ${d.brackets.map((b) => {
      const byEntry = new Map(b.entries.map((x) => [x.id, x]));
      const nm = (eid) => { const x = byEntry.get(eid); return x ? (e.teamSize === 1 ? esc(x.players[0]?.name ?? x.team) : esc(x.team)) : "?"; };
      const rounds = [];
      for (const r of b.results) { let g = rounds.find((x) => x.name === r.roundName); if (!g) rounds.push((g = { name: r.roundName, list: [] })); g.list.push(r); }
      return `<div class="box"><h3>${multi ? `${esc(b.name)} · ` : ""}${esc(FMT[b.format] ?? b.format)}${b.weight !== 1 ? ` <span class="count">· points ×${b.weight}</span>` : ""}</h3>
        <div class="scroll"><table><thead><tr><th>Finish</th><th>${e.teamSize === 1 ? "Player" : "Team"}</th>${e.teamSize > 1 ? "<th>Players</th>" : ""}<th>Tier</th><th class="n">Series</th><th class="n">Games</th><th class="n">Points</th></tr></thead><tbody>
          ${b.entries.map((x) => `<tr><td>${medal(x.placement)} ${esc(x.place)}</td><td>${e.teamSize === 1 ? playerLink(x.players[0]) : esc(x.team)}</td>${e.teamSize > 1 ? `<td>${x.players.map(withSub).join(", ")}</td>` : ""}
            <td class="muted">${esc([...new Set(x.players.map((p) => p.tier).filter(Boolean))].join(" / ") || "—")}</td><td class="n">${x.sw}–${x.sl}</td><td class="n">${x.gw}–${x.gl}</td><td class="n"><b>${pts(x.points)}</b></td></tr>`).join("")}</tbody></table></div>
        <details class="results-log"><summary>Results (${b.results.length} series)</summary>
          ${rounds.map((g) => `<h4 class="phead">${esc(g.name)}</h4><div class="rlist">${g.list.map((r) => {
            const aw = r.winner === r.a;
            const score = r.forfeit ? "forfeit" : r.scoreA != null ? `${r.scoreA}–${r.scoreB}` : "";
            return `<div class="rline"><span class="${aw ? "w" : ""}">${nm(r.a)}</span> <span class="muted">${esc(score)}</span> <span class="${aw ? "" : "w"}">${nm(r.b)}</span></div>`;
          }).join("")}</div>`).join("")}</details></div>`;
    }).join("")}`;
}

async function main() {
  let me = null;
  try { me = await api("/api/me"); } catch { /* signed out */ }
  ME_ID = me?.rscId ?? null;
  renderHeader(me, "stats");
  const gp = gatePage(me);
  if (gp) { $("tabs").innerHTML = ""; app.innerHTML = gp; return; }
  try { META = await api("/api/stats/meta"); } catch (e) { app.innerHTML = errorBox(e, main); return; }
  $("tabs").onclick = (ev) => {
    const b = ev.target.closest("button"); if (!b) return;
    if (b.dataset.back !== undefined) return go(b.dataset.back ? { tab: b.dataset.back } : {});
    if (b.dataset.tab) go(b.dataset.tab === "leaderboard" ? {} : { tab: b.dataset.tab });
  };
  if (Q.get("player")) return playerPage(Q.get("player"));
  if (Q.get("event")) return eventPage(Q.get("event"));
  const tab = TABS.some(([k]) => k === Q.get("tab")) ? Q.get("tab") : "leaderboard";
  $("tabs").innerHTML = TABS.map(([k, l]) => `<button class="${k === tab ? "on" : ""}" data-tab="${k}"${k === tab ? ' aria-current="page"' : ""}>${l}</button>`).join("");
  try { await { leaderboard: leaderboardTab, tiers: tiersTab, events: eventsTab, hof: hofTab }[tab](); }
  catch (e) { app.innerHTML = errorBox(e, main); }
}
/** A filter change or search that fails: say so where the table was, keeping the filters usable. */
function failIn(e) { const el = $("lb") ?? $("ev"); if (el) { el.classList.remove("loading"); el.innerHTML = `<div class="banner bad" role="alert">${esc(e.message)}${e.offline ? " Check your connection and change the filter again." : ""}</div>`; } }
slowNotice(app.querySelector(".loading"));
main();
