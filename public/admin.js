// Admin page. Heads: Run · Setup · Events · History · Players · Team · Admin · Audit log. Committee members: Run · Setup · Events · History · Team.
const ALL_TABS = [["run", "Run"], ["setup", "Setup"], ["events", "Events"], ["history", "History"], ["players", "Players"], ["team", "Team"], ["season", "Admin"], ["audit", "Audit log"]];
const MEMBER_TABS = ["run", "setup", "events", "history", "team"];
const ROLE_LABEL = { admin: "Admin", head: "Events Committee Head", member: "Events Committee Member" };
/** Events Committee Head or Admin: everything about events. Admin only: the site itself (see the server's ADMIN_ONLY). */
const isHead = () => ROLE === "admin" || ROLE === "head";
const isAdminRole = () => ROLE === "admin";
let ROLE = "member";
let TABS = ALL_TABS;
let ME_ID = null;
const TAB_KEY = "rscev_admintab";
let tab = (() => { try { return localStorage.getItem(TAB_KEY); } catch { return null; } })();

const STEPS = ["draft", "signups_open", "signups_closed", "team_review", "live", "complete"];
const NEXT = { draft: "signups_open", signups_open: "signups_closed", signups_closed: "team_review", team_review: "live" };
const BACK = { signups_open: "draft", signups_closed: "signups_open", team_review: "signups_closed", live: "team_review", complete: "team_review" };
const NEXT_LABEL = { signups_open: "Open signups", signups_closed: "Close signups now", team_review: "Start team review", live: "Start bracket" };
const PRE = ["draft", "signups_open", "signups_closed"];
const ADD_OK = ["signups_open", "signups_closed", "team_review"];

function sheetStatus(st) {
  if (!st) return "";
  if (!st.ok) return `<div class="banner bad">${esc(st.error)}</div>`;
  return `<div class="banner ok">Sheet OK · ${st.mmsPlayers} MMS players · ${st.contractsPlayers} in Contracts</div>
    <p class="note">${st.mmsMissingFromContracts} MMS players have no Contracts row (they need a manual MMR to sign up). Tiers found: ${st.tiersFound.map(esc).join(", ") || "none"}</p>`;
}

const who = (m) => `<span class="nm">${esc(m.name)}</span> <span class="mm">${esc(m.rscId)} · ${m.mmr ?? "no MMR"}${m.tier ? " · " + esc(m.tier) : ""}${m.pending ? " · invited" : ""}${m.addedBy ? ` · added by ${esc(m.addedBy)}` : ""}</span>`;

const seed = (t, id) => { const x = t.bracket?.series.flatMap((s) => [s.teamA, s.teamB]).find((y) => y?.id === id); return x?.seed ?? (x?.grp ? (90 + (x.grp.charCodeAt(0) - 65)) : 99); };
const seedLabel = (t, id) => { const n = seed(t, id); return n < 90 ? n : n === 90 ? "A" : n === 91 ? "B" : ""; };

function teamsTable(t, bracketCol = null) {
  const review = t.status === "team_review";
  const pre = PRE.includes(t.status);
  // Live: swap a player for a sub (not in 1v1, not once the team's bracket is finished), or remove a no-show team.
  const liveOk = (tm) => t.status === "live" && !tm.removed && (t.brackets ?? []).find((b) => b.id === tm.bracketId)?.status !== "complete";
  const subOk = (tm) => liveOk(tm) && t.config.teamSize > 1;
  const btn = (m, tm) => m.pending ? "" : review ? `<button class="link" data-bench="${esc(m.rscId)}">bench</button>` : pre ? `<button class="link danger" data-rm="${esc(m.rscId)}">remove</button>`
    : subOk(tm) ? `<button class="link" data-sub="${tm.id}" data-out="${esc(m.rscId)}" data-who="${esc(m.name)}" data-team="${esc(tm.name)}">sub</button>` : "";
  if (!t.teams.length) return "";
  return `<div class="scroll"><table>
    <thead><tr>${t.bracket ? `<th class="n">${t.bracket.groups ? "Group" : "Seed"}</th>` : ""}${bracketCol ? "<th>Bracket</th>" : ""}<th>Team</th><th>Players</th><th class="n">Total</th><th class="n">Avg</th><th>Status</th></tr></thead>
    <tbody>${[...t.teams].sort((a, b) => seed(t, a.id) - seed(t, b.id)).map((tm) => {
      const acc = tm.members.filter((m) => !m.pending).length;
      const okTeam = !tm.issues?.length;
      return `<tr class="${okTeam ? "ready" : "flag"}">${t.bracket ? `<td class="n">${seedLabel(t, tm.id)}</td>` : ""}${bracketCol ? `<td>${esc(bracketCol(tm.bracketId))}</td>` : ""}
        <td><span class="nm">${esc(tm.name)}</span>${t.config.signupType === "mixed" ? ` <span class="pill">${tm.generated ? "auto" : "full team"}</span>` : ""}${tm.removed ? ` <span class="pill bad">removed</span>` : ""}${t.config.teamSize > 1 ? `<br><button class="link" data-rename="${tm.id}" data-name="${esc(tm.name)}">rename</button>` : "<br>"}${review ? ` <button class="link danger" data-drop="${tm.id}">drop team</button>` : ""}${pre && !tm.generated && t.config.teamSize > 1 ? ` <button class="link danger" data-rmteam="${tm.id}" data-name="${esc(tm.name)}">remove team</button>` : ""}${liveOk(tm) ? ` <button class="link danger" data-outteam="${tm.id}" data-name="${esc(tm.name)}">remove team</button>` : ""}</td>
        <td class="team">${tm.members.map((m) => `<div class="p"><span>${who(m)}</span>${btn(m, tm)}</div>`).join("")}${tm.subs?.length ? `<div class="mm">${tm.subs.map((x) => `Sub: ${esc(x.in)} in for ${esc(x.out)}`).join("<br>")}</div>` : ""}</td>
        <td class="n">${tm.total ?? "?"}</td><td class="n">${acc ? Math.round((tm.total ?? 0) / acc) : ""}</td>
        <td class="${okTeam ? "" : "issues"}">${okTeam ? `<span class="pill ok">ready</span>` : tm.issues.map(esc).join("<br>")}${tm.notes?.length ? `<div class="mm" style="margin-top:4px">${tm.notes.map(esc).join("<br>")}</div>` : ""}</td></tr>`;
    }).join("")}</tbody></table></div>`;
}

function peopleTable(arr, removable, bracketCol = null) {
  return `<div class="scroll"><table><tbody>${arr.map((p) => `<tr><td>${who(p)}${bracketCol && p.bracketId ? ` <span class="pill">${esc(bracketCol(p.bracketId))}</span>` : p.level && !bracketCol ? ` <span class="pill">${esc(p.level)}</span>` : ""}</td><td class="n">${removable ? `<button class="link danger" data-rm="${esc(p.rscId)}">remove</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`;
}

const BTAB_KEY = "rscev_admin_bracket";
/** A series to open once the page has drawn (set when a dispute link is clicked, so it works across bracket tabs). */
let JUMP_SERIES = null;
let LOBBY_OPEN = false; // the Lobbies list stays open (or closed) across the periodic refresh
function openJump() {
  const el = document.querySelector(`[data-series="${JUMP_SERIES}"]`);
  JUMP_SERIES = null;
  if (!el) return toast("That series was already resolved.");
  el.click(); // opens the editor under the bracket
  el.scrollIntoView({ block: "center", behavior: "smooth" });
}

/** Format menu for one bracket; options that don't fit its team count are disabled. */
function formatSelect(b) {
  const n = b.teamCount;
  const opt = (v, ok, why) => `<option value="${v}" ${ok ? "" : "disabled"}>${FORMAT_LABEL[v]}${ok ? "" : ` (${why})`}</option>`;
  return `<select data-fmt="${b.id}" aria-label="Format for ${esc(b.name)}" style="width:auto">${opt("single", true)}${opt("double", n >= 3 && n <= 8, "3 to 8 teams")}${opt("groups", n === 8 || n === 16, "8 or 16 teams")}${opt("swiss", n === 8 || n === 16, "8 or 16 teams")}</select>`;
}

/** Nudge staff when the start time has passed but the event hasn't moved on. Signups close on their own at the close time. */
function timingBanner(t) {
  const c = t.config, now = Date.now(), past = (iso) => !!iso && Date.parse(iso) <= now;
  const msg = {
    signups_closed: past(c.startTime) && "The start time has passed. Click Start team review to build the teams.",
    team_review: past(c.startTime) && "The start time has passed. Start the bracket when teams are ready.",
  }[t.status];
  return msg ? `<div class="banner warn">⏰ ${esc(msg)}</div>` : "";
}

function testPanel(t) {
  const c = t.config, s = t.status;
  const n = t.players.filter((p) => String(p.rscId).startsWith("TEST")).length;
  const add = ["signups_open", "signups_closed"].includes(s);
  const mixed = c.teamSize > 1 && c.signupType === "mixed";
  return `<div class="box" style="border-color:var(--warn,#c80)"><h3>Test event <span class="pill warn">TEST</span></h3>
    <p class="note">Made-up players and random results. Nothing here reaches history, stats or exports, and Clear removes it all.${s === "draft" ? " Open signups to add test players." : ""}</p>
    <div class="row">
      ${add ? `<input id="tpCount" type="number" min="1" max="128" value="${c.teamSize * 8}" aria-label="Number of test players" style="width:90px"> ${mixed ? `<label style="font-weight:400"><input type="checkbox" id="tpTeams"> as premade teams</label>` : ""}<button class="primary" id="tpAdd">Add test players</button>` : ""}
      ${s === "live" ? `<button class="primary" id="tpRound">Play next round</button><button id="tpAll">Play whole bracket</button>` : ""}
    </div><div class="banner" id="tpMsg"></div></div>`;
}

function runTab(t) {
  if (!t.exists) return `<div class="box"><h2>No tournament</h2><p class="muted">Only one tournament runs at a time.</p>
    <div class="row"><input id="tName" placeholder="Tournament name"><button class="primary" id="createT">Create tournament</button> <button id="createTest" title="A dry run with made-up players. Nothing is saved or counted.">Create test event</button></div>
    <p class="note">A <b>test event</b> uses made-up players and random results so you can try any format or team size. It is never saved to history or stats and is wiped when cleared.</p><div class="banner" id="tMsg"></div></div>`;
  const c = t.config, review = t.status === "team_review", pre = PRE.includes(t.status);
  const live = ["live", "complete"].includes(t.status);
  const idx = STEPS.indexOf(t.status);
  const next = NEXT[t.status], back = BACK[t.status];
  const B = t.brackets ?? [];
  const multi = B.length > 1;
  const cur = bracketTab(BTAB_KEY, B, multi ? "all" : String(B[0]?.id ?? "all"));
  const curB = B.find((b) => String(b.id) === cur) ?? null;
  const allSeries = B.flatMap((b) => b.bracket?.series ?? []);
  const disputed = B.flatMap((b) => (b.bracket?.series ?? []).filter((x) => x.report?.status === "disputed").map((x) => ({ x, b })));
  const disputes = disputed.length;
  // Lobbies of the series being played now, for answering "what's our lobby?" (staff only: the server sends lobbies to no one else).
  const openLobbies = B.filter((b) => !curB || b.id === curB.id).flatMap((b) => (b.bracket?.series ?? []).filter((x) => x.status === "ready" && x.lobby).map((x) => ({ x, b })));
  const lobbyBox = live && openLobbies.length ? `<details class="box lobbies"${LOBBY_OPEN ? " open" : ""}><summary><b>Lobbies</b> <span class="count">(${openLobbies.length} open series${curB && multi ? ` · ${esc(curB.name)}` : ""})</span></summary>
    <div class="scroll"><table><thead><tr><th>Series</th><th>Round</th>${multi && !curB ? "<th>Bracket</th>" : ""}<th>Lobby</th><th>Password</th></tr></thead><tbody>
    ${openLobbies.map(({ x, b }) => `<tr><td>${esc(x.teamA?.name ?? "?")} vs ${esc(x.teamB?.name ?? "?")}</td><td>${esc(x.roundName)}</td>${multi && !curB ? `<td>${esc(b.name)}</td>` : ""}<td><code>${esc(x.lobby.room)}</code></td><td><code>${esc(x.lobby.pass)}</code></td></tr>`).join("")}
    </tbody></table></div></details>` : "";
  // Where each dispute is: teams, round, bracket, and the player's note. Clicking opens that series (switching bracket first if needed).
  const disputeList = disputes ? `<div class="banner bad"><b>⚠ ${disputes} disputed series.</b> Click one to open it and set the result.
    <ul class="disputes">${disputed.map(({ x, b }) => `<li><button class="link" data-jump="${x.id}" data-jb="${b.id}">${esc(x.teamA?.name ?? "?")} vs ${esc(x.teamB?.name ?? "?")}</button> <span class="muted">· ${esc(x.roundName)}${multi ? ` · ${esc(b.name)}` : ""}</span>${x.report.note ? `<div class="dnote">“${esc(x.report.note)}”</div>` : ""}</li>`).join("")}</ul></div>` : "";
  const pending = allSeries.filter((x) => x.report?.status === "pending").length;
  const flagged = t.teams.filter((x) => x.issues?.length).length;
  const small = multi ? B.filter((b) => b.teamCount < MIN_BRACKET_TEAMS) : [];
  const inCur = (x) => !curB || x.bracketId === curB.id;
  const teams = t.teams.filter(inCur);
  const waitlist = t.waitlist.filter(inCur);

  const everyone = [...t.teams.flatMap((tm) => tm.members.filter((m) => !m.pending).map((m) => ({ ...m, where: tm.name }))), ...t.waitlist.map((p) => ({ ...p, where: "waitlist" }))];
  const opt = (p) => `<option value="${esc(p.rscId)}">${esc(p.name)} (${esc(p.where)})</option>`;
  const offTeam = [...t.waitlist.map((p) => ({ ...p, where: "waitlist" })), ...(t.dropped ?? []).map((p) => ({ ...p, where: "dropped" }))];
  const open = t.teams.filter((tm) => tm.members.filter((m) => !m.pending).length < c.teamSize);
  const bname = (id) => B.find((b) => b.id === id)?.name ?? "";
  // Team review: auto-balanced teams that lost a player (withdrew or removed), and players not on a team yet (late adds).
  const shortAuto = review ? t.teams.filter((tm) => tm.generated && tm.members.filter((m) => !m.pending).length < c.teamSize) : [];
  const shortFull = review ? t.teams.filter((tm) => !tm.generated && tm.members.filter((m) => !m.pending).length < c.teamSize) : [];
  const needsFix = review && c.signupType !== "team" && (shortAuto.length || t.players.length);
  const lateBox = ADD_OK.includes(t.status) ? `<div class="box"><h3>Add a late player or team</h3>
    <p class="note" style="margin-top:0">Staff can add players after signups close, right up until the bracket starts. The usual rules still apply (tier, MMR cap, bracket level).${review && c.signupType !== "team" ? " In team review a new player waits under Not on a team; click <b>Rebalance affected teams only</b> to place them." : ""}</p>
    ${c.signupType !== "team" ? `<div class="row"><input id="addRsc" placeholder="RSC ID" aria-label="RSC ID of the player to add"><button id="addPlayer">Add player</button></div>` : ""}
    ${c.signupType !== "solo" && c.teamSize > 1 ? `<div class="row" style="margin-top:8px"><input id="addTeamName" maxlength="16" placeholder="Team name (blank = random)" aria-label="Team name"><input id="addTeamIds" placeholder="${c.teamSize} RSC IDs, separated by commas" aria-label="RSC IDs"><button id="addTeam">Add team</button></div>` : ""}
    <div class="banner" id="addMsg"></div></div>` : "";
  // Pre-review in a split event: how many entries each level has so far.
  let levels = "";
  if (pre && c.split !== "none") {
    const n = new Map();
    for (const x of [...t.players, ...t.teams]) if (x.level) n.set(x.level, (n.get(x.level) ?? 0) + 1);
    levels = `<p class="note">Signed up by level (players, or teams for full-team signups): ${[...n].map(([k, v]) => `${esc(k)} ${v}`).join(" · ") || "none yet"}. Brackets are set at team review; levels with fewer than ${MIN_BRACKET_TEAMS} teams merge with a neighbour.</p>`;
  }

  const bracketsPanel = review && B.length ? `<div class="box"><h3>Brackets <span class="count">(${B.length} · ${esc(SPLIT_LABEL[c.split])})</span></h3>
    <div class="scroll"><table><thead><tr><th>Bracket</th><th class="n">Teams</th><th class="n">Waitlist</th><th>Format</th><th></th></tr></thead><tbody>
      ${B.map((b, i) => `<tr class="${multi && b.teamCount < MIN_BRACKET_TEAMS ? "flag" : "ready"}"><td><span class="nm">${esc(b.name)}</span>${multi && b.teamCount < MIN_BRACKET_TEAMS ? `<br><span class="issues">Needs ${MIN_BRACKET_TEAMS}+ teams: merge it</span>` : ""}</td>
        <td class="n">${b.teamCount}</td><td class="n">${t.waitlist.filter((p) => p.bracketId === b.id).length}</td><td>${formatSelect(b)}</td>
        <td class="acts">${i > 0 ? `<button class="link" data-merge="${b.id}" data-dir="up">Merge ↑</button> ` : ""}${i < B.length - 1 ? `<button class="link" data-merge="${b.id}" data-dir="down">Merge ↓</button> ` : ""}${b.keys.length > 1 ? `<button class="link" data-split="${b.id}">Split</button>` : ""}</td></tr>`).join("")}
    </tbody></table></div>
    ${c.split !== "none" ? `<p class="note">Merging keeps full teams together and rebalances solos across both levels by MMR. <button class="link" id="autoGroup">Redo automatic grouping</button> (discards manual changes)</p>` : ""}
    <div class="banner" id="bMsg"></div></div>` : "";

  const overview = live && multi ? `<div class="box"><h3>All brackets</h3><div class="scroll"><table><thead><tr><th>Bracket</th><th>Format</th><th>Status</th><th class="n">Done</th><th class="n">Pending</th><th class="n">Disputed</th></tr></thead><tbody>
    ${B.map((b) => { const ss = (b.bracket?.series ?? []).filter((x) => x.status !== "bye"); const done = ss.filter((x) => x.status === "complete").length;
      return `<tr><td><button class="link" data-btab="${b.id}">${esc(b.name)}</button></td><td>${esc(FORMAT_LABEL[b.format] ?? "")}</td><td><span class="pill ${b.status === "complete" ? "ok" : "live"}">${b.status === "complete" ? "Complete" : "Live"}</span></td>
        <td class="n">${done}/${ss.length}</td><td class="n">${ss.filter((x) => x.report?.status === "pending").length}</td><td class="n">${ss.filter((x) => x.report?.status === "disputed").length || ""}</td></tr>`; }).join("")}
  </tbody></table></div></div>` : "";

  const showBracket = live && curB?.bracket;
  const waiting = !!t.approval && !t.approval.approved; // a member's event a Head or an Admin hasn't approved yet
  return `
  <div class="box">
    <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(t.name)} <span class="count">· ${modeText(c)}</span></h2><span class="pill ${STATUS_PILL[t.status] ?? ""}">${STATUS_LABEL[t.status]}</span></div>
    <ol class="steps" style="margin-top:10px">${STEPS.map((s, i) => `<li class="${i === idx ? "on" : i < idx ? "past" : ""}">${STATUS_LABEL[s]}</li>`).join("")}</ol>
    <div class="row">
      ${next && !(next === "live" && waiting && !isHead()) ? `<button class="primary" data-status="${next}">${NEXT_LABEL[next]}${next === "live" && multi ? "s" : ""} →</button>` : ""}
      ${waiting && isHead() && !live ? `<button id="approveT">Approve event</button>` : ""}
      ${back && !(t.status === "complete" && !isHead()) ? `<button data-status="${back}">← Back to ${STATUS_LABEL[back]}</button>` : ""}
      ${t.status === "draft" && isHead() ? `<button class="link danger" id="delT">Delete draft</button>` : ""}
      ${t.status === "complete" && t.eventId ? `<a class="btn" href="/api/admin/events/${t.eventId}/export">Export .xlsx</a>` : ""}
      ${t.status === "complete" || c.test ? `<button class="danger" id="clearT">${c.test ? "Clear test event" : "Clear tournament…"}</button>` : ""}
    </div>
    ${c.test ? testPanel(t) : ""}
    ${waiting && !live ? `<div class="banner warn" id="approvalMsg">${isHead() ? "A committee member created this event. Approve it (or start the bracket yourself, which approves it) before it can go live." : "This event is waiting approval from the Events Committee Head or an RSC Admin."}</div>` : ""}
    ${t.approval?.approved && !live ? `<p class="note">Approved by ${esc(t.approval.by ?? "staff")}.</p>` : ""}
    ${timingBanner(t)}
    ${t.status === "complete" && !c.test ? `<div class="banner ok">Finished and saved to history${c.official === false ? " as unofficial (not counted in stats)" : ""}${t.eventId ? ` (<a href="/stats?event=${t.eventId}">event page</a>)` : ""}. Result changes from now on update the saved copy. Export the results to Excel first if you want a copy, then clear the tournament to start the next one; its history stays.</div>` : ""}
    ${next === "live" && flagged ? `<div class="banner warn">${flagged} team(s) need fixing before the bracket can start.</div>` : ""}
    ${next === "live" && small.length ? `<div class="banner warn">${small.map((b) => esc(b.name)).join(", ")}: fewer than ${MIN_BRACKET_TEAMS} teams. Merge before starting.</div>` : ""}
    ${next === "live" ? `<p class="note">Pick each bracket's format below. All brackets start together.</p>
    <details class="note"><summary>How the formats use the series lengths</summary>
      <p>The format is picked per bracket: single elimination (any size), double elimination (3 to 8 teams), groups (8 or 16) or Swiss (8 or 16). Playoffs after groups or Swiss use Early rounds (quarterfinals in a 16-team event) / Semifinals / Final. Double elimination uses Early rounds for both brackets, Semifinals for the upper and lower finals, and a Bo7 grand final where the upper bracket team starts 1-0.</p>
      <p>Swiss: 8 teams advance at 2 wins (out at 2 losses), 16 teams at 3 wins (out at 3 losses); half the field goes to the playoff.</p></details>` : ""}
    ${t.status === "signups_closed" ? `<p class="note">Signups are closed. Players can still withdraw until the bracket starts, and you can add late players or teams below.</p>` : ""}
    ${needsFix ? `<div class="banner warn">${[shortAuto.length ? `${shortAuto.length} auto-balanced team${shortAuto.length === 1 ? "" : "s"} lost a player` : "", t.players.length ? `${t.players.length} player${t.players.length === 1 ? "" : "s"} not on a team yet` : ""].filter(Boolean).join(" · ")}. <button class="primary" data-fix="1">Rebalance affected teams only</button></div>` : ""}
    ${shortFull.length ? `<div class="banner warn">${shortFull.length} full team${shortFull.length === 1 ? "" : "s"} lost a player: use <b>Place</b> below to add a sub, or drop the team.</div>` : ""}
    ${review ? `<p class="note">Going back to Signups closed ${{ solo: "deletes the generated teams", team: "keeps teams as they are", mixed: "deletes the auto-balanced teams (full teams stay)" }[c.signupType]}${multi ? " and the brackets" : ""}.</p>` : ""}
    ${live ? `<p class="note">Going back to Team review deletes every bracket's results.${t.status === "live" && c.teamSize > 1 ? " A no-show mid-event? Use <b>sub</b> next to the player in the Teams list: the team keeps its results." : ""}${t.status === "live" ? " A whole team not showing or not responding? Use <b>remove team</b> in the Teams list: its results so far stay, and every series it has left is a forfeit." : ""}</p>` : ""}
    ${levels}
    <div class="banner" id="tMsg"></div>
  </div>
  ${bracketsPanel}
  ${(review || live) && multi ? tabsBar(B, cur, true) : ""}
  ${cur === "all" ? `${disputeList}${overview}${lobbyBox}` : ""}
  ${showBracket ? `<div class="box"><h3>${multi ? esc(curB.name) : "Bracket"} <span class="count">· ${esc(FORMAT_LABEL[curB.format] ?? "")}</span></h3>
    ${disputes ? disputeList : pending ? `<div class="banner info">${pending} result(s) waiting for the other team to confirm.</div>` : `<p class="note" style="margin-top:0">Click a series to set a result, forfeit, or clear it.</p>`}
    ${renderBracket(curB.bracket, { admin: true })}<div id="seriesEdit"></div></div>${lobbyBox}` : ""}

  ${teams.length ? `<div class="box"><h3>Teams${curB && multi ? ` · ${esc(curB.name)}` : ""} <span class="count">(${teams.length})</span></h3>${teamsTable({ ...t, teams, bracket: curB?.bracket ?? null }, multi && !curB ? bname : null)}
    ${review ? `<div class="grid2" style="margin-top:12px">
      <div class="field"><span>Swap two players</span><div class="row"><select id="swapA" aria-label="First player">${everyone.map(opt).join("")}</select><select id="swapB" aria-label="Second player">${everyone.map(opt).join("")}</select><button id="doSwap">Swap</button></div></div>
      <div class="field"><span>Place on a team with an open spot</span><div class="row">
        <select id="placeWho" aria-label="Player"><option value="">RSC ID →</option>${offTeam.map(opt).join("")}</select><input id="placeRsc" placeholder="or RSC ID" aria-label="RSC ID">
        <select id="placeTeam" aria-label="Team">${open.map((tm) => `<option value="${tm.id}">${esc(tm.name)}${multi ? ` (${esc(bname(tm.bracketId))})` : ""}</option>`).join("") || "<option value=''>No open spots</option>"}</select><button id="doPlace">Place</button></div></div>
    </div>${c.signupType !== "team" ? `<div class="row" style="margin-top:12px"><button data-fix="1" ${curB ? `data-bracket="${curB.id}"` : ""} title="Fills auto-balanced teams that lost a player and places new players. Teams that are still whole keep their players.">Rebalance affected teams only</button>
      <button class="link" id="rebalance" ${curB ? `data-bracket="${curB.id}"` : ""}>Re-run all${curB && multi ? ` for ${esc(curB.name)}` : ""} (rebuilds every ${c.signupType === "mixed" ? "auto-balanced " : ""}team, discards manual changes)</button></div>` : ""}` : ""}
    <div class="banner" id="revMsg"></div></div>` : ""}

  ${t.players.length ? `<div class="box"><h3>${review ? "Not on a team yet" : c.signupType === "mixed" ? "Solo signups" : "Signups"} <span class="count">(${t.players.length})</span></h3>${peopleTable(t.players, pre)}</div>` : ""}
  ${lateBox}
  ${waitlist.length ? `<div class="box"><h3>Waitlist <span class="count">(${waitlist.length})</span></h3>${peopleTable(waitlist, false, multi && !curB ? bname : null)}</div>` : ""}
  ${t.dropped?.length ? `<div class="box"><h3>Dropped <span class="count">(${t.dropped.length})</span></h3>${peopleTable(t.dropped, false)}</div>` : ""}
  ${!t.teams.length && !t.players.length ? `<div class="box"><p class="muted" style="margin:0">No signups yet.</p></div>` : ""}`;
}

function setupTab(t, settings) {
  if (!t.exists) return `<div class="box"><p class="muted" style="margin:0">Create a tournament on the Run tab first.</p></div>`;
  const c = t.config;
  const locked = !PRE.includes(t.status);
  // Date picker + time menu in 15-minute steps, US Eastern. Off-grid times round to the nearest 15 min.
  // The start time is limited to 12:00 PM–11:30 PM ET; signups can close at any time.
  const pad = (n) => String(n).padStart(2, "0");
  const dt = (id, iso, fromMin = 720) => {
    let date = "", hm = "";
    if (iso) {
      const p = etParts(Math.round(Date.parse(iso) / 900000) * 900000);
      date = `${p.year}-${p.month}-${p.day}`;
      hm = `${p.hour}:${p.minute}`;
    }
    const opts = [`<option value="">Time…</option>`];
    for (let m = fromMin; m <= 1410; m += 15) { // 15-minute steps, up to 11:30 PM
      const h = Math.floor(m / 60), v = `${pad(h)}:${pad(m % 60)}`;
      const label = `${h % 12 || 12}:${pad(m % 60)} ${h < 12 ? "AM" : "PM"}`;
      opts.push(`<option value="${v}" ${v === hm ? "selected" : ""}>${label}</option>`);
    }
    return `<div class="row" style="flex-wrap:nowrap"><input id="${id}D" type="date" value="${date}" aria-label="Date"><select id="${id}T" aria-label="Time" style="flex:0 0 7.5rem">${opts.join("")}</select></div>`;
  };
  const sel = (id, opts, cur) => `<select id="${id}">${opts.map(([v, l]) => `<option value="${v}" ${String(v) === String(cur ?? "") ? "selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
  const bo = (id, cur, max = 7) => sel(id, [[1, "Bo1"], [3, "Bo3"], [5, "Bo5"], [7, "Bo7"]].filter(([v]) => v <= max), Math.min(Number(cur), max));
  const f = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`;
  return `<fieldset ${locked ? "disabled" : ""} style="border:0;padding:0;margin:0">
  ${locked ? `<div class="banner warn">Config is locked once team review starts.</div>` : ""}
  <div class="box"><h3>Schedule <span class="count">· US Eastern (ET)</span></h3><div class="grid2 wide">
    ${f("Event date & start time", dt("tStart", c.startTime))}
    ${f("Signups close", dt("tSignupClose", c.signupClose, 0))}
  </div><p class="note" id="schedNote">Signups close on their own. Staff can add late players.</p></div>
  <div class="box"><h3>Basics</h3><div class="grid2">
    ${f("Name", `<input id="tName" value="${esc(t.name)}">`)}
    ${f("Game mode", sel("tMode", Object.entries(MODE_LABEL), c.gameMode))}
    ${f("Team size", `<select id="tSize"></select>`)}
    ${f("Signup type", `<select id="tType"></select>`)}
    <span id="joinWrap">${f("Full teams: how teammates join", sel("tJoin", [["direct", "Captain adds teammates directly"], ["invite", "Teammates must accept an invite"]], c.teamJoin ?? "direct"))}</span>
  </div><p class="note" id="joinNote"></p>${f("Description", `<textarea id="tDesc" rows="3" style="font:inherit">${esc(c.description)}</textarea>`)}
    <h4 style="margin:12px 0 6px;font-size:13px" class="muted">Season and stats</h4><div class="grid2">
    ${f("Season · event number", `<div class="row" style="flex-wrap:nowrap"><input id="tSeason" type="number" min="1" value="${c.season ?? ""}" aria-label="Season" placeholder="${t.auto?.season != null ? `Auto: ${t.auto.season}` : "Season"}"><input id="tEventNo" type="number" min="1" value="${c.eventNumber ?? ""}" aria-label="Event number" placeholder="${t.auto?.eventNumber != null ? `Auto: #${t.auto.eventNumber}` : "Event #"}"></div><p class="note" style="margin:4px 0 0">Leave both blank: they're filled in automatically when the event is saved to history (current season, next event number).</p>`)}
    ${f("Stats", `<label style="display:flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" id="tOfficial" ${c.official !== false && !c.test ? "checked" : ""} ${c.test ? "disabled" : ""}> Counts toward stats (official)</label><span class="note">Untick for a test or practice event: it runs normally and is saved to History, but stays off leaderboards, player pages and the public Events list. You can change this later in History.</span>`)}
  </div></div>
  <div class="box"><h3>Who can play</h3><div class="grid2">
    ${f("Split", sel("tSplit", Object.entries(SPLIT_LABEL), c.split))}
  </div>
    <div id="offerWrap" class="field" style="margin-top:8px"><span>Brackets offered</span><div class="offer" id="offerBoxes"></div></div>
    <p class="note" id="splitNote"></p>
  <p class="note"><span id="seedNote">Seeding is random.</span></p>
  <div id="restrBox">
    <div class="grid2">
      <span id="capWrap">${f(`<span id="capLabel">MMR cap (team total, blank = none)</span>`, `<input id="tCap" type="number" min="1" value="${c.mmrCap ?? ""}">`)}</span>
      ${f("Tier (this tier and below)", sel("tTier", [["", "None"], ...settings.tierOrder.map((x) => [x, x])], c.tier))}
    </div>
  </div></div>
  <details class="box" id="seriesBox"><summary style="cursor:pointer"><b>Series length</b> <span class="muted">· Bo${c.bestOf.default} / Bo${c.bestOf.semis} / Bo${c.bestOf.final} (click to change)</span></summary>
    <div style="margin-top:8px"><div class="grid2">
    ${f("Early rounds", bo("tBoDef", c.bestOf.default, 5))}${f("Semifinals", bo("tBoSemi", c.bestOf.semis))}${f("Final", bo("tBoFinal", c.bestOf.final))}
    ${f("Swiss rounds", bo("tBoSwiss", c.bestOf.swiss ?? 3, 5))}${f("Group series", sel("tGroupSeries", [["fixed3", "Fixed 3 games (all played)"], ["bo3", "Best of 3"], ["bo5", "Best of 5"]], c.groupSeries ?? "fixed3"))}
  </div>
    <p class="note">The format is picked per bracket on the Run tab when you start it.</p></div></details>
  <div class="row"><button class="primary" id="saveT">Save settings</button></div><div class="banner" id="setupMsg"></div>
  </fieldset>`;
}

// ---------- Events tab: upcoming events, Discord announcements ----------

let UP_EDIT = null; // id of the upcoming event being edited in the form, or null for a new one

/** Date picker + time menu in 15-minute steps, US Eastern (same as the tournament Setup). fromMin 720 = the start-time window (12:00 PM-11:30 PM). */
function etPicker(id, iso, fromMin = 0) {
  const pad = (n) => String(n).padStart(2, "0");
  let date = "", hm = "";
  if (iso) { const p = etParts(Math.round(Date.parse(iso) / 900000) * 900000); date = `${p.year}-${p.month}-${p.day}`; hm = `${p.hour}:${p.minute}`; }
  const opts = [`<option value="">Time…</option>`];
  const label = (h, mm) => `${h % 12 || 12}:${pad(mm)} ${h < 12 ? "AM" : "PM"}`;
  for (let m = fromMin; m <= (fromMin === 0 ? 1425 : 1410); m += 15) { // signup times may go to 11:45 PM; the start stays 12:00 PM to 11:30 PM
    const h = Math.floor(m / 60), v = `${pad(h)}:${pad(m % 60)}`;
    opts.push(`<option value="${v}" ${v === hm ? "selected" : ""}>${label(h, m % 60)}</option>`);
  }
  if (hm && !opts.some((o) => o.includes(`value="${hm}"`))) opts.push(`<option value="${hm}" selected>${label(Number(hm.slice(0, 2)), Number(hm.slice(3)))}</option>`); // a saved time outside the menu still shows
  return `<div class="row" style="flex-wrap:nowrap"><input id="${id}D" type="date" value="${date}" aria-label="Date"><select id="${id}T" aria-label="Time" style="flex:0 0 7.5rem">${opts.join("")}</select></div>`;
}

/** Names for a set of pings. A role removed from the list since shows as its id, so the card still says who was notified. */
const pingNames = (p, roles) => [...(p.everyone ? ["@everyone"] : []), ...p.roles.map((id) => roles.find((r) => r.id === id)?.label ?? `role ${id}`)];
// Role rows a Head has changed but not saved, kept so a redraw of the tab (after any other button) doesn't lose them.
let UP_ROLE_DRAFT = null; // { roles: [{ label, id }], everyoneOk } or null
// One editable row of the Discord role list (also used when "Add role" is pressed).
const roleRow = (r = { id: "", label: "" }) => `<div class="row upRoleRow" style="flex-wrap:nowrap;margin-bottom:6px"><input class="upRL" value="${esc(r.label)}" placeholder="Label (e.g. Events)" maxlength="40" aria-label="Role label" style="flex:1 1 9rem"><input class="upRI" value="${esc(r.id)}" placeholder="Role ID" inputmode="numeric" maxlength="20" aria-label="Role ID" style="flex:1 1 11rem"><button class="danger upRX" type="button" aria-label="Remove role">Remove</button></div>`;
function eventsTab(up, t) {
  if (!up) return `<div class="box loading">Loading…</div>`;
  if (up.loadError) return `<div class="banner bad">Couldn't load upcoming events: ${esc(up.loadError)}</div><p class="note">The other tabs still work. If this follows a deploy, check that the database migration ran (docs/deploy.md).</p>`;
  const head = isHead();
  const conn = up.connection;
  const cur = UP_EDIT ? up.events.find((e) => e.id === UP_EDIT && e.status === "scheduled") : null;
  if (UP_EDIT && !cur) UP_EDIT = null;
  const f = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`;
  const roles = conn.roles ?? [];
  const connBox = `<div class="box"><h3>Discord announcements</h3>
    ${conn.webhook === "ok" ? `<div class="banner ok">Connected. <b>Announce to Discord</b> posts to the announcements channel${roles.length ? " and pings the roles you tick" : ""}.</div>`
      : conn.webhook === "invalid" ? `<div class="banner warn">The webhook secret isn't a valid Discord webhook URL. A Head needs to fix it (see docs/handover.md). Until then, use <b>Copy for Discord</b>.</div>`
      : `<div class="banner info">Not connected to Discord yet. Use <b>Copy for Discord</b> and paste the post yourself. A Head can connect a webhook (see docs/handover.md).</div>`}
    ${head ? `<h4 style="margin:8px 0 4px;font-size:13px">Roles to ping <span class="muted">(up to ${conn.maxRoles ?? 5})</span></h4>
      <div id="upRoles">${(UP_ROLE_DRAFT?.roles ?? roles).map(roleRow).join("")}</div>
      ${UP_ROLE_DRAFT ? `<p class="note" style="color:var(--warn,#c80)">Unsaved changes. Press <b>Save roles</b> to keep them.</p>` : ""}
      <div class="row"><button type="button" id="upRoleAdd" ${(UP_ROLE_DRAFT?.roles ?? roles).length >= (conn.maxRoles ?? 5) ? "disabled" : ""}>Add role</button>
        <label style="display:flex;gap:6px;align-items:center;font-weight:400"><input type="checkbox" id="upEveryoneOk" ${(UP_ROLE_DRAFT?.everyoneOk ?? conn.everyoneOk) ? "checked" : ""}> Allow <b>@everyone</b> (pings the whole server)</label></div>
      <div class="row" style="margin-top:8px"><button class="primary" id="upRoleSave">Save roles</button>${conn.webhook === "ok" ? `<button id="upTest">Send test message</button>` : ""}</div>
      <p class="note">Role ID: in Discord (Developer Mode on), Server Settings → Roles → right-click the role → Copy Role ID. The label is only for you; Discord never sees it. Each announcement lets you tick which of these to ping.</p>`
      : `<p class="note">${roles.length ? `Roles you can ping: ${roles.map((r) => esc(r.label)).join(", ")}${conn.everyoneOk ? " and @everyone" : ""}.` : "No roles are set, so announcements won't ping anyone. A Head can add them."}</p>`}
    <div class="banner" id="upConnMsg"></div></div>`;
  const form = `<div class="box"><h3>${cur ? `Edit: ${esc(cur.title)}` : "New upcoming event"} <span class="count">· times in US Eastern (ET)</span></h3>
    <div class="grid2 wide">
      ${f("Title", `<input id="upTitle" maxlength="100" value="${esc(cur?.title ?? "")}" placeholder="e.g. Friday Cup">`)}
      ${f("Short summary <span class='muted'>(one or two lines, up to 200 characters)</span>", `<input id="upSummary" maxlength="200" value="${esc(cur?.summary ?? "")}" placeholder="3v3 single elimination, all tiers">`)}
    </div>
    ${f("Details <span class='muted'>(rules, format, prizes; shown when a player opens the event)</span>", `<textarea id="upDetails" rows="4" maxlength="1500" style="font:inherit">${esc(cur?.details ?? "")}</textarea>`)}
    <div class="grid2 wide" style="margin-top:8px">
      ${f("Event date & start time <span class='muted'>(12:00 PM to 11:30 PM)</span>", etPicker("upStart", cur?.startsAt, 720))}
      ${f("Signups open <span class='muted'>(optional)</span>", etPicker("upOpen", cur?.signupsOpenAt))}
      ${f("Signups close <span class='muted'>(optional)</span>", etPicker("upClose", cur?.signupCloseAt))}
      ${f("Discord announcement link <span class='muted'>(optional)</span>", `<input id="upLink" value="${esc(cur?.announcementUrl ?? "")}" placeholder="https://discord.com/channels/…">`)}
    </div>
    <div class="row" style="margin-top:8px"><button class="primary" id="upSave">${cur ? "Save changes" : "Add event"}</button>${cur ? `<button id="upCancel">Cancel</button>` : ""}</div>
    ${cur?.announced ? `<p class="note">${conn.webhook === "ok" ? "Saving also updates the Discord post." : "Discord isn't connected, so saving won't change the Discord post. Edit it there by hand."}</p>` : ""}<div class="banner" id="upMsg"></div></div>`;
  const sched = up.events.filter((e) => e.status === "scheduled"), started = up.events.filter((e) => e.status === "started");
  const card = (e) => `<div class="box"><div class="row" style="justify-content:space-between;align-items:baseline"><b>${esc(e.title)}</b>
      <span>${e.announced ? `<span class="pill ok">Announced</span>` : e.postDeleted ? `<span class="pill warn">Post deleted in Discord</span>` : `<span class="pill">Not announced</span>`}</span></div>
    <div class="note" style="margin:4px 0">Starts ${esc(fmt(e.startsAt))}${e.signupCloseAt ? ` · signups close ${esc(fmt(e.signupCloseAt))}` : ""}</div>
    ${e.summary ? `<div>${esc(e.summary)}</div>` : ""}
    ${!e.announced && (roles.length || (conn.webhook === "ok" && conn.everyoneOk)) ? `<div class="row" style="margin-top:6px"><span class="note">Ping:</span>
      ${roles.map((r) => `<label style="display:flex;gap:4px;align-items:center;font-weight:400"><input type="checkbox" data-upping="${e.id}" value="${esc(r.id)}" ${!e.postDeleted || e.repost?.roles.includes(r.id) ? "checked" : ""}> ${esc(r.label)}</label>`).join("")}
      ${conn.webhook === "ok" && conn.everyoneOk ? `<label style="display:flex;gap:4px;align-items:center;font-weight:600;color:var(--bad)"><input type="checkbox" data-upping="${e.id}" value="everyone" ${e.postDeleted && e.repost?.everyone ? "checked" : ""}> @everyone</label>` : ""}</div>` : ""}
    ${e.announced && e.pinged ? `<div class="note" style="margin-top:4px">Pinged: ${pingNames(e.pinged, roles).map(esc).join(", ") || "nobody"}</div>` : ""}
    ${e.postDeleted ? `<div class="note" style="margin-top:4px">Its Discord post was deleted in Discord. That post pinged: ${pingNames(e.pinged, roles).map(esc).join(", ") || "nobody"}. The ticks start as that${conn.webhook === "ok" ? "; press Announce again to repost" : ""}.</div>` : ""}
    <div class="row" style="margin-top:8px">
      <button data-upedit="${e.id}">Edit</button>
      ${conn.webhook === "ok" ? `<button class="primary" data-upann="${e.id}">${e.announced ? "Update Discord post" : e.postDeleted ? "Announce again" : "Announce to Discord"}</button>` : ""}
      <button data-upcopy="${e.id}">Copy for Discord</button>
      <button data-upstart="${e.id}" ${up.tournamentExists ? 'disabled title="A tournament already exists. Finish or clear it first."' : ""}>Start event</button>
      <button class="danger" data-updel="${e.id}">Delete</button></div></div>`;
  return `${connBox}${form}<div class="box" style="border:0;padding:0"><h3 style="margin:8px 0">Scheduled <span class="count">(${sched.length})</span></h3>
    ${sched.length ? sched.map(card).join("") : `<p class="muted">No upcoming events. Add one above and players will see it on the home page with a countdown.</p>`}
    <div class="banner" id="upListMsg"></div>
    ${up.tournamentExists ? `<p class="note">Start event is available once the current tournament is finished and cleared.</p>` : ""}</div>
    ${started.length ? `<details class="box"><summary>Already started <span class="count">(${started.length})</span></summary>
      <p class="note">If a started event's tournament was deleted before it ran, return it to the upcoming list to edit or start it again.</p>
      ${started.map((e) => `<div class="row" style="justify-content:space-between;border-top:1px solid var(--line);padding:6px 0"><span><b>${esc(e.title)}</b> <span class="muted">${esc(fmt(e.startsAt))}</span></span>
        <span class="row"><button data-upreopen="${e.id}" ${up.tournamentExists ? 'disabled title="A tournament exists. Clear it first."' : ""}>Back to upcoming</button><button class="danger" data-updel="${e.id}">Delete</button></span></div>`).join("")}</details>` : ""}`;
}

function historyTab(h) {
  const head = isHead();
  const P = h.points;
  const num = (id, v) => `<input id="${id}" type="number" min="0" value="${v}" style="width:6rem">`;
  const f = (label, input) => `<label class="field"><span>${label}</span>${input}</label>`;
  return `<div class="box"><h3>Seasons</h3>
    <div class="scroll"><table><thead><tr><th>#</th><th>Name</th><th class="n">Events</th><th></th><th></th></tr></thead><tbody>
      ${h.seasonList.map((s) => { const n = h.seasons.find((x) => x.number === s.number)?.events ?? 0; return `<tr><td>${s.number}</td><td>${esc(s.name)} ${s.current ? `<span class="pill ok">Current</span>` : ""}</td><td class="n">${n}</td>
        <td><a href="/stats?season=${s.number}">Leaderboard</a></td>
        <td class="acts">${!head ? "" : `${s.current ? "" : `<button class="link" data-scur="${s.id}">Make current</button>`}<button class="link" data-sren="${s.id}" data-name="${esc(s.name)}">Rename</button>${!s.current && !n ? `<button class="link danger" data-sdel="${s.id}">Delete</button>` : ""}`}</td></tr>`; }).join("")}
    </tbody></table></div>
    ${!head ? `<p class="note">Seasons, points and archived events are managed by an Events Committee Head or an Admin. You can mark an event official or unofficial.</p>` : `<div class="row" style="margin-top:8px"><input id="sNum" type="number" min="1" placeholder="Number" aria-label="Season number" style="width:7rem"><input id="sName" placeholder="Name (optional)" aria-label="Season name"><label><input type="checkbox" id="sCur" checked> Make current</label><button class="primary" id="addSeason">Add season</button></div>
    <p class="note">New tournaments default to the current season and the next event number. Change them in Setup if needed. Event counts include official events only.</p>
    <div class="banner" id="seasonMsg"></div>`}</div>
  <div class="box"><h3>Points</h3>
    ${head ? `<div class="row">${f("1st", num("p_first", P.first))}${f("2nd", num("p_second", P.second))}${f("3rd–4th", num("p_top4", P.top4))}${f("5th–8th", num("p_top8", P.top8))}${f("Others", num("p_played", P.played))}${f("Per series won", num("p_series_win", P.series_win))}</div>
    <div class="row" style="margin-top:8px"><button class="primary" id="savePoints">Save points</button></div>
    <p class="note">Applies to every event, past and future: leaderboards are recalculated from saved results. Per-bracket weights (below) multiply an event's points.</p>
    <div class="banner" id="pointsMsg"></div>` : `<p style="margin:0">1st ${P.first} · 2nd ${P.second} · 3rd–4th ${P.top4} · 5th–8th ${P.top8} · others ${P.played} · +${P.series_win} per series won</p>`}</div>
  <div class="box"><h3>Archived events <span class="count">(${h.events.length})</span></h3>
    ${h.events.length ? `<div class="scroll"><table><thead><tr><th>Date</th><th>Season</th><th class="n">#</th><th>Event</th><th>Mode</th><th class="n">Teams</th><th></th></tr></thead><tbody>
      ${h.events.map((e) => `<tr><td class="muted">${new Date((e.startedAt ?? e.archivedAt.replace(" ", "T") + "Z")).toLocaleDateString()}</td><td>${e.season ?? "—"}</td><td class="n">${e.number ?? "—"}</td>
        <td><a href="/stats?event=${e.id}">${esc(e.name)}</a> ${e.official ? "" : `<span class="pill warn">Unofficial</span>`}</td><td>${esc(MODE_LABEL[e.gameMode] ?? e.gameMode)} ${e.teamSize}v${e.teamSize}</td><td class="n">${e.teamCount}</td>
        <td class="acts"><a class="link" href="/api/admin/events/${e.id}/export">Export</a><button class="link" data-eoff="${e.id}" data-to="${e.official ? 0 : 1}">${e.official ? "Make unofficial" : "Make official"}</button>${head ? `<button class="link" data-eedit="${e.id}">Edit</button><button class="link danger" data-edel="${e.id}" data-name="${esc(e.name)}">Delete</button>` : ""}</td></tr>
        ${!head ? "" : `<tr id="eform${e.id}" class="hidden"><td colspan="7"><div class="row">
          ${f("Name", `<input id="ename${e.id}" value="${esc(e.name)}">`)}
          ${f("Season", `<select id="eseason${e.id}">${h.seasonList.map((s) => `<option value="${s.number}" ${s.number === e.season ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>`)}
          ${f("Event #", `<input id="enum${e.id}" type="number" min="1" value="${e.number ?? ""}" style="width:6rem">`)}
          ${e.bracketList.map((b) => f(`${e.bracketList.length > 1 ? esc(b.name) + " " : ""}weight`, `<input type="number" step="0.1" min="0" max="10" data-w="${e.id}" data-bid="${b.id}" value="${b.weight}" style="width:5rem">`)).join("")}
          <button class="primary" data-esave="${e.id}">Save</button></div></td></tr>`}`).join("")}
    </tbody></table></div>` : `<p class="muted">No finished events yet. Tournaments are saved here automatically when they finish.</p>`}
    <div class="banner" id="eventsMsg"></div></div>`;
}

function maintenanceBox(settings) {
  const m = settings.maintenance ?? { on: false, message: "" };
  return `<div class="box"><h3>Maintenance mode</h3>
    <p class="note" style="margin-top:0">Takes the site offline for everyone except staff, so you can deploy an update or run a database migration safely. Players and the public see a "down for maintenance" page with your message. Staff can still sign in and turn it off here. Do this between events: nobody can sign up, report scores or see brackets while it is on.</p>
    <div class="row"><input id="maintMsg" maxlength="300" value="${esc(m.message ?? "")}" placeholder="Message (optional): e.g. Back in about 15 minutes" aria-label="Maintenance message"><button class="${m.on ? "" : "danger"}" id="maintToggle" data-on="${m.on ? 1 : 0}">${m.on ? "Turn off maintenance" : "Turn on maintenance"}</button>${m.on ? `<button id="maintSave">Update message</button>` : ""}</div>
    ${m.on ? `<div class="banner warn">On. Only staff can use the site.</div>` : `<div class="banner info">Off. The site is open to everyone.</div>`}<div class="banner" id="maintStatus"></div></div>`;
}

function seasonTab(settings) {
  return `${maintenanceBox(settings)}<div class="box"><h3>Contracts sheet</h3>
    <p class="note" style="margin-top:0">Paste the sheet ID or URL. It must be shared "anyone with the link can view" and have MMS and Contracts tabs. Change it each season.</p>
    <div class="row"><input id="sheetId" value="${esc(settings.sheetId)}" placeholder="Sheet ID or URL" aria-label="Sheet ID or URL"><button class="primary" id="saveSheet">Save</button><button id="refresh">${icon("refresh")}Refresh</button></div>
    <div class="banner" id="sheetMsg"></div><div id="status">${sheetStatus(settings.status)}</div></div>
  <div class="box"><h3>Tier order</h3>
    <p class="note" style="margin-top:0">One tier per line, highest first. Names must match the Tier column in the sheet.</p>
    <textarea id="tiers" rows="10" aria-label="Tier order">${esc(settings.tierOrder.join("\n"))}</textarea>
    <div class="row" style="margin-top:8px"><button class="primary" id="saveTiers">Save</button><button id="fillTiers">Fill from sheet</button></div>
    <div class="banner" id="tierMsg"></div></div>
  <div class="box"><h3>Divisions</h3>
    <p class="note" style="margin-top:0">Used when brackets are split by division. From the tier order: top 3 tiers are Upper, bottom 3 are Lower, the rest are Mid.</p>
    ${settings.tierOrder.length ? `<div class="set">${["upper", "mid", "lower"].map((d) => `<span class="k">${DIV_LABEL[d]}</span><span class="v">${divisions(settings.tierOrder)[d].map(esc).join(", ") || "—"}</span>`).join("")}</div>` : `<p class="muted" style="margin:0">Set the tier order first.</p>`}</div>`;
}

let PL_Q = ""; // Players tab search text (lower case), kept across redraws
const plHit = (q, ...vals) => !q || vals.some((v) => String(v ?? "").toLowerCase().includes(q));
const NONE_ROW = (n, text) => `<tr><td colspan="${n}" class="muted">${text}</td></tr>`;
const overrideRows = (list, q) => list.length ? list.map((o) => `<tr><td class="mm">${esc(o.rscId)}</td><td><span class="nm">${esc(o.name ?? "")}</span></td><td class="n">${o.mmr}</td><td>${esc(o.tier ?? "")}</td><td class="n"><button class="link danger" data-delov="${esc(o.rscId)}">remove</button></td></tr>`).join("") : NONE_ROW(5, q ? "No overrides match." : "No overrides yet.");
const linkRows = (list, q) => list.length ? list.map((l) => `<tr><td class="mm">${esc(l.rscId)}</td><td><span class="nm">${esc(l.name ?? "")}</span>${l.manual ? ` <span class="pill">manual</span>` : ""}</td><td class="mm">${esc(l.discordId)}</td><td class="n"><button class="link danger" data-dellink="${esc(l.discordId)}">unlink</button></td></tr>`).join("") : NONE_ROW(4, q ? "No links match." : "No links yet.");
const overrideCount = (shown, total, q) => (q ? `${shown} of ${total}` : String(total));
const linkCount = (n, q) => (q ? `${n} found` : `latest ${n}`);

function playersTab(settings, overrides, links) {
  const tiers = [["", "Tier (optional)"], ...settings.tierOrder.map((x) => [x, x])];
  const q = PL_Q;
  const shownOv = overrides.filter((o) => plHit(q, o.name, o.rscId));
  return `<div class="box"><h3>Find a player</h3>
    <input id="plSearch" type="search" value="${esc(PL_Q)}" placeholder="Search by player name or RSC ID" aria-label="Search players by name or RSC ID" autocomplete="off" style="width:100%;max-width:420px">
    <p class="note" style="margin:4px 0 0">Filters both lists below.</p></div>
  <div class="box"><h3>MMR overrides <span class="count">(<span id="ovCount">${overrideCount(shownOv.length, overrides.length, q)}</span>)</span></h3>
    <p class="note" style="margin-top:0">For players with no Contracts row. Used for MMR and tier at signup.</p>
    <div class="scroll"><table><thead><tr><th>RSC ID</th><th>Player</th><th class="n">MMR</th><th>Tier</th><th></th></tr></thead><tbody id="ovBody">${overrideRows(shownOv, q)}</tbody></table></div>
    <div class="row" style="margin-top:8px"><input id="ovRsc" placeholder="RSC ID" aria-label="RSC ID"><input id="ovMmr" type="number" placeholder="MMR" aria-label="MMR">
      <select id="ovTier" aria-label="Tier">${tiers.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join("")}</select><button class="primary" id="saveOv">Save override</button></div>
    <div class="banner" id="ovMsg"></div></div>
  <div class="box"><h3>Identity links <span class="count">(<span id="lkCount">${linkCount(links.length, q)}</span>)</span></h3>
    <p class="note" style="margin-top:0">Link a Discord account to an RSC ID by hand (for players not matched in MMS).</p>
    <div class="row"><input id="lkDiscord" placeholder="Discord user ID" inputmode="numeric" aria-label="Discord user ID"><input id="lkRsc" placeholder="RSC ID" aria-label="RSC ID"><button class="primary" id="addLink">Link</button></div>
    <div class="banner" id="linkMsg"></div>
    <div class="scroll" style="margin-top:8px;max-height:420px"><table><thead><tr><th>RSC ID</th><th>Player</th><th>Discord ID</th><th></th></tr></thead><tbody id="lkBody">${linkRows(links, q)}</tbody></table></div></div>`;
}

function teamTab(admins, guildCheck) {
  const head = isHead(), admin = isAdminRole();
  // Who I may manage: an Admin manages everyone (but not their own role, nor a protected account's);
  // an Events Committee Head manages committee members only. The server enforces the same rules.
  const canManage = (a) => !a.protected && a.discordId !== ME_ID && (admin || a.role === "member");
  const canChangeRole = (a) => admin && !a.protected && a.discordId !== ME_ID;
  const roleChoices = admin ? Object.entries(ROLE_LABEL) : [["member", ROLE_LABEL.member]];
  const day = (s) => (s ? new Date(s.replace(" ", "T") + "Z").toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" }) : "—");
  const paused = admins.filter((a) => a.pausedAt);
  const roleSel = (id, cur) => `<select id="${id}" aria-label="Role">${roleChoices.map(([v, l]) => `<option value="${v}" ${v === cur ? "selected" : ""}>${l}</option>`).join("")}</select>`;
  return `<div class="box"><h3>Team <span class="count">(${admins.length})</span></h3>
    ${paused.length ? `<div class="banner warn">${paused.length} staff ${paused.length === 1 ? "member is" : "members are"} paused: they signed in while not in the RSC Discord. ${head ? `Restore them if they're still staff, or remove them.${admin ? "" : " (Paused Heads and Admins can only be restored by an Admin.)"}` : "An Events Committee Head or an Admin can restore or remove them."}</div>` : ""}
    <div class="scroll"><table><thead><tr><th>Discord ID</th><th>User</th><th>Role</th>${guildCheck ? "<th>In server</th>" : ""}${head ? "<th></th>" : ""}</tr></thead><tbody>
      ${admins.map((a) => `<tr class="${a.pausedAt ? "flag" : ""}"><td>${esc(a.discordId)}</td><td>${esc(a.label ?? "")}${a.pausedAt ? `<br><span class="issues">Paused: not in server since ${day(a.pausedAt)}</span>` : ""}</td>
        <td>${canChangeRole(a) ? `<select data-role="${esc(a.discordId)}" aria-label="Role">${Object.entries(ROLE_LABEL).map(([v, l]) => `<option value="${v}" ${v === a.role ? "selected" : ""}>${l}</option>`).join("")}</select>` : esc(ROLE_LABEL[a.role] ?? a.role)}</td>
        ${guildCheck ? `<td class="muted">${a.pausedAt ? "No" : a.lastSeen ? `Yes · ${day(a.lastSeen)}` : "Not checked yet"}</td>` : ""}
        ${head ? `<td class="n">${a.protected ? `<span class="pill">protected</span>` : canManage(a) ? `${a.pausedAt ? `<button class="link" data-restore="${esc(a.discordId)}">Restore</button> ` : ""}<button class="link danger" data-del="${esc(a.discordId)}">${a.pausedAt ? "Remove" : "remove"}</button>` : ""}</td>` : ""}</tr>`).join("")}
    </tbody></table></div>
    ${head ? `<div class="row" style="margin-top:8px"><input id="newId" placeholder="Discord user ID" inputmode="numeric" aria-label="Discord user ID"><input id="newLabel" placeholder="User (optional)" aria-label="User">${roleSel("newRole", "member")}<button class="primary" id="addAdmin">Add</button></div>
    <p class="note">Discord → Settings → Advanced → Developer Mode, then right-click a user → Copy User ID.</p>` : ""}
    <p class="note"><b>Admin</b>: everything, including the site itself (maintenance mode, Contracts sheet, tier order), who the Admins and Heads are, and clearing the audit log.
      <b>Events Committee Head</b>: everything about events: runs and deletes events, seasons, points and archived events, MMR overrides and identity links, Discord announcement settings, committee members, and the audit log (view only).
      <b>Events Committee Member</b>: sets up, runs and reports events, and clears a finished tournament; can't enter results for a series they're playing in.</p>
    ${head ? `<div class="banner" id="adminMsg"></div>` : `<p class="note">Only an Events Committee Head or an Admin can add or remove people.</p>`}</div>`;
}

function auditTab(rows) {
  return `<div class="box"><div class="row" style="justify-content:space-between"><h3 style="margin:0">Audit log</h3>${rows.length && isAdminRole() ? `<button class="danger" id="clearAudit">Clear log</button>` : ""}</div>
    <div class="banner" id="auditMsg"></div>
    ${rows.length ? `<div class="scroll"><table><thead><tr><th>When</th><th>Who</th><th>Role</th><th>Action</th><th>Detail</th></tr></thead><tbody id="auditBody">${auditRows(rows)}</tbody></table></div>
    ${rows.length >= 100 ? `<div class="row" style="margin-top:8px"><button id="moreAudit" data-before="${rows[rows.length - 1].id}">Load older</button></div>` : ""}` : `<p class="muted">Nothing recorded yet.</p>`}
    <p class="note">Every change made from the admin page is recorded: results, settings, status changes, clears and staff changes.</p></div>`;
}
const auditRows = (rows) => rows.map((r) => `<tr><td class="muted">${new Date(r.at.replace(" ", "T") + "Z").toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}</td><td>${esc(r.name ?? r.discordId)}</td><td class="muted">${({ admin: "Admin", head: "Head", member: "Member" })[r.role] ?? esc(r.role)}</td><td>${esc(r.action)}</td><td>${esc(r.detail ?? "")}</td></tr>`).join("");

let lastStatus = null;
// Data every tab needs, kept briefly so switching tabs doesn't reload it. Actions, Refresh and auto-refresh reload everything.
let SHARED = null;            // { at, me, settings, admins, guildCheck, t }
const TAB_DATA = new Map();   // one tab's own data: key -> { at, data }
const SHARED_MS = 30000, TAB_MS = 60000;
const quiet = (p) => { p.catch(() => {}); return p; }; // started early, awaited later: no unhandled-rejection noise

/** opts.tabSwitch: reuse data loaded in the last 30 s (tab-only data: 60 s) and fetch only what this tab still needs. */
async function load(opts = {}) {
  const app = $("app");
  const reuse = !!opts.tabSwitch && !!SHARED && Date.now() - SHARED.at < SHARED_MS;
  if (!opts.tabSwitch) TAB_DATA.clear();
  let me, settingsP, adminsP, tP;
  if (reuse) {
    me = SHARED.me;
    // During an event the Run tab always shows the latest bracket and results.
    if (tab === "run" && LIVE_STATUSES.includes(lastStatus)) tP = api("/api/tournament");
  } else {
    // Start everything at once; the staff answers are only used once /api/me confirms this is staff.
    settingsP = quiet(api("/api/admin/settings")); adminsP = quiet(api("/api/admin/admins")); tP = quiet(api("/api/tournament"));
    me = await api("/api/me").catch(() => ({ loggedIn: false }));
    renderHeader(me, "admin");
  }
  if (gatePage(me)) { $("tabs").innerHTML = ""; return (app.innerHTML = gatePage(me)); }
  if (!me.loggedIn) { $("tabs").innerHTML = ""; return (app.innerHTML = `<div class="box"><p>Sign in to continue.</p><a class="btn primary" href="/auth/login">Sign in with Discord</a></div>`); }
  if (!me.isAdmin) { $("tabs").innerHTML = ""; return (app.innerHTML = me.staffPaused ? `<div class="banner warn">Your staff access was paused because you weren't in the RSC Discord when you signed in. Ask an RSC Admin to restore it (an Events Committee Head can restore committee members).</div>` : `<div class="banner bad">Staff only.</div>`); }
  ROLE = ["admin", "head", "member"].includes(me.role) ? me.role : "member";
  ME_ID = me.discordId ?? null;
  // Admin: every tab. Events Committee Head: every tab except Admin (site settings). Member: the event tabs.
  TABS = isAdminRole() ? ALL_TABS : isHead() ? ALL_TABS.filter(([k]) => k !== "season") : ALL_TABS.filter(([k]) => MEMBER_TABS.includes(k));
  if (tab === "admins") tab = "team";

  const head = isHead();
  // A tab's own data: reused for a minute when only switching tabs.
  const tabData = (key, url) => {
    const c = TAB_DATA.get(key);
    if (opts.tabSwitch && c && Date.now() - c.at < TAB_MS) return c.data;
    return api(url).then((d) => { TAB_DATA.set(key, { at: Date.now(), data: d }); return d; });
  };
  const players = head && tab === "players"; // overrides and links are only shown on the Players tab
  const [settings, { admins, guildCheck }, t, ov, lk, hist, audit, up] = await Promise.all([
    reuse ? SHARED.settings : settingsP, reuse ? { admins: SHARED.admins, guildCheck: SHARED.guildCheck } : adminsP, tP ?? SHARED.t,
    players ? tabData("overrides", "/api/admin/overrides") : { overrides: [] },
    players ? tabData("links:" + PL_Q, "/api/admin/links" + (PL_Q ? `?q=${encodeURIComponent(PL_Q)}` : "")) : { links: [] },
    tab === "history" ? tabData("history", "/api/admin/history") : null,
    head && tab === "audit" ? tabData("audit", "/api/admin/audit") : null,
    tab === "events" ? Promise.resolve(tabData("events", "/api/admin/upcoming")).catch((e) => ({ loadError: e.message })) : null,
  ]);
  if (!reuse) SHARED = { at: Date.now(), me, settings, admins, guildCheck, t };
  else SHARED.t = t;
  lastStatus = t.exists ? t.status : null;
  const overrides = ov.overrides, links = lk.links;
  if (!TABS.some(([k]) => k === tab)) tab = t.exists ? "run" : "setup";
  if (tab === "setup" && !t.exists) tab = "run";

  $("tabs").innerHTML = TABS.map(([k, l]) => `<button class="${k === tab ? "on" : ""}" data-tab="${k}">${l}</button>`).join("");
  document.querySelectorAll("[data-tab]").forEach((b) => (b.onclick = () => { tab = b.dataset.tab; try { localStorage.setItem(TAB_KEY, tab); } catch { /* */ } load({ tabSwitch: true }); }));
  app.innerHTML = { run: () => runTab(t), setup: () => setupTab(t, settings), season: () => seasonTab(settings), history: () => historyTab(hist), players: () => playersTab(settings, overrides, links), team: () => teamTab(admins, guildCheck), audit: () => auditTab(audit?.entries ?? []), events: () => eventsTab(up, t) }[tab]();
  if (!reuse) markUpdated();

  /** Run fn; on success toast + reload, on error show banner. */
  const guard = (msgId, fn, done) => async () => {
    try { const r = await fn(); if (done || r?.note) toast(r?.note ?? done); load(); } // the server's note (e.g. approval) wins
    catch (e) { if (e.message !== "Cancelled.") banner($(msgId), e.message); }
  };
  const on = (id, fn) => { if ($(id)) $(id).onclick = fn; };
  const iso = (id) => {
    const d = $(id + "D")?.value, tm = $(id + "T")?.value;
    if (!d && !tm) return null;
    if (!d || !tm) throw new Error("Pick both a date and a time for each schedule field.");
    return new Date(etToMs(d, tm)).toISOString();
  };
  const c = t.config;

  // ---- Run ----
  const rv = (fn, done) => guard("revMsg", fn, done);
  on("createT", guard("tMsg", () => api("/api/admin/tournament", "POST", { name: $("tName").value }), "Tournament created. Fill in Setup next."));
  on("createTest", guard("tMsg", () => api("/api/admin/tournament", "POST", { name: $("tName").value.trim() || "Test event", test: true }), "Test event created. Fill in Setup, then open signups."));
  const tp = (fn, done) => guard("tpMsg", fn, done);
  on("tpAdd", tp(async () => { $("tpAdd").disabled = true; await api("/api/admin/test/players", "POST", { count: Number($("tpCount").value), teams: !!$("tpTeams")?.checked }); }, "Test players added."));
  // Each call plays a few series (keeps every request small); repeat until the round or the bracket is done.
  const play = (all) => async () => {
    let total = 0;
    for (let i = 0; i < 300; i++) {
      for (const id of ["tpRound", "tpAll"]) if ($(id)) $(id).disabled = true;
      const r = await api("/api/admin/test/play", "POST", { all });
      total += r.played;
      banner($("tpMsg"), `Played ${total} series…`, "info");
      if (r.done || r.played === 0 || (!all && !r.more)) break;
    }
  };
  on("tpRound", tp(play(false), "Round played."));
  on("tpAll", tp(play(true), "Bracket played."));
  on("delT", guard("tMsg", async () => { if (!confirm("Delete this draft tournament?")) throw new Error("Cancelled."); await api("/api/admin/tournament", "DELETE"); }, "Draft deleted."));
  on("clearT", guard("tMsg", async () => {
    if (c.test) { if (!confirm("Clear this test event and all its made-up players?")) throw new Error("Cancelled."); await api("/api/admin/tournament", "DELETE"); return; }
    const typed = prompt(`This removes the live tournament (signups, teams, bracket). Its results stay in history.\n\nType the tournament name to confirm: ${t.name}`);
    if (typed === null) throw new Error("Cancelled.");
    if (typed.trim() !== t.name) throw new Error("The name didn't match. Nothing was cleared.");
    await api("/api/admin/tournament", "DELETE");
  }, "Tournament cleared. History kept."));

  // ---- History ----
  if (tab === "history" && hist) {
    on("addSeason", guard("seasonMsg", () => api("/api/admin/seasons", "POST", { number: Number($("sNum").value), name: $("sName").value, current: $("sCur").checked }), "Season added."));
    document.querySelectorAll("[data-scur]").forEach((b) => (b.onclick = guard("seasonMsg", () => api(`/api/admin/seasons/${b.dataset.scur}`, "PUT", { current: true }), "Current season changed.")));
    document.querySelectorAll("[data-sren]").forEach((b) => (b.onclick = guard("seasonMsg", async () => { const n = prompt("Season name", b.dataset.name); if (n === null) throw new Error("Cancelled."); await api(`/api/admin/seasons/${b.dataset.sren}`, "PUT", { name: n }); }, "Renamed.")));
    document.querySelectorAll("[data-sdel]").forEach((b) => (b.onclick = guard("seasonMsg", async () => { if (!confirm("Delete this season?")) throw new Error("Cancelled."); await api(`/api/admin/seasons/${b.dataset.sdel}`, "DELETE"); }, "Season deleted.")));
    on("savePoints", guard("pointsMsg", () => api("/api/admin/points", "PUT", Object.fromEntries(["first", "second", "top4", "top8", "played", "series_win"].map((k) => [k, Number($(`p_${k}`).value)]))), "Points saved. Leaderboards updated."));
    document.querySelectorAll("[data-eoff]").forEach((b) => (b.onclick = guard("eventsMsg", async () => {
      const on = b.dataset.to === "1";
      if (!confirm(on ? "Make this event official? It joins the leaderboards and gets the next event number in its season." : "Make this event unofficial? It leaves every leaderboard and the public Events list, and frees its event number.")) throw new Error("Cancelled.");
      await api(`/api/admin/events/${b.dataset.eoff}`, "PUT", { official: on });
    }, "Event updated.")));
    document.querySelectorAll("[data-eedit]").forEach((b) => (b.onclick = () => { const row = $(`eform${b.dataset.eedit}`); row.classList.toggle("hidden"); }));
    document.querySelectorAll("[data-esave]").forEach((b) => (b.onclick = guard("eventsMsg", () => {
      const id = b.dataset.esave, v = (k) => $(`e${k}${id}`).value;
      const weights = Object.fromEntries([...document.querySelectorAll(`[data-w="${id}"]`)].map((x) => [x.dataset.bid, Number(x.value)]));
      return api(`/api/admin/events/${id}`, "PUT", { name: v("name"), season: Number(v("season")), number: v("num") ? Number(v("num")) : null, weights });
    }, "Event saved.")));
    document.querySelectorAll("[data-edel]").forEach((b) => (b.onclick = guard("eventsMsg", async () => {
      if (!confirm(`Delete "${b.dataset.name}" from history? Its results leave every leaderboard. This can't be undone.`)) throw new Error("Cancelled.");
      await api(`/api/admin/events/${b.dataset.edel}`, "DELETE");
    }, "Event deleted from history.")));
  }
  on("approveT", guard("tMsg", async () => {
    if (!confirm(`Approve "${t.name}"? Committee members can then start its bracket.`)) throw new Error("Cancelled.");
    await api("/api/admin/tournament/approve", "POST", { rev: t.approval.rev });
  }, "Event approved."));
  document.querySelectorAll("[data-status]").forEach((b) => (b.onclick = guard("tMsg", async () => {
    const s = b.dataset.status;
    if (s === "team_review" && !confirm(`Start team review?${t.status === "signups_open" ? " Signups close now." : ""}${c.signupType === "team" ? "" : " Solo players are auto-balanced into teams."} Players can still withdraw until the bracket starts.`)) throw new Error("Cancelled.");
    if (s === "signups_closed" && t.status === "signups_open" && !confirm("Close signups now? Players can no longer sign up themselves, but staff can still add them.")) throw new Error("Cancelled.");
    const formats = Object.fromEntries([...document.querySelectorAll("[data-fmt]")].map((x) => [x.dataset.fmt, x.value]));
    if (s === "live" && !confirm(`Start ${(t.brackets ?? []).map((b) => `${t.brackets.length > 1 ? b.name + ": " : ""}${FORMAT_LABEL[formats[b.id]]} (${b.teamCount} teams)`).join("; ")}? ${c.teamSize === 1 ? "Seeded by tier." : "Seeded randomly."}${Object.values(formats).includes("groups") ? ` Groups: groups of 4 balanced by average MMR, ${c.groupSeries === "bo5" ? "Bo5" : c.groupSeries === "bo3" ? "Bo3" : "3-game"} series round robin, top 2 to the playoff.` : ""} Settings are locked.`)) throw new Error("Cancelled.");
    let confirmName;
    if (t.status === "complete") {
      confirmName = prompt(`Reopen a FINISHED tournament? This deletes the bracket, ALL results and its saved history (leaderboard and stats).\n\nType the tournament name to confirm:\n${t.name}`);
      if (confirmName === null) throw new Error("Cancelled.");
    } else if (t.status === "live" && !confirm("Go back to team review? The bracket and ALL results will be deleted.")) throw new Error("Cancelled.");
    if (t.status === "team_review" && s === "signups_closed" && !confirm("Go back to signups closed?" + (c.signupType !== "team" ? " Auto-balanced teams will be deleted." : ""))) throw new Error("Cancelled.");
    await api("/api/admin/tournament/status", "POST", { status: s, ...(s === "live" ? { formats } : {}), ...(confirmName !== undefined ? { confirmName } : {}) });
  }, `Status: ${STATUS_LABEL[b.dataset.status]}`)));
  document.querySelectorAll("[data-rmteam]").forEach((b) => (b.onclick = guard("tMsg", async () => { if (!confirm(`Remove ${b.dataset.name} and all its players from this event?`)) throw new Error("Cancelled."); await api(`/api/admin/tournament/teams/${b.dataset.rmteam}`, "DELETE"); }, "Team removed.")));
  document.querySelectorAll("[data-outteam]").forEach((b) => (b.onclick = guard("tMsg", async () => {
    if (!confirm(`Remove ${b.dataset.name} from the bracket?\n\nIts results so far stay. Every series it has left counts as a forfeit, so its opponents go through. Use this for a team that didn't show or isn't responding.\n\nThis can only be undone by going back to team review, which deletes all results.`)) throw new Error("Cancelled.");
    await api(`/api/admin/teams/${b.dataset.outteam}/remove`, "POST");
  }, "Team removed. Its series are forfeits.")));
  const addGuard = (fn, done) => guard("addMsg", fn, done);
  on("addPlayer", addGuard(async () => { const r = await api("/api/admin/tournament/signups", "POST", { rscId: $("addRsc").value }); if (r.review) toast(`${r.name} added. Click Rebalance affected teams only to place them.`); }, "Player added."));
  on("addTeam", addGuard(() => api("/api/admin/tournament/teams", "POST", { name: $("addTeamName").value, members: $("addTeamIds").value.split(/[\s,]+/).filter(Boolean) }), "Team added."));
  document.querySelectorAll("[data-fix]").forEach((b) => (b.onclick = rv(async () => {
    const r = await api("/api/admin/review/fix", "POST", b.dataset.bracket ? { bracketId: Number(b.dataset.bracket) } : {});
    const bits = [r.filled && `${r.filled} spot${r.filled === 1 ? "" : "s"} filled`, r.merged && `${r.merged} short team${r.merged === 1 ? "" : "s"} broken up to fill others`, r.newTeams && `${r.newTeams} new team${r.newTeams === 1 ? "" : "s"}`, r.waitlisted && `${r.waitlisted} on the waitlist`].filter(Boolean);
    toast(bits.length ? bits.join(" · ") : "Nothing to fix.");
  })));
  document.querySelectorAll("[data-rm]").forEach((b) => (b.onclick = guard("tMsg", async () => { if (!confirm("Remove this player's signup?")) throw new Error("Cancelled."); await api(`/api/admin/tournament/signups/${b.dataset.rm}`, "DELETE"); }, "Removed.")));
  document.querySelectorAll("[data-bench]").forEach((b) => (b.onclick = rv(() => api("/api/admin/review/bench", "POST", { rscId: b.dataset.bench }), "Benched to waitlist.")));
  document.querySelectorAll("[data-sub]").forEach((b) => (b.onclick = async () => {
    const inRsc = prompt(`Substitute for ${b.dataset.who} on ${b.dataset.team}.\nThe team keeps its results; ${b.dataset.who} leaves the team.\n\nSub's RSC ID:`);
    if (inRsc === null || !inRsc.trim()) return;
    const body = { outRsc: b.dataset.out, inRsc: inRsc.trim() };
    try {
      let r;
      try { r = await api(`/api/admin/teams/${b.dataset.sub}/sub`, "POST", body); }
      catch (e) {
        if (!e.needsConfirm) throw e;
        if (!confirm(`${e.message}\n\nSub them in anyway?`)) return;
        r = await api(`/api/admin/teams/${b.dataset.sub}/sub`, "POST", { ...body, confirm: true });
      }
      toast(`${r.in} subbed in for ${r.out}.`); load();
    } catch (e) { alert(e.message); }
  }));
  document.querySelectorAll("[data-rename]").forEach((b) => (b.onclick = async () => {
    const name = prompt("New team name (up to 16 characters, blank = random):", b.dataset.name);
    if (name === null) return;
    try { const r = await api(`/api/admin/teams/${b.dataset.rename}/name`, "POST", { name }); toast(`Renamed to ${r.name}.`); load(); } catch (e) { alert(e.message); }
  }));
  document.querySelectorAll("[data-drop]").forEach((b) => (b.onclick = rv(async () => { if (!confirm("Drop this team? Its players are marked dropped.")) throw new Error("Cancelled."); await api(`/api/admin/review/teams/${b.dataset.drop}`, "DELETE"); }, "Team dropped.")));
  on("doSwap", rv(() => api("/api/admin/review/swap", "POST", { a: $("swapA").value, b: $("swapB").value }), "Swapped."));
  on("doPlace", rv(() => api("/api/admin/review/place", "POST", { rscId: $("placeWho").value || $("placeRsc").value.trim(), teamId: Number($("placeTeam").value) }), "Placed."));
  on("rebalance", rv(async () => { if (!confirm("Re-run balancing? Manual swaps will be lost.")) throw new Error("Cancelled."); await api("/api/admin/review/rebalance", "POST", $("rebalance").dataset.bracket ? { bracketId: Number($("rebalance").dataset.bracket) } : {}); }, "Rebalanced."));
  document.querySelectorAll("[data-btab]").forEach((b) => (b.onclick = () => { setBracketTab(BTAB_KEY, b.dataset.btab); load({ tabSwitch: true }); }));
  document.querySelectorAll("[data-jump]").forEach((b) => (b.onclick = () => {
    JUMP_SERIES = Number(b.dataset.jump);
    if (document.querySelector(`[data-series="${JUMP_SERIES}"]`)) return openJump(); // already on that bracket
    setBracketTab(BTAB_KEY, b.dataset.jb); load(); // the series lives in another bracket: switch, then open it once drawn
  }));
  const bg = (fn, done) => guard("bMsg", fn, done);
  document.querySelectorAll("[data-merge]").forEach((b) => (b.onclick = bg(() => api(`/api/admin/review/brackets/${b.dataset.merge}/merge`, "POST", { dir: b.dataset.dir }), "Brackets merged.")));
  document.querySelectorAll("[data-split]").forEach((b) => (b.onclick = bg(() => api(`/api/admin/review/brackets/${b.dataset.split}/split`, "POST"), "Bracket split.")));
  on("autoGroup", bg(async () => { if (!confirm("Redo the automatic grouping? Brackets and auto-balanced teams are rebuilt.")) throw new Error("Cancelled."); await api("/api/admin/review/brackets/auto", "POST"); }, "Brackets regrouped."));
  document.querySelectorAll("[data-series]").forEach((el) => {
    const open = () => {
      const sr = (t.brackets ?? []).flatMap((b) => b.bracket?.series ?? []).find((x) => x.id === Number(el.dataset.series));
      document.querySelectorAll(".bs.sel").forEach((x) => x.classList.remove("sel"));
      el.classList.add("sel");
      const dis = sr.report?.status === "disputed";
      const disBy = dis ? (sr.report.reporterTeam === sr.teamA?.id ? sr.teamB : sr.teamA) : null; // the team that did not report is the one that disputed
      const rep = sr.report ? `<div class="banner ${dis ? "bad" : "info"}">${dis ? "⚠ Disputed" : "Pending"} report: ${esc(sr.teamA.name)} ${sr.report.scoreA} – ${sr.report.scoreB} ${esc(sr.teamB.name)}${dis ? `<div class="dnote">${disBy ? `${esc(disBy.name)} disputed` : "Disputed"}${sr.report.note ? `: “${esc(sr.report.note)}”` : ", with no note."}</div>` : ""}</div>` : "";
      $("seriesEdit").innerHTML = `<div class="series-card" style="margin-top:12px"><h3>${esc(sr.roundName)}${(t.brackets ?? []).length > 1 ? ` · ${esc((t.brackets ?? []).find((b) => (b.bracket?.series ?? []).some((z) => z.id === sr.id))?.name ?? "")}` : ""} · ${seriesLen(sr)}</h3>${sr.lobby ? `<div class="lobby"><span>Lobby <code>${esc(sr.lobby.room)}</code></span><span>Password <code>${esc(sr.lobby.pass)}</code></span></div>` : ""}${rep}
        <div class="scorebox"><span class="nm">${esc(sr.teamA.name)}</span><input id="eA" type="number" min="${sr.adv ? 1 : 0}" value="${sr.scoreA ?? (sr.adv ? 1 : "")}" aria-label="${esc(sr.teamA.name)} wins"><span class="vs">–</span><input id="eB" type="number" min="0" value="${sr.scoreB ?? ""}" aria-label="${esc(sr.teamB.name)} wins"><span class="nm">${esc(sr.teamB.name)}</span></div>
        <div class="row" style="margin-top:8px"><button class="primary" id="eSave">Set result</button><button id="eFfA">${esc(sr.teamA.name)} forfeits</button><button id="eFfB">${esc(sr.teamB.name)} forfeits</button><button class="danger" id="eClear">Clear result</button></div>
        ${sr.adv ? `<p class="note">${esc(sr.teamA.name)} (upper bracket) starts 1-0: include that free game, so their score is at least 1.</p>` : ""}
        <p class="note">Changing a winner resets later series on that path${sr.bracket === "W" && t.brackets?.some((b) => b.bracket?.double) ? " (and where the loser dropped to)" : ""}.</p><div class="banner" id="eMsg"></div></div>`;
      const post = async (body) => {
        try { return await api(`/api/admin/series/${sr.id}`, "POST", body); }
        catch (e) {
          // Swiss / groups: the server says what this edit will wipe; repeat it with confirm once the admin agrees.
          if (!e.needsConfirm) throw e;
          if (!confirm(`${e.message}\n\nContinue?`)) throw new Error("Cancelled.");
          return api(`/api/admin/series/${sr.id}`, "POST", { ...body, confirm: true });
        }
      };
      const go = (body, done) => guard("eMsg", () => post(typeof body === "function" ? body() : body), done);
      $("eSave").onclick = go(() => ({ scoreA: Number($("eA").value), scoreB: Number($("eB").value) }), "Result saved.");
      $("eFfA").onclick = go({ forfeit: "a" }, "Forfeit recorded.");
      $("eFfB").onclick = go({ forfeit: "b" }, "Forfeit recorded.");
      $("eClear").onclick = go({ clear: true }, "Result cleared.");
      $("seriesEdit").scrollIntoView({ block: "nearest" });
    };
    el.onclick = open;
    el.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); open(); } };
  });

  if (JUMP_SERIES !== null) openJump();
  document.querySelector("details.lobbies")?.addEventListener("toggle", (e) => { LOBBY_OPEN = e.target.open; });

  // ---- Setup ----
  // Event date & start time drive the signups close time (30 minutes before), unless it was edited by hand this session.
  if ($("tStartD")) {
    const CLOSE_BEFORE_MIN = 30;
    for (const s of ["D", "T"]) $("tSignupClose" + s).addEventListener("change", () => { $("tSignupCloseD").dataset.manual = "1"; });
    const autoFill = () => {
      if (!$("tStartD").value || !$("tStartT").value || $("tSignupCloseD").dataset.manual === "1") return;
      const p = etParts(etToMs($("tStartD").value, $("tStartT").value) - CLOSE_BEFORE_MIN * 60000);
      $("tSignupCloseD").value = `${p.year}-${p.month}-${p.day}`;
      $("tSignupCloseT").value = `${p.hour}:${p.minute}`;
    };
    for (const s of ["D", "T"]) $("tStart" + s).addEventListener("change", autoFill);
  }
  on("saveT", guard("setupMsg", () => api("/api/admin/tournament", "PUT", { name: $("tName").value, config: {
    description: $("tDesc").value, signupType: $("tType").value, teamJoin: $("tJoin").value,
    mmrCap: $("tCap").value ? Number($("tCap").value) : null, tier: $("tTier").value || null,
    startTime: iso("tStart"), signupClose: iso("tSignupClose"),
    bestOf: { default: Number($("tBoDef").value), semis: Number($("tBoSemi").value), final: Number($("tBoFinal").value), swiss: Number($("tBoSwiss").value) },
    groupSeries: $("tGroupSeries").value,
    official: $("tOfficial").checked,
    season: $("tSeason").value ? Number($("tSeason").value) : null, eventNumber: $("tEventNo").value ? Number($("tEventNo").value) : null,
    gameMode: $("tMode").value, teamSize: Number($("tSize").value), split: $("tSplit").value,
    offered: (() => { const all = [...document.querySelectorAll("[data-offer]")]; const on = all.filter((x) => x.checked).map((x) => x.dataset.offer); return on.length === all.length ? null : on; })(),
  } }), "Settings saved."));
  if ($("tMode")) {
    // Only offer valid combinations: mode → sizes → signup types; 1v1 swaps restrictions for division.
    const sync = (size, type) => {
      const sizes = MODE_SIZES[$("tMode").value];
      size = sizes.includes(Number(size)) ? Number(size) : sizes[sizes.length - 1];
      $("tSize").innerHTML = sizes.map((n) => `<option value="${n}" ${n === size ? "selected" : ""}>${n}v${n}</option>`).join("");
      const types = SIZE_SIGNUPS[size];
      type = types.includes(type) ? type : types[0];
      const short = { solo: size === 1 ? "Individual" : "Solo (auto-balanced)", team: "Full teams only", mixed: "Mixed (teams + solos)" };
      $("tType").innerHTML = types.map((x) => `<option value="${x}" ${x === type ? "selected" : ""}>${short[x]}</option>`).join("");
      const teams = type !== "solo";
      $("joinWrap").classList.toggle("hidden", !teams);
      $("joinNote").textContent = !teams ? "" : $("tJoin").value === "direct"
        ? "Captains pick teammates from Contracts and they're on the team straight away, even if they've never signed in. Added players can leave the team until the bracket starts."
        : "Captains invite teammates, who must sign in and accept before signups close. Invites nobody accepted by then are dropped, and the team shows as short in team review.";
      $("seedNote").textContent = size === 1 ? "1v1 is seeded by tier, then MMR." : "Seeding is random.";
      $("capWrap").classList.toggle("hidden", size === 1);
      $("capLabel").textContent = `MMR cap (total of ${size} players, blank = none)`;
    };
    // Split → which levels can get a bracket. Unchecked levels play up into the next offered one.
    let offered = c.offered;
    const syncSplit = () => {
      const split = $("tSplit").value;
      const keys = splitKeys(split, settings.tierOrder);
      $("offerWrap").classList.toggle("hidden", split === "none");
      $("restrBox").classList.toggle("hidden", split !== "none");
      $("offerBoxes").innerHTML = split === "none" ? "" : keys.map((k) => `<label><input type="checkbox" data-offer="${esc(k)}" ${!offered || offered.includes(k) ? "checked" : ""}>${esc(keyLabel(split, k))}</label>`).join("") || `<span class="muted">Set the tier order on the Season tab first.</span>`;
      document.querySelectorAll("[data-offer]").forEach((x) => (x.onchange = () => { const on = [...document.querySelectorAll("[data-offer]")].filter((y) => y.checked).map((y) => y.dataset.offer); offered = on; }));
      $("splitNote").textContent = split === "none"
        ? "Everyone plays in one bracket. Use the limits below to restrict who can enter."
        : `Each player (or full team, by its highest player) plays in the bracket for their ${split === "division" ? "division" : "tier"}. Unticked levels play up into the next ticked one; nobody plays down. At team review, brackets with fewer than ${MIN_BRACKET_TEAMS} teams merge with a neighbour, and you can merge or split by hand.`;
    };
    sync(c.teamSize, c.signupType);
    syncSplit();
    $("tMode").onchange = () => sync($("tSize").value, $("tType").value);
    $("tSize").onchange = () => sync($("tSize").value, $("tType").value);
    $("tType").onchange = () => sync($("tSize").value, $("tType").value);
    $("tJoin").onchange = () => sync($("tSize").value, $("tType").value);
    $("tSplit").onchange = () => { offered = null; syncSplit(); };
  }

  // ---- Events ----
  if (tab === "events" && up && !up.loadError) {
    const cur = UP_EDIT ? up.events.find((e) => e.id === UP_EDIT) : null;
    const round15 = (x) => new Date(Math.round(Date.parse(x) / 900000) * 900000).toISOString();
    const keep = (id, saved) => { const v = iso(id); return v && saved && v === round15(saved) ? saved : v; };
    const body = () => {
      const start = keep("upStart", cur?.startsAt);
      if (!start) throw new Error("Pick the event's start date and time.");
      return { title: $("upTitle").value, summary: $("upSummary").value, details: $("upDetails").value, startsAt: start, signupsOpenAt: keep("upOpen", cur?.signupsOpenAt), signupCloseAt: keep("upClose", cur?.signupCloseAt), announcementUrl: $("upLink").value };
    };
    const note = (r, ok) => (r.discord ? (r.discord.ok ? `${ok} Discord post updated.` : `${ok} Discord post NOT updated: ${r.discord.error}`) : ok);
    on("upSave", guard("upMsg", async () => {
      const r = UP_EDIT ? await api(`/api/admin/upcoming/${UP_EDIT}`, "PUT", body()) : await api("/api/admin/upcoming", "POST", body());
      toast(note(r, UP_EDIT ? "Event saved." : "Event added."));
      UP_EDIT = null;
    }));
    on("upCancel", () => { UP_EDIT = null; load(); });
    const keepDraft = () => { UP_ROLE_DRAFT = { roles: [...document.querySelectorAll(".upRoleRow")].map((r) => ({ label: r.querySelector(".upRL").value, id: r.querySelector(".upRI").value })), everyoneOk: !!$("upEveryoneOk")?.checked }; };
    const wireRoleRows = () => document.querySelectorAll(".upRX").forEach((b) => (b.onclick = () => { b.closest(".upRoleRow").remove(); if ($("upRoleAdd")) $("upRoleAdd").disabled = false; keepDraft(); }));
    wireRoleRows();
    $("upRoles")?.addEventListener("input", keepDraft);
    $("upEveryoneOk")?.addEventListener("change", keepDraft);
    on("upRoleAdd", () => {
      const max = up.connection.maxRoles ?? 5;
      if (document.querySelectorAll(".upRoleRow").length >= max) return;
      $("upRoles").insertAdjacentHTML("beforeend", roleRow());
      wireRoleRows(); keepDraft();
      if (document.querySelectorAll(".upRoleRow").length >= max) $("upRoleAdd").disabled = true;
    });
    on("upRoleSave", guard("upConnMsg", () => {
      const rolesNow = [...document.querySelectorAll(".upRoleRow")].map((r) => ({ label: r.querySelector(".upRL").value, id: r.querySelector(".upRI").value })).filter((r) => r.label.trim() || r.id.trim());
      return api("/api/admin/upcoming/settings", "PUT", { roles: rolesNow, everyoneOk: $("upEveryoneOk").checked }).then(() => { UP_ROLE_DRAFT = null; });
    }, "Roles saved."));
    on("upTest", guard("upConnMsg", async () => { $("upTest").disabled = true; await api("/api/admin/upcoming/test", "POST"); }, "Test message sent. Check the announcements channel."));
    document.querySelectorAll("[data-upedit]").forEach((b) => (b.onclick = () => { UP_EDIT = Number(b.dataset.upedit); load().then(() => window.scrollTo({ top: 0, behavior: "smooth" })); }));
    document.querySelectorAll("[data-upann]").forEach((b) => (b.onclick = guard("upListMsg", async () => {
      const e = up.events.find((x) => x.id === Number(b.dataset.upann));
      const ticks = [...document.querySelectorAll(`[data-upping="${e.id}"]:checked`)].map((x) => x.value);
      const chosen = e.announced ? (e.repost ?? { roles: [], everyone: false }) : { roles: ticks.filter((v) => v !== "everyone"), everyone: ticks.includes("everyone") };
      const names = pingNames(chosen, up.connection.roles).join(", ") || "nobody";
      const pingNote = e.announced
        ? `\n\nThis edits the post and pings nobody. If the post was deleted in Discord, a new one goes up and pings: ${names}.`
        : `\n\nThis pings: ${names}.${chosen.everyone ? "\n\n@EVERYONE notifies the WHOLE server. Are you sure?" : ""}`;
      if (!confirm(`${e.announced ? "Update the Discord post for" : "Post to Discord:"} "${e.title}"?${pingNote}`)) throw new Error("Cancelled.");
      b.disabled = true;
      // Always send exactly what the confirm box named (for an existing post: what a replacement would ping if it was deleted).
      const send = { pings: [...chosen.roles, ...(chosen.everyone ? ["everyone"] : [])] };
      let r;
      try { r = await api(`/api/admin/upcoming/${e.id}/announce`, "POST", send); }
      catch (err) {
        if (!err.data?.stale) throw err;
        if (!confirm(`${err.message}\n\nThe post is NOT in the channel and you want to post it now?`)) throw new Error("Cancelled.");
        r = await api(`/api/admin/upcoming/${e.id}/announce?retry=1`, "POST", send);
      }
      toast(r.warning ?? (r.updated ? "Discord post updated." : "Sent to Discord."));
    })));
    document.querySelectorAll("[data-upcopy]").forEach((b) => (b.onclick = async () => {
      const e = up.events.find((x) => x.id === Number(b.dataset.upcopy));
      // Pings the roles ticked on the card (or, once announced, the ones the post pinged). Never @everyone.
      const ids = e.announced ? (e.pinged?.roles ?? []) : [...document.querySelectorAll(`[data-upping="${e.id}"]:checked`)].map((x) => x.value).filter((v) => v !== "everyone");
      const text = (ids.length ? ids.map((id) => `<@&${id}>`).join(" ") + "\n" : "") + e.discordBody;
      const who = pingNames({ roles: ids, everyone: false }, up.connection.roles).join(", ");
      try { await navigator.clipboard.writeText(text); toast(`Copied. Pasting it in Discord pings ${who || "nobody"}.`); }
      catch { prompt(`Copy this text (Ctrl/Cmd+C), then paste it into Discord. It pings ${who || "nobody"}.`, text); }
    }));
    document.querySelectorAll("[data-upstart]").forEach((b) => (b.onclick = guard("upListMsg", async () => {
      const e = up.events.find((x) => x.id === Number(b.dataset.upstart));
      if (!confirm(`Start "${e.title}"? This creates the tournament draft from it. It leaves the upcoming list, and you finish setup on the Setup tab.`)) throw new Error("Cancelled.");
      b.disabled = true;
      const r = await api(`/api/admin/upcoming/${e.id}/start`, "POST");
      tab = "setup"; try { localStorage.setItem(TAB_KEY, tab); } catch { /* */ }
      toast(r.note ?? "Draft created. Finish setting it up here, then open signups.");
    })));
    document.querySelectorAll("[data-upreopen]").forEach((b) => (b.onclick = guard("upListMsg", async () => {
      const e = up.events.find((x) => x.id === Number(b.dataset.upreopen));
      if (!confirm(`Return "${e.title}" to the upcoming list? Players see it again on the home page (if its start time hasn't passed), and you can edit or start it again.`)) throw new Error("Cancelled.");
      await api(`/api/admin/upcoming/${e.id}/reopen`, "POST");
    }, "Back on the upcoming list.")));
    document.querySelectorAll("[data-updel]").forEach((b) => (b.onclick = guard("upListMsg", async () => {
      const e = up.events.find((x) => x.id === Number(b.dataset.updel));
      if (!confirm(`Delete "${e.title}"?${e.status === "started" ? " It leaves this list. Its Discord post (if any) and the tournament are not touched." : ""}${e.announced && e.status === "scheduled" ? (up.connection.webhook === "ok" ? " Its Discord post is deleted too." : " Discord isn't connected, so its Discord post stays up and you'll need to remove it by hand.") : ""}`)) throw new Error("Cancelled.");
      let r;
      try { r = await api(`/api/admin/upcoming/${e.id}`, "DELETE"); }
      catch (err) {
        if (!err.data?.discordFailed) throw err;
        if (!confirm(`${err.message}\n\nDelete the event anyway? The Discord post stays up and you'll need to remove it by hand.`)) throw new Error("Cancelled.");
        r = await api(`/api/admin/upcoming/${e.id}?force=1`, "DELETE");
      }
      toast(r.discord && !r.discord.ok ? `Deleted, but the Discord post wasn't removed: ${r.discord.error}` : "Event deleted.");
    })));
  }

  // ---- Season ----
  on("saveSheet", guard("sheetMsg", () => api("/api/admin/settings", "PUT", { sheetId: $("sheetId").value }), "Sheet saved."));
  on("maintToggle", guard("maintStatus", async () => {
    const turningOn = $("maintToggle").dataset.on !== "1";
    if (turningOn) {
      const live = lastStatus && ["signups_open", "signups_closed", "team_review", "live"].includes(lastStatus);
      if (!confirm(`Turn on maintenance mode? Everyone except staff will be locked out until you turn it off.${live ? "\n\nAn event is in progress. Players won't be able to sign up, report scores or see brackets." : ""}`)) throw new Error("Cancelled.");
    }
    await api("/api/admin/settings", "PUT", { maintenance: { on: turningOn, message: $("maintMsg").value } });
  }, "Maintenance mode updated."));
  on("maintSave", guard("maintStatus", () => api("/api/admin/settings", "PUT", { maintenance: { on: true, message: $("maintMsg").value } }), "Message updated."));
  on("refresh", async () => { const r = await api("/api/admin/refresh", "POST"); $("status").innerHTML = sheetStatus(r.status); r.refreshError ? banner($("sheetMsg"), r.refreshError) : toast("Sheet re-read."); });
  on("saveTiers", guard("tierMsg", () => api("/api/admin/settings", "PUT", { tierOrder: $("tiers").value.split("\n") }), "Tier order saved."));
  on("fillTiers", () => {
    const found = settings.status?.tiersFound ?? [];
    if (found.length) $("tiers").value = found.join("\n");
    banner($("tierMsg"), "Filled in sheet order. Reorder highest → lowest, then Save.", "info");
  });

  // ---- Players ----
  on("saveOv", guard("ovMsg", () => api("/api/admin/overrides", "PUT", { rscId: $("ovRsc").value, mmr: Number($("ovMmr").value), tier: $("ovTier").value || null }), "Override saved."));
  const wirePlayerRows = () => {
    document.querySelectorAll("[data-delov]").forEach((b) => (b.onclick = guard("ovMsg", () => api(`/api/admin/overrides/${b.dataset.delov}`, "DELETE"), "Override removed.")));
    document.querySelectorAll("[data-dellink]").forEach((b) => (b.onclick = guard("linkMsg", async () => { if (!confirm("Unlink this account?")) throw new Error("Cancelled."); await api(`/api/admin/links/${b.dataset.dellink}`, "DELETE"); }, "Unlinked.")));
  };
  wirePlayerRows();
  let plTimer = null;
  if ($("plSearch")) $("plSearch").oninput = () => {
    clearTimeout(plTimer);
    plTimer = setTimeout(async () => {
      const q = $("plSearch").value.trim().toLowerCase().slice(0, 64);
      PL_Q = q;
      const shown = overrides.filter((o) => plHit(q, o.name, o.rscId));
      $("ovBody").innerHTML = overrideRows(shown, q); $("ovCount").textContent = overrideCount(shown.length, overrides.length, q);
      try {
        const r = await api(`/api/admin/links${q ? `?q=${encodeURIComponent(q)}` : ""}`);
        if (PL_Q !== q) return; // a newer search is already running
        $("lkBody").innerHTML = linkRows(r.links, q); $("lkCount").textContent = linkCount(r.links.length, q);
      } catch (e) { banner($("linkMsg"), e.message); }
      wirePlayerRows();
    }, 250);
  };
  on("addLink", guard("linkMsg", () => api("/api/admin/links", "POST", { discordId: $("lkDiscord").value, rscId: $("lkRsc").value }), "Linked."));

  // ---- Admins ----
  on("addAdmin", guard("adminMsg", () => api("/api/admin/admins", "POST", { discordId: $("newId").value, label: $("newLabel").value, role: $("newRole").value }), "Added."));
  document.querySelectorAll("[data-role]").forEach((s) => (s.onchange = guard("adminMsg", async () => {
    const a = admins.find((x) => x.discordId === s.dataset.role);
    try { await api("/api/admin/admins", "POST", { discordId: a.discordId, label: a.label, role: s.value }); } catch (e) { s.value = a.role; throw e; }
  }, "Role changed.")));
  on("clearAudit", guard("auditMsg", async () => {
    if (!confirm("Clear the whole audit log? Every entry is deleted and can't be brought back. A new entry will record that you cleared it.")) throw new Error("Cancelled.");
    await api("/api/admin/audit", "DELETE");
  }, "Audit log cleared."));
  on("moreAudit", async (ev) => {
    const b = ev.currentTarget, r = await api(`/api/admin/audit?before=${b.dataset.before}`);
    $("auditBody").insertAdjacentHTML("beforeend", auditRows(r.entries));
    if (r.entries.length < 100) b.remove(); else b.dataset.before = r.entries[r.entries.length - 1].id;
  });
  document.querySelectorAll("[data-restore]").forEach((b) => (b.onclick = guard("adminMsg", async () => { if (!confirm("Restore this person's staff access?")) throw new Error("Cancelled."); await api(`/api/admin/admins/${b.dataset.restore}/restore`, "POST"); }, "Staff access restored.")));
  document.querySelectorAll("[data-del]").forEach((b) => (b.onclick = guard("adminMsg", async () => { if (!confirm("Remove this person from staff?")) throw new Error("Cancelled."); await api(`/api/admin/admins/${b.dataset.del}`, "DELETE"); }, "Removed from staff.")));
}

load();
refreshBar(() => load());
autoRefresh(load, () => !LIVE_STATUSES.includes(lastStatus) || !["run", "team"].includes(tab) || !!$("seriesEdit")?.innerHTML, () => 60000);
