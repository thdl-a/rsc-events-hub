// Player / public page.
const ERRORS = {
  auth_state: "Sign-in expired or was tampered with. Please try again.",
  auth_failed: "Discord sign-in failed. Please try again.",
  auth_denied: "Sign-in was cancelled.",
  discord_check: "Couldn't check your RSC Discord membership (Discord didn't answer). Please try again in a moment.",
};
const NOTICES = {
};

/** Teammate picker: search linked players by name, pick up to `max`. */
/** Full teams: captain adds teammates directly (vs. invites). */
const DIRECT = (c) => c.teamJoin !== "invite";

function picker(container, max, onChange, direct = true) {
  const picked = [];
  container.innerHTML = `<div class="picked"></div><input placeholder="Search player name…" autocomplete="off" aria-label="Search player name"><div class="results"></div>`;
  const [pickedEl, input, results] = container.children;
  const draw = () => {
    pickedEl.innerHTML = picked.map((p, i) => `<span class="chip">${esc(p.name)}<button data-i="${i}" aria-label="Remove ${esc(p.name)}">×</button></span>`).join("");
    pickedEl.querySelectorAll("[data-i]").forEach((b) => (b.onclick = () => { picked.splice(+b.dataset.i, 1); draw(); }));
    input.classList.toggle("hidden", picked.length >= max);
    onChange(picked);
  };
  let timer;
  input.oninput = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      const q = input.value.trim();
      if (q.length < 2) return (results.innerHTML = "");
      let players = [];
      try { players = (await api(`/api/players/search?q=${encodeURIComponent(q)}`)).players; } catch { /* show none */ }
      players = players.filter((p) => !picked.some((x) => x.rscId === p.rscId));
      // Tier tells same-name players apart. Players already signed up (solo or on a team) can't be picked.
      results.innerHTML = players.map((p) => `<button data-r="${esc(p.rscId)}" data-n="${esc(p.name)}" ${p.signedUp ? "disabled" : ""}>${esc(p.name)}${p.tier ? ` <span class="muted">· ${esc(p.tier)}</span>` : ""}${p.signedUp ? ` <span class="muted">· already signed up</span>` : ""}</button>`).join("")
        || `<div class="none">${direct ? "No players found on Contracts." : "No linked players found. Teammates must sign in here once first."}</div>`;
      results.querySelectorAll("[data-r]").forEach((b) => (b.onclick = () => { picked.push({ rscId: b.dataset.r, name: b.dataset.n }); input.value = ""; results.innerHTML = ""; draw(); }));
    }, 250);
  };
  draw();
}

// ---------- score entry (mirrors validScore / validFixedScore / validGrandFinal in src/bracket.ts) ----------

const scoreHint = (fixed, need) => (fixed ? `Games won by each team. All ${fixed} games are played, so the two add up to ${fixed}.` : `Games won by each team. The winner has ${need}.`);
/** "" when us–them is a finished series, else what's wrong with it. */
function scoreProblem(box, us, them) {
  const fixed = +box.dataset.fixed, need = +box.dataset.need, minUs = +box.dataset.minUs, minThem = +box.dataset.minThem;
  if (us === "" || them === "") return scoreHint(fixed, need);
  const a = Number(us), b = Number(them);
  if (!Number.isInteger(a) || !Number.isInteger(b) || a < 0 || b < 0) return "Whole numbers only.";
  if (a < minUs || b < minThem) return "Count the 1-0 upper bracket advantage in the score.";
  if (fixed) return a + b !== fixed ? `All ${fixed} games are played: the two scores add up to ${fixed}.` : a === b ? "One team has to win more games." : "";
  if (Math.max(a, b) !== need) return Math.max(a, b) > need ? `The series ends when a team reaches ${need}.` : `One team needs ${need} wins to finish the series.`;
  if (a === b) return "One team has to win more games.";
  return "";
}

// ---------- left column: you ----------

function identityBox(me) {
  const err = ERRORS[new URLSearchParams(location.search).get("error")];
  const nt = NOTICES[new URLSearchParams(location.search).get("notice")];
  const e = (err ? `<div class="banner bad">${esc(err)}</div>` : "") + (nt ? `<div class="banner ${nt[0]}">${esc(nt[1])}</div>` : "")
    + (me.staffPaused ? `<div class="banner warn">Your staff access was paused because you weren't in the RSC Discord when you signed in. Ask an RSC Admin to restore it (an Events Committee Head can restore committee members).</div>` : "");
  if (!me.loggedIn) return e + gatePage({ gate: "signin" }, true);
  switch (me.state) {
    case "linked":
      return `<div class="box"><div class="row"><h2 style="margin:0">${esc(me.playerName ?? "(name unavailable)")}</h2><span class="pill ok">Linked</span></div>${e}</div>`;
    case "needs_confirm":
      return `<div class="box"><h2>Is this you?</h2>
        <p class="big"><b>${esc(me.playerName)}</b></p>
        <div class="row"><button class="primary" id="confirmLink">Yes, that's me</button></div>
        <p class="note">Not you? Contact an admin.</p><div class="banner" id="linkMsg"></div></div>`;
    case "no_match": return `<div class="box">${e}<div class="banner warn">Your Discord account isn't in RSC records. Contact an admin.</div></div>`;
    case "conflict": return `<div class="box"><div class="banner bad">That RSC ID is already linked to another Discord account. Contact an admin.</div></div>`;
    case "unconfigured": return `<div class="box"><div class="banner warn">The site isn't set up yet (player records not configured). Contact an admin.</div></div>`;
    default: return `<div class="box"><div class="banner bad">Couldn't load player records. Try again shortly.</div></div>`;
  }
}

function actionBoxes(t) {
  const me = t.me, c = t.config;
  if (!me) return t.status === "signups_open" ? `<div class="box"><p class="muted" style="margin:0">Sign in to sign up.</p></div>` : "";
  let html = "";

  if (me.series) {
    const ms = me.series, r = ms.report, need = Math.floor(ms.bestOf / 2) + 1, max = ms.fixed ? ms.bestOf : need;
    // Grand final: the upper bracket team starts 1-0, and that free game counts in the score.
    const minUs = ms.adv === "us" ? 1 : 0, minThem = ms.adv === "them" ? 1 : 0;
    html += `<div class="series-card"><h3>Your series · ${esc(ms.roundName)}</h3><p style="margin:0 0 8px">vs <b>${esc(ms.opponent)}</b> <span class="muted">· ${ms.fixed ? (ms.bestOf === 1 ? "1 game" : `${ms.bestOf} games, play them all`) : `Bo${ms.bestOf}, first to ${need}`}</span></p>`;
    if (ms.lobby) html += lobbyLine(ms.lobby);
    if (ms.adv) html += `<p class="note" style="margin-top:0">${ms.adv === "us" ? "You start 1-0 (upper bracket advantage)." : `${esc(ms.opponent)} starts 1-0 (upper bracket advantage).`} Count that free game in the score you report.</p>`;
    // Each box is labelled with its team's name, so the order can't be mixed up; Report stays off until the score is a finished series.
    const ours = t.teams.find((x) => x.id === me.teamId)?.name ?? "Your team";
    if (!r) html += `<div class="scorebox" data-need="${need}" data-fixed="${ms.fixed ? ms.bestOf : 0}" data-min-us="${minUs}" data-min-them="${minThem}">
        <label class="sb"><span class="sbn">${esc(ours)} <span class="muted">(you)</span></span><input id="sUs" type="number" inputmode="numeric" min="${minUs}" max="${max}" ${minUs ? 'value="1"' : ""} placeholder="0" aria-describedby="sHint"></label>
        <label class="sb"><span class="sbn">${esc(ms.opponent)}</span><input id="sThem" type="number" inputmode="numeric" min="${minThem}" max="${max}" ${minThem ? 'value="1"' : ""} placeholder="0" aria-describedby="sHint"></label></div>
        <p class="note" id="sHint" aria-live="polite">${scoreHint(ms.fixed ? ms.bestOf : 0, need)}</p>
        <div class="row"><button class="primary" data-act="report" data-series="${ms.seriesId}" disabled>Report result</button></div><p class="note">The other team confirms it. You can retract it until they do.</p>`;
    else if (r.status === "disputed") html += `<div class="banner bad">Disputed (${r.us}-${r.them} for us). An admin will sort it out.${r.note ? `<div class="dnote">Your note: “${esc(r.note)}”</div>` : ""}</div>`;
    else if (r.byUs) html += `<div class="banner info">You reported <b>${r.us}-${r.them}</b>. Waiting for ${esc(ms.opponent)} to confirm.</div><button class="link" data-act="retract" data-series="${ms.seriesId}">Retract report</button>`;
    else html += `<div class="banner warn">${esc(ms.opponent)} reported <b>${r.us}-${r.them}</b> (us–them).</div>
        <div class="row"><button class="primary" data-act="confirm" data-series="${ms.seriesId}">Confirm</button><button class="danger" data-act="dispute" data-series="${ms.seriesId}">Dispute</button></div>
        ${DISPUTE.open === ms.seriesId ? `<div class="disputeBox box" style="margin-top:8px"><label for="dNote"><b>What is wrong?</b> <span class="muted">Optional. Tell staff if the score is wrong, or if something went wrong in the game.</span></label>
          <textarea id="dNote" maxlength="${NOTE_MAX}" placeholder="e.g. We won 3-1, not 1-3 / game 2 disconnected">${esc(DISPUTE.text)}</textarea>
          <div class="muted"><span id="dCount">${[...DISPUTE.text].length}</span>/${NOTE_MAX}</div>
          <div class="row" style="margin-top:8px"><button class="danger" data-act="disputeSend" data-series="${ms.seriesId}">Send dispute</button><button data-act="disputeCancel">Cancel</button></div></div>` : ""}`;
    html += `</div>`;
  }

  // Groups can have several open series at once: list the lobby of each one besides the series shown above.
  const more = (me.lobbies ?? []).filter((l) => l.seriesId !== me.series?.seriesId);
  if (more.length) html += `<div class="box"><h3>Your other open series</h3>${more.map((l) => `<p style="margin:0 0 4px"><b>${esc(l.roundName)}</b> vs ${esc(l.opponent)}</p>${lobbyLine(l)}`).join("")}</div>`;

  for (const inv of me.invites ?? [])
    html += `<div class="box"><h3>📨 Team invite</h3><p style="margin:0 0 8px"><b>${esc(inv.teamName)}</b> <span class="muted">· ${inv.members.map(esc).join(", ")}</span></p>
      <div class="row"><button class="primary" data-act="accept" data-team="${inv.teamId}">Accept</button><button data-act="decline" data-team="${inv.teamId}">Decline</button></div></div>`;

  let status = "";
  if (me.status === "waitlist") {
    status = `<div class="banner warn">You're on the waitlist. Staff may place you on a team.</div>`;
    if (me.canWithdraw) status += `<div class="row"><button data-act="withdraw">Withdraw</button></div>`;
  }
  else if (me.status === "dropped") status = `<div class="banner bad">Staff removed you from this event. Ask them if that's a mistake.</div>`;
  else if (me.signedUp) {
    const team = t.teams.find((x) => x.id === me.teamId);
    const myB = (t.brackets ?? []).find((b) => b.id === me.bracketId);
    status = `<div class="banner ok">${team && c.teamSize > 1 ? `You're on <b>${esc(team.name)}</b>` : "You're signed up"}. You're all set: there's no check-in.</div>`;
    if (myB && (t.brackets ?? []).length > 1) status += `<p class="note" style="margin-top:0">Your bracket: <b>${esc(myB.name)}</b></p>`;
    else if (!myB && me.level) status += `<p class="note" style="margin-top:0">You'll play in <b>${esc(me.level)}</b> (brackets are set at team review).</p>`;
    const btns = [];
    if (me.addedBy) status += `<p class="note" style="margin-top:0">${esc(me.addedBy)} added you to this team.${me.canLeave ? " Not your team? You can leave it." : ""}</p>`;
    if (me.canLeave) btns.push(`<button class="danger" data-act="leave">Leave team</button>`);
    if (me.canWithdraw) btns.push(`<button data-act="withdraw">${me.withdrawsTeam ? "Withdraw team" : "Withdraw"}</button>`);
    if (btns.length) status += `<div class="row">${btns.join("")}</div>`;
    if (me.canWithdraw || me.canLeave) status += `<p class="note">Can't make it? ${me.withdrawsTeam ? "Withdraw your team" : me.canLeave && !me.canWithdraw ? "Leave the team" : "Withdraw"} any time before the bracket starts, so another team can play.</p>`;
    if (me.canRename) status += `<div style="margin-top:10px"><div class="field"><span>Team name</span>
      <div class="row" style="flex-wrap:nowrap"><input id="renameTeam" maxlength="16" value="${esc(team?.name ?? "")}" placeholder="Blank = random name"><button id="saveName">Save</button></div></div>
      <p class="note">Up to 16 characters. Any teammate can change it until the bracket starts.</p></div>`;
    if (me.canInvite) status += `<div style="margin-top:10px"><div class="field"><span>${DIRECT(c) ? "Add a teammate" : "Invite a teammate"}</span><div id="invitePick"></div></div><div class="row" style="margin-top:6px"><button class="primary" id="sendInvite" disabled>${DIRECT(c) ? "Add to team" : "Send invite"}</button></div></div>`;
  } else if (me.canSignup || me.canCreateTeam) {
    const teamForm = `<div class="field"><span>Team name <span class="muted">(optional, up to 16 characters)</span></span><input id="teamName" maxlength="16" placeholder="Blank = random name"></div>
      <div class="field" style="margin-top:8px"><span>${c.teamSize === 2 ? "Teammate" : `Teammates (pick ${c.teamSize - 1})`} <span class="muted">${DIRECT(c) ? "· added straight away, no sign-in needed" : "· they must sign in and accept"}</span></span><div id="matePick"></div></div>
      ${DIRECT(c) ? `<p class="note">Teammates you add can leave the team if they didn't agree to it.</p>` : ""}
      <div class="row" style="margin-top:8px"><button class="primary" id="createTeam" disabled>Create team</button></div>`;
    status = `<p style="margin:0 0 8px">Signups close ${fmt(c.signupClose)}.</p>`;
    if (me.canSignup && me.canCreateTeam) status += `<button class="primary" data-act="signup">Sign up solo</button>
      <p class="note">Solo players are auto-balanced into teams of ${c.teamSize}.</p>
      <details style="margin-top:8px"><summary><b>Or enter a full team of ${c.teamSize}</b></summary><div style="margin-top:8px">${teamForm}</div></details>`;
    else if (me.canSignup) status += `<button class="primary" data-act="signup">Sign up</button>`;
    else status += teamForm;
  }
  else if (me.signupBlockedReason && !(me.invites ?? []).length && !me.series) {
    status = `<p class="muted" style="margin:0">${esc(me.signupBlockedReason)}</p>`;
    // Staff can still add a player by hand until the bracket starts (not in a draft, which has no signups yet).
    if (["signups_open", "signups_closed", "team_review"].includes(t.status))
      status += `<p class="note" style="margin:8px 0 0">Not signed up for this season, or think this is a mistake? Contact an Events Committee member or an Admin in the RSC Discord to be added manually.</p>`;
  }
  if (status) html += `<div class="box"><h3>Your status</h3>${status}</div>`;
  return html + `<div class="banner" id="tMsg"></div>`;
}

// ---------- right column: tournament ----------

const PTAB_KEY = "rscev_bracket";

// ---------- upcoming events (countdown cards) ----------

/** The in-game lobby for a series: only ever sent to staff and the two teams playing it. */
const lobbyLine = (l) => `<div class="lobby"><span>Lobby <code>${esc(l.room)}</code></span><span>Password <code>${esc(l.pass)}</code></span></div>`;
const NOTE_MAX = 140; // keep in step with NOTE_MAX in src/series.ts
const DISPUTE = { open: null, text: "", focus: false }; // the open dispute note box (series id) and its draft, kept across the periodic refresh
const UP_OPEN = new Set(); // which cards the player has expanded; kept across the periodic refresh

/** "2d 4h", "5h 12m", "12m 30s": time left until an event starts. */
function countdown(iso) {
  const ms = Date.parse(iso) - Date.now();
  if (!(ms > 0)) return "Starting now";
  const s = Math.floor(ms / 1000), d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
  return "in " + (d > 0 ? `${d}d ${h}h` : h > 0 ? `${h}h ${m}m` : `${m}m ${String(s % 60).padStart(2, "0")}s`);
}
setInterval(() => document.querySelectorAll("[data-cd]").forEach((el) => (el.textContent = countdown(el.dataset.cd))), 1000);

function upcomingBlock(events) {
  if (!events?.length) return "";
  const card = (e) => {
    const rows = [["Starts", fmt(e.startsAt)], ...(e.signupsOpenAt ? [["Signups open", fmt(e.signupsOpenAt)]] : []), ...(e.signupCloseAt ? [["Signups close", fmt(e.signupCloseAt)]] : [])];
    return `<details class="upc" data-uid="${e.id}"${UP_OPEN.has(e.id) ? " open" : ""}>
      <summary><span class="upT"><b>${esc(e.title)}</b>${e.summary ? `<span class="muted upS">${esc(e.summary)}</span>` : ""}</span><span class="pill" data-cd="${esc(e.startsAt)}">${countdown(e.startsAt)}</span></summary>
      <div class="upB">${e.details ? `<p style="white-space:pre-line;margin:0 0 8px">${esc(e.details)}</p>` : ""}
        <div class="set">${rows.map(([k, v]) => `<span class="k">${k}</span><span class="v">${esc(v)}</span>`).join("")}</div>
        <p class="note" style="margin:8px 0 0">Signups open here when the event is set up.${e.announcementUrl ? ` <a class="btn" href="${esc(e.announcementUrl)}" target="_blank" rel="noopener">Discussion in Discord</a>` : ""}</p></div></details>`;
  };
  return `<div class="box upBlock"><h3>Upcoming ${events.length === 1 ? "event" : "events"}</h3>${events.map(card).join("")}</div>`;
}

// ---------- home cards (shown when no tournament is running) ----------

const DISCORD_URL = "https://discord.gg/rsc";
const nth = (n) => `#${n}`;
const names = (c) => (c.players ?? []).map((p) => `<a href="/stats?player=${encodeURIComponent(p.rscId)}">${esc(p.name)}</a>`).join(", ");

function homeCards(h, me, upcoming = []) {
  const empty = upcoming.length ? upcomingBlock(upcoming) : `<div class="panel"><h2 style="margin:0 0 4px">Nothing scheduled right now</h2>
    <p class="muted" style="margin:0 0 10px">New events are announced in the RSC Discord and show up here when signups open.</p>
    <a class="btn primary" href="${DISCORD_URL}" target="_blank" rel="noopener">Open the RSC Discord</a></div>`;
  if (!h) return empty;
  const le = h.lastEvent;
  const recap = le ? `<div class="box"><h3>Last event</h3>
    <div class="row" style="justify-content:space-between;align-items:baseline"><b>${esc(le.name)}</b><span class="muted">${le.date ? esc(new Date(le.date).toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" })) : ""}</span></div>
    ${le.champions?.length ? `<p style="margin:6px 0 0">🏆 ${le.champions.map((c) => `<b>${esc(c.team)}</b> (${names(c)})${le.champions.length > 1 ? ` <span class="muted">${esc(c.bracket)}</span>` : ""}`).join("<br>")}</p>` : ""}
    <p class="note" style="margin:6px 0 0">${le.teamCount} team${le.teamCount === 1 ? "" : "s"} ·<a href="/stats?event=${le.id}">Full standings</a></p></div>` : "";
  const m = h.me, s = m?.season;
  const mine = m ? `<div class="box"><h3>Your season${h.season ? ` <span class="count">(${esc(h.season.name)})</span>` : ""}</h3>${s
    ? `<div class="set"><span class="k">Rank</span><span class="v">${nth(s.rank)} <span class="muted" style="font-weight:400">of ${s.of}</span></span>
        <span class="k">Points</span><span class="v">${s.points}</span><span class="k">Events</span><span class="v">${s.events}</span><span class="k">Best finish</span><span class="v">${esc(s.best ?? "—")}</span></div>
        <p class="note" style="margin:8px 0 0"><a href="/stats?player=${encodeURIComponent(s.rscId)}">Your stats page</a></p>`
    : m.allTime ? `<p class="muted" style="margin:0">No events this season yet. All time: ${m.allTime.events} event${m.allTime.events === 1 ? "" : "s"}${m.allTime.titles ? `, ${m.allTime.titles} title${m.allTime.titles === 1 ? "" : "s"}` : ""}.</p>`
    : `<p class="muted" style="margin:0">No events played yet. Your first one will show up here.</p>`}</div>` : "";
  const top = h.top?.length ? `<div class="box"><h3>Season top 5</h3><div class="scroll"><table><tbody>${h.top.map((p) => `<tr${p.rscId === me?.rscId ? ' class="me"' : ""}><td class="n">${nth(p.rank)}</td><td class="nm"><a href="/stats?player=${encodeURIComponent(p.rscId)}">${esc(p.name)}</a></td><td class="n"><b>${p.points}</b></td></tr>`).join("")}</tbody></table></div>
    <p class="note" style="margin:8px 0 0"><a href="/stats">Full leaderboard</a>${h.hof ? ` · All-time title leader: <a href="/stats?player=${encodeURIComponent(h.hof.rscId)}">${esc(h.hof.name)}</a> (${h.hof.titles})` : ""}</p></div>` : "";
  const how = `<details class="box"${m?.played ? "" : " open"}><summary><b>How events work</b></summary>
    <ul style="margin:8px 0 0;padding-left:18px">
      <li><b>Signing up:</b> depending on the event, you sign up solo and are placed on a balanced team, bring a full team, or do either.</li>
      <li><b>Limits:</b> some events cap team MMR or restrict by tier. You'll see the rules before you sign up.</li>
      <li><b>Brackets:</b> single or double elimination, groups, or Swiss. Seeds are set after teams are final.</li>
      <li><b>Reporting:</b> after a series, one team reports the score and the other confirms. Disputes go to an admin.</li>
      <li><b>Withdrawing:</b> you can withdraw at any time before the bracket starts.</li></ul></details>`;
  return `${empty}<div style="height:12px"></div>${recap}${mine}${top}${how}`;
}

// ---------- final standings (a finished event, until it is cleared) ----------

let FINAL = { id: null, data: null }; // the standings for the finished event, fetched once per event
const finMedal = (n) => (n === 1 ? "🥇" : n === 2 ? "🥈" : n <= 4 ? "🥉" : "");
const finPts = (n) => (Number.isInteger(n) ? n : n.toFixed(1));
function finalStandings(d, t, me) {
  if (!d?.brackets?.length) return "";
  const solo = d.event.teamSize === 1, multi = d.brackets.length > 1;
  const mine = (x) => !!me?.rscId && x.players.some((p) => p.rscId === me.rscId);
  const link = `<a href="/stats?event=${t.eventId}">Full results and brackets on the event page</a>`;
  return `<div class="box final"><h3>🏆 Final standings and points</h3>
    ${d.brackets.map((b) => `${multi ? `<h4 class="phead">${esc(b.name)}${b.weight !== 1 ? ` <span class="count">· points ×${b.weight}</span>` : ""}</h4>` : ""}
      <div class="scroll"><table><thead><tr><th>Finish</th><th>${solo ? "Player" : "Team"}</th>${solo ? "" : "<th>Players</th>"}<th class="n">Series</th><th class="n">Points</th></tr></thead><tbody>
      ${b.entries.map((x) => `<tr${mine(x) ? ' class="me"' : ""}><td>${finMedal(x.placement)} ${esc(x.place)}</td><td class="nm">${esc(solo ? (x.players[0]?.name ?? x.team) : x.team)}</td>${solo ? "" : `<td>${x.players.map((p) => esc(p.name)).join(", ")}</td>`}<td class="n">${x.sw}–${x.sl}</td><td class="n"><b>${finPts(x.points)}</b></td></tr>`).join("")}</tbody></table></div>`).join("")}
    <p class="note" style="margin:8px 0 0">${link}</p></div>`;
}

function tournamentPanel(t, home, me, upcoming = [], standings = null) {
  if (!t.exists) return homeCards(home, me, upcoming);
  const c = t.config;
  const B = t.brackets ?? [];
  const multi = B.length > 1;
  const split = c.split && c.split !== "none";
  const offered = t.levels ?? [];
  const restrictions = split ? null : [c.mmrCap ? `Team MMR ≤ ${c.mmrCap}` : null, c.tier ? `${esc(c.tier)} and below` : null].filter(Boolean).join(" · ") || "None";
  const name = (p) => `<span>${esc(p.name)}${p.pending ? " (invited)" : ""}</span>`;

  // Which bracket to show: remembered tab, else the viewer's own, else the first.
  const cur = B.length ? bracketTab(PTAB_KEY, B, String(t.me?.bracketId ?? B[0].id)) : null;
  const curB = B.find((b) => String(b.id) === cur) ?? B[0] ?? null;
  const bv = curB?.bracket ?? null;
  const inCur = (x) => !curB || x.bracketId === curB.id;
  const seedOf = (id) => { const x = bv?.series.flatMap((s) => [s.teamA, s.teamB]).find((y) => y?.id === id); return x?.seed ?? x?.grp; };
  const teams = [...t.teams.filter(inCur)].sort((a, b) => (bv ? String(seedOf(a.id) ?? "zz").localeCompare(String(seedOf(b.id) ?? "zz"), undefined, { numeric: true }) : 0));
  const waitlist = t.waitlist.filter(inCur);
  const format = curB?.format ? ({ double: "Double elimination (Bo7 grand final, upper bracket starts 1-0)", groups: `Groups (${c.groupSeries === "bo5" ? "Bo5" : c.groupSeries === "bo3" ? "Bo3" : "3-game"} series round robin) → playoffs`, swiss: `Swiss (Bo${c.bestOf?.swiss ?? 3}) → playoffs` }[curB.format] ?? "Single elimination") : "Set after team review";

  // Solo signups and the waitlist arrive highest tier first: show a heading per tier (plain names if no tiers are known).
  const byTier = (list) => {
    if (!list.some((p) => p.tier)) return `<div class="names">${list.map(name).join("")}</div>`;
    const groups = [];
    for (const p of list) { const k = p.tier ?? "Tier unknown"; const g = groups.find((x) => x.k === k); if (g) g.p.push(p); else groups.push({ k, p: [p] }); }
    return groups.map((g) => `<div style="margin-bottom:6px"><b>${esc(g.k)}</b> <span class="count">(${g.p.length})</span><div class="names">${g.p.map(name).join("")}</div></div>`).join("");
  };
  // Before brackets exist, a split event lists signups by level.
  const byLevel = split && !B.length && t.players.length
    ? [...new Set(t.players.map((p) => p.level ?? "Level unknown"))].map((lv) => `<div style="margin-bottom:6px"><b>${esc(lv)}</b> <span class="count">(${t.players.filter((p) => (p.level ?? "Level unknown") === lv).length})</span><div class="names">${t.players.filter((p) => (p.level ?? "Level unknown") === lv).map(name).join("")}</div></div>`).join("")
    : null;

  return `<div class="panel">
    <div class="row" style="justify-content:space-between"><h2 class="dtitle">${esc(t.name)}</h2><span class="pill ${STATUS_PILL[t.status] ?? ""}">${STATUS_LABEL[t.status] ?? t.status}</span></div>
    ${t.status === "complete" && t.eventId ? (standings ? finalStandings(standings, t, me) : `<div class="banner ok" style="margin-top:10px">🏆 Final standings and points are on the <a href="/stats?event=${t.eventId}">event page</a>.</div>`) : ""}
    ${c.description ? `<p style="white-space:pre-line">${esc(c.description)}</p>` : ""}
    ${c.test ? `<div class="banner warn" style="margin-top:10px">TEST EVENT: made-up players, nothing here is saved or counted.</div>` : ""}${c.official === false && !c.test ? `<div class="banner info" style="margin-top:10px">Unofficial event: results don't count toward stats or leaderboards.</div>` : ""}
    <div class="box" style="margin-top:10px"><div class="set">
      <span class="k">Mode</span><span class="v">${modeText(c)}</span>
      ${split ? `<span class="k">Brackets</span><span class="v">${c.split === "division" ? "By division" : "By tier"}: ${offered.map(esc).join(", ")}<br><span class="muted" style="font-weight:400">You play at your own level (a team at its highest player's). Small brackets merge with a neighbour.</span></span>` : ""}
      <span class="k">Format</span><span class="v">${multi ? "Set per bracket after team review" : format}${c.teamSize === 1 ? " · seeded by tier" : ""}</span>
      <span class="k">Signups</span><span class="v">${signupLabel(c.signupType, c.teamSize)}</span>
      ${restrictions !== null ? `<span class="k">Restrictions</span><span class="v">${restrictions}</span>` : ""}
      <span class="k">Starts</span><span class="v">${fmt(c.startTime)}</span>
      <span class="k">Signups close</span><span class="v">${fmt(c.signupClose)}</span>
      <span class="k">Withdraw</span><span class="v">Any time before the bracket starts</span>
    </div></div>
    ${multi ? tabsBar(B, String(curB.id), false) : ""}
    ${multi && curB ? `<p class="note" style="margin-top:0"><b>${esc(curB.name)}</b> · ${curB.teamCount} teams · ${esc(format)}</p>` : ""}
    ${bv ? `<div class="box"><h3>Bracket</h3>${renderBracket(bv, { mine: t.me?.teamId })}</div>` : ""}
    ${teams.length ? `<div class="box"><h3>Teams <span class="count">(${teams.length})</span></h3><div class="scroll"><table>
      <thead><tr>${bv ? `<th class="n">${bv.groups ? "Group" : "Seed"}</th>` : ""}<th>Team</th><th>Players</th></tr></thead>
      <tbody>${teams.map((tm) => `<tr${tm.id === t.me?.teamId ? ' class="me"' : ""}>${bv ? `<td class="n">${seedOf(tm.id) ?? ""}</td>` : ""}<td class="nm">${esc(tm.name)}${tm.removed ? ` <span class="pill bad">removed</span>` : ""}${split && !B.length && tm.level ? ` <span class="pill">${esc(tm.level)}</span>` : ""}</td><td><div class="names">${tm.members.map(name).join("")}</div>${tm.subs?.length ? `<div class="note">${tm.subs.map((x) => `${esc(x.in)} subbed in for ${esc(x.out)}`).join(" · ")}</div>` : ""}</td></tr>`).join("")}</tbody>
    </table></div></div>` : ""}
    ${t.players.length || !t.teams.length ? `<div class="box"><h3>${t.status === "team_review" ? "Not on a team yet" : "Signed up"} <span class="count">(${t.players.length})</span></h3>
      ${byLevel ?? (t.players.length ? byTier(t.players) : `<p class="muted" style="margin:0">Nobody yet.</p>`)}</div>` : ""}
    ${waitlist.length ? `<div class="box"><h3>Waitlist <span class="count">(${waitlist.length})</span></h3>${byTier(waitlist)}</div>` : ""}
  </div>`;
}

// ---------- wiring ----------

let lastStatus = null;
/**
 * An answer the server gave on purpose (signed out, blocked by the Discord check, not found) falls back to `alt`.
 * No answer at all (offline, timeout, 5xx, rate limit) throws, so the page never pretends you're signed out
 * or that there's no event just because the connection dropped.
 */
const soft = (p, alt) => p.catch((e) => { if (e.gate) return alt; /* maintenance / Discord check: the gate screen handles it */ if (e.offline || !e.status || e.status >= 500 || e.status === 429) throw e; return alt; });
async function load() {
  const [me, t, home, up] = await Promise.all([soft(api("/api/me"), { loggedIn: false }), soft(api("/api/tournament"), { exists: false }), api("/api/home").catch(() => null), api("/api/upcoming").catch(() => ({ events: [] }))]);
  const upcoming = up?.events ?? [];
  renderHeader(me, "home");
  const gp = gatePage(me);
  if (gp) {
    // Not allowed in yet (server check): just the sign-in / join screen, with any sign-in error above it.
    const err = ERRORS[new URLSearchParams(location.search).get("error")];
    document.querySelector(".layout")?.classList.add("solo");
    $("side").innerHTML = (err ? `<div class="banner bad gate">${esc(err)}</div>` : "") + gp;
    $("tournament").innerHTML = "";
    lastStatus = null;
    return;
  }
  document.querySelector(".layout")?.classList.remove("solo");
  lastStatus = t.exists ? t.status : null;
  $("sub").textContent = t.exists ? t.name : "";
  $("side").innerHTML = identityBox(me) + (t.exists ? actionBoxes(t) : "");
  if (t.exists && t.status === "complete" && t.eventId) {
    if (FINAL.id !== t.eventId || !FINAL.data) FINAL = { id: t.eventId, data: await api(`/api/stats/archive/${t.eventId}`).catch(() => null) };
  } else FINAL = { id: null, data: null };
  // The event that is on now leads; what's coming next sits under it.
  keepBracketScroll($("tournament"), () => { $("tournament").innerHTML = tournamentPanel(t, home, me, upcoming, FINAL.data) + (t.exists ? `<div style="height:12px"></div>${upcomingBlock(upcoming)}` : ""); });
  markUpdated();
  document.querySelectorAll("details.upc").forEach((d) => d.addEventListener("toggle", () => { const id = Number(d.dataset.uid); if (d.open) UP_OPEN.add(id); else UP_OPEN.delete(id); }));

  if ($("confirmLink")) $("confirmLink").onclick = async (e) => {
    e.target.disabled = true;
    try { await api("/api/link/confirm", "POST"); toast("Account linked."); load().catch(markStale); }
    catch (err) { e.target.disabled = false; banner($("linkMsg"), err.message); }
  };
  if (!t.exists) return;
  const c = t.config;
  const run = async (b, path, method = "POST", body, done) => {
    b.disabled = true;
    try { await api(path, method, body); }
    catch (err) { b.disabled = false; banner($("tMsg"), err.offline ? `${err.message} Nothing was sent: try again.` : err.message); return; }
    if (done) toast(done);
    load().catch(markStale);
  };
  document.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => {
    const a = b.dataset.act, sid = b.dataset.series;
    if (a === "signup") return run(b, "/api/tournament/signup", "POST", null, "Signed up.");
    if (a === "leave") { if (!confirm("Leave this team? You'll be removed from the tournament, and this team can't add you back.")) return; return run(b, "/api/tournament/team/leave", "POST", null, "You left the team."); }
    if (a === "withdraw") { if (!confirm(t.me?.withdrawsTeam ? "Withdraw your whole team?" : "Withdraw from this tournament?")) return; return run(b, "/api/tournament/signup", "DELETE", null, "Withdrawn."); }
    if (a === "report") return run(b, `/api/series/${sid}/report`, "POST", { us: Number($("sUs").value), them: Number($("sThem").value) }, "Reported. Waiting for confirmation.");
    if (a === "confirm") return run(b, `/api/series/${sid}/confirm`, "POST", null, "Result confirmed.");
    if (a === "retract") return run(b, `/api/series/${sid}/retract`, "POST", null, "Report retracted.");
    if (a === "dispute") { DISPUTE.open = Number(sid); DISPUTE.text = ""; DISPUTE.focus = true; return load().catch(markStale); } // open the note box; nothing is sent yet
    if (a === "disputeCancel") { DISPUTE.open = null; DISPUTE.text = ""; return load().catch(markStale); }
    if (a === "disputeSend") { const note = $("dNote").value; DISPUTE.open = null; DISPUTE.text = ""; return run(b, `/api/series/${sid}/dispute`, "POST", { note }, "Disputed. An admin will review."); }
    if (a === "accept" || a === "decline") return run(b, `/api/tournament/invites/${b.dataset.team}/${a}`, "POST", null, a === "accept" ? "Joined team." : "Invite declined.");
  }));
  const sb = document.querySelector(".scorebox[data-need]");
  if (sb) {
    const btn = document.querySelector('[data-act="report"]');
    const check = (final) => {
      const p = scoreProblem(sb, $("sUs").value.trim(), $("sThem").value.trim());
      btn.disabled = !!p;
      const hint = $("sHint");
      hint.textContent = p || `Report ${$("sUs").value}–${$("sThem").value}${Number($("sUs").value) > Number($("sThem").value) ? ", a win" : ", a loss"} for your team.`;
      hint.className = `note ${p && final && $("sUs").value !== "" && $("sThem").value !== "" ? "bad" : ""}`;
    };
    $("sUs").oninput = $("sThem").oninput = () => check(false);
    $("sUs").onblur = $("sThem").onblur = () => check(true);
    check(false);
  }
  if ($("dNote")) {
    $("dNote").oninput = (e) => { DISPUTE.text = e.target.value; $("dCount").textContent = [...e.target.value].length; };
    if (DISPUTE.focus) { $("dNote").focus(); DISPUTE.focus = false; }
  }
  if ($("matePick")) {
    let mates = [];
    picker($("matePick"), c.teamSize - 1, (p) => { mates = p; $("createTeam").disabled = p.length !== c.teamSize - 1; }, DIRECT(c));
    $("createTeam").onclick = () => run($("createTeam"), "/api/tournament/team", "POST", { name: $("teamName").value, members: mates.map((m) => m.rscId) }, DIRECT(c) ? "Team created." : "Team created. Invites sent.");
  }
  document.querySelectorAll("[data-btab]").forEach((b) => (b.onclick = () => { setBracketTab(PTAB_KEY, b.dataset.btab); load().catch(markStale); }));
  if ($("saveName")) $("saveName").onclick = () => run($("saveName"), "/api/tournament/team/name", "POST", { name: $("renameTeam").value }, "Team name saved.");
  if ($("invitePick")) {
    let one = [];
    picker($("invitePick"), 1, (p) => { one = p; $("sendInvite").disabled = p.length !== 1; }, DIRECT(c));
    $("sendInvite").onclick = () => run($("sendInvite"), "/api/tournament/team/invite", "POST", { rscId: one[0].rscId }, DIRECT(c) ? "Teammate added." : "Invite sent.");
  }
}

/** First load: on failure, an error with Try again across the full width (no data to fall back on yet). */
async function start() {
  try { await load(); }
  catch (e) {
    document.querySelector(".layout")?.classList.add("solo");
    $("side").innerHTML = errorBox(e, start);
    $("tournament").innerHTML = "";
    if (!$("meta").innerHTML) renderHeader({ loggedIn: false, gate: "offline" }, "home");
  }
}
slowNotice($("side").querySelector(".loading"));
start();
refreshBar(() => load());
autoRefresh(load, () => !LIVE_STATUSES.includes(lastStatus), () => 60000); // everyone, every minute while an event is live
