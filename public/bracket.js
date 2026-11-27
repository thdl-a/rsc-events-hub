// Shared bracket renderer (player + admin pages). Self-contained.
function renderBracket(b, { admin = false, mine = null } = {}) {
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  if (!b) return "";
  const columns = (list) => { const rs = []; for (const s of list) (rs[s.round - 1] ??= []).push(s); return rs.filter(Boolean); };
  const rounds = columns(b.series.filter((x) => x.bracket === "W"));
  // Double elimination: the grand final is the last column of the upper tree; the lower bracket gets its own tree.
  if (b.double) rounds.push(b.series.filter((x) => x.bracket === "GF"));
  const line = (s, side) => {
    const t = side === "a" ? s.teamA : s.teamB;
    const score = s.forfeit ? (s.forfeit === side ? "FF" : "W") : side === "a" ? s.scoreA : s.scoreB;
    const decided = s.winner !== null && s.status !== "bye";
    const won = decided && t && s.winner === t.id;
    return `<div class="bt ${won ? "won" : ""} ${decided && !won ? "lost" : ""}">
      <span class="seed">${t?.seed ?? (s.bracket === "W" && t?.grp ? esc(t.grp) : "")}</span><span class="tn">${t ? esc(t.name) + (t.removed ? ' <span class="pill bad" title="Removed by staff: remaining series are forfeits">out</span>' : "") : s.status === "bye" ? "<em>bye</em>" : '<span class="muted">TBD</span>'}</span>
      <span class="sc">${s.status === "complete" ? esc(score ?? "") : ""}</span></div>`;
  };
  const note = (s) => {
    if (s.status === "bye") return "Bye";
    if (s.report?.status === "disputed") return `<span class="warn">⚠ Disputed</span>`;
    if (s.report?.status === "pending") return `<span class="pend">Awaiting confirmation</span>`;
    const len = (s.fixed ? (s.bestOf === 1 ? "1 game" : `${s.bestOf} games`) : `Bo${s.bestOf}${s.adv ? " · upper starts 1-0" : ""}`) + (s.pool ? ` · ${s.pool} pool` : "");
    if (s.status === "complete") return `${len} · done`;
    return `${len}${s.status === "ready" ? " · ready" : ""}`;
  };
  const editable = (s) => admin && s.status !== "bye" && s.teamA && s.teamB;
  const isMine = (s) => mine != null && (s.teamA?.id === mine || s.teamB?.id === mine) && s.status === "ready";
  const card = (s) => `<div class="bs ${s.report?.status === "disputed" ? "disputed" : ""} ${s.status === "bye" ? "byeS" : ""} ${isMine(s) ? "mine" : ""}"
      ${editable(s) ? `data-series="${s.id}" tabindex="0" role="button" aria-label="Edit ${esc(s.roundName)} series"` : ""}>
      ${line(s, "a")}${line(s, "b")}<div class="bn">${note(s)}</div></div>`;
  const treeOf = (rs) => `<div class="bracket">${rs.map((r) => `<div class="bround"><h4>${esc(r[0].roundName)}</h4><div class="bcol">${r.map(card).join("")}</div></div>`).join("")}</div>`;
  const tree = treeOf(rounds);
  if (b.double) return `<h4 class="phead" style="margin-top:0">Upper bracket</h4>${tree}
    <h4 class="phead">Lower bracket</h4>${treeOf(columns(b.series.filter((x) => x.bracket === "L")))}
    <p class="note">Lose twice and you're out. Upper bracket losers drop to the lower bracket. Grand final is Bo7 (first to 4) and the upper bracket team starts 1-0.</p>`;
  if (b.swiss) {
    // Swiss: standings (advanced / eliminated), round columns, then the playoff tree.
    const sw = b.swiss;
    const pill = (st) => st === "advanced" ? `<span class="pill ok">Advanced</span>` : st === "eliminated" ? `<span class="pill">Out</span>` : "";
    const sr = columns(b.series.filter((x) => x.bracket === "S"));
    return `<div class="swiss"><table class="gtable"><thead><tr><th class="n">#</th><th>Team</th><th class="n">W–L</th><th class="n" title="Game difference">GD</th><th class="n" title="Opponents' total wins">Opp W</th><th></th></tr></thead>
      <tbody>${sw.table.map((r, i) => `<tr class="${r.status === "advanced" ? "adv" : ""} ${mine === r.id ? "me" : ""}"><td class="n">${i + 1}</td><td>${esc(r.name)}</td><td class="n">${r.w}–${r.l}</td><td class="n">${r.gd > 0 ? "+" : ""}${r.gd}</td><td class="n">${r.buch}</td><td>${pill(r.status)}</td></tr>`).join("")}</tbody></table>
      <p class="note">${sw.wins} wins to advance, ${sw.losses} losses and you're out. Each round pairs teams with the same record (no rematches). The next round is paired once every series in the current round is reported.</p>
      ${treeOf(sr)}</div><h4 class="phead">Playoffs${sw.finished ? "" : " <span class=\"count\">(seeded when Swiss ends)</span>"}</h4>${tree}`;
  }
  if (!b.groups) return tree;
  // Groups format: a standings table + round-robin series per group, then the playoff tree.
  const group = (g) => {
    const games = b.series.filter((x) => x.bracket === "G" && x.grp === g.name);
    const left = games.filter((x) => x.round <= 3 && x.status !== "complete").length;
    const tbs = games.filter((x) => x.round === 4);
    return `<div class="group"><h4>Group ${esc(g.name)} <span class="count">· ${left ? `${left} of 6 left` : g.done ? "done" : "tiebreaker"}</span></h4>
      <table class="gtable"><thead><tr><th class="n">#</th><th>Team</th><th class="n">W</th><th class="n">L</th><th class="n" title="Games won–lost">Games</th></tr></thead>
      <tbody>${g.table.map((r, i) => `<tr class="${i < 2 ? "adv" : ""} ${mine === r.id ? "me" : ""}"><td class="n">${i + 1}</td><td>${esc(r.name)}</td><td class="n">${r.w}</td><td class="n">${r.l}</td><td class="n">${r.gw}–${r.gl}</td></tr>`).join("")}</tbody></table>
      ${g.tie ? `<div class="banner warn">3-way tie: ${g.tie.map((id) => esc(g.table.find((r) => r.id === id)?.name)).join(", ")}. Tiebreaker games (1 game each) decide it.</div>` : ""}
      <div class="gmatches">${[1, 2, 3].map((rd) => `<div><div class="gr">Round ${rd}</div>${games.filter((x) => x.round === rd).map(card).join("")}</div>`).join("")}
      ${tbs.length ? `<div><div class="gr">Tiebreaker</div>${tbs.sort((x, y) => x.slot - y.slot).map(card).join("")}</div>` : ""}</div></div>`;
  };
  return `<div class="groups">${b.groups.map(group).join("")}</div>
    <p class="note">Top 2 in each group advance. ${b.groups.length === 4 ? "Quarterfinals: A1 v B2, C1 v D2, B1 v A2, D1 v C2" : "Semis: A1 v B2 and B1 v A2"}, so teams from the same group can only meet in the final. ${b.series.some((x) => x.bracket === "G" && x.round <= 3 && x.fixed) ? "Group series are 3 games (all played)." : `Group series are best of ${b.series.find((x) => x.bracket === "G" && x.round <= 3)?.bestOf ?? 5}.`} Ties: series wins → head-to-head → game difference → tiebreaker games.</p>
    <h4 class="phead">Playoffs</h4>${tree}`;
}
