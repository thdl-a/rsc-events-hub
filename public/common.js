// Shared helpers for all pages: escaping, theme, header, toast, API calls.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const $ = (id) => document.getElementById(id);

/** Line icons (24px grid, 1.75 stroke), the same set as Lineups and Trade Hub. */
const ICON_PATH = {
  refresh: '<path d="M20 12a8 8 0 1 1-2.3-5.6"/><path d="M20 4v5h-5"/>',
  stats: '<path d="M4 20h16"/><path d="M7 16v-5M12 16V5M17 16V9"/>',
  trophy: '<path d="M8 4h8v5a4 4 0 0 1-8 0V4z"/><path d="M8 6H4.5c0 3 1.5 4.5 3.7 4.7M16 6h3.5c0 3-1.5 4.5-3.7 4.7M12 13v4M8.5 20h7M10 17h4"/>',
  admin: '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/>',
  exit: '<path d="M14 4h5v16h-5"/><path d="M4 12h10M10 8l4 4-4 4"/>',
  caret: '<path d="M6 9l6 6 6-6"/>',
};
const icon = (n) => `<svg class="ic${n === "caret" ? " caret" : ""}" viewBox="0 0 24 24" aria-hidden="true">${ICON_PATH[n]}</svg>`;

const STATUS_LABEL = { draft: "Draft", signups_open: "Signups open", signups_closed: "Signups closed", team_review: "Team review", live: "Live", complete: "Complete", exported: "Exported" };
const STATUS_PILL = { signups_open: "ok", team_review: "warn", live: "live", complete: "ok" };
const fmt = (iso) => (iso ? new Date(iso).toLocaleString([], { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZoneName: "short" }) : "—");

// Admin schedules are entered in US Eastern regardless of the admin's own timezone.
const TZ = "America/New_York";
function etParts(ms) {
  return Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
    .formatToParts(new Date(ms)).map((x) => [x.type, x.value]));
}
/** "2026-11-27" + "19:30" (Eastern wall time) → epoch ms. */
function etToMs(date, hm) {
  const [y, mo, d] = date.split("-").map(Number), [h, mi] = hm.split(":").map(Number);
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let guess = want;
  for (let i = 0; i < 3; i++) { const p = etParts(guess); guess += want - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute); }
  return guess;
}

const API_TIMEOUT = 15000;
/**
 * fetch JSON; throws Error(message) on failure. A request that gets no answer (offline, or slower than
 * API_TIMEOUT) throws with e.offline set and a plain message, instead of hanging or saying "Failed to fetch".
 */
async function api(path, method = "GET", body) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), API_TIMEOUT);
  let res;
  try {
    res = await fetch(path, { method, signal: ctl.signal, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  } catch (err) {
    const e = new Error(ctl.signal.aborted ? "The server took too long to answer." : navigator.onLine === false ? "You're offline." : "Couldn't reach the events site.");
    e.offline = true; e.cause = err; throw e;
  } finally { clearTimeout(timer); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data.error || (res.status === 429 ? "Too many requests. Wait a moment and try again." : res.status >= 500 ? "The events site had a problem. Try again in a moment." : `Request failed (${res.status})`);
    const e = new Error(msg); e.data = data; e.status = res.status; if (data.needsConfirm) e.needsConfirm = true; if (data.gate) e.gate = data.gate; throw e;
  }
  return data;
}

/** A page-level error with a way out: what went wrong and a Try again button (calls retry, or reloads). */
function errorBox(err, retry) {
  const id = "retry" + Math.random().toString(36).slice(2, 8);
  setTimeout(() => { const b = $(id); if (b) b.onclick = async () => { b.disabled = true; b.textContent = "Trying again…"; try { await (retry ?? (() => location.reload()))(); } finally { if (b.isConnected) { b.disabled = false; b.textContent = "Try again"; } } }; });
  return `<div class="box errbox" role="alert"><h2>Couldn't load this page</h2><p>${esc(err?.message ?? err)}${err?.offline ? " Check your connection." : ""}</p>
    <button class="primary" id="${id}">Try again</button></div>`;
}

/** The first-load placeholder: says what is loading, and admits it when the server is slow. */
function slowNotice(el, after = 6000) {
  setTimeout(() => { if (el?.isConnected && el.classList.contains("loading")) el.textContent = "Still loading… the server is slow right now."; }, after);
}

/**
 * Links with data-app (the footer's modmail link) open the Discord desktop app when it is installed, and the web page otherwise.
 * An https://discord.com link would only reach the app if the OS had registered it, which desktop browsers mostly don't.
 * We try the discord:// address, and if this window never lost focus (nothing took over) open the https link instead.
 * Phones already hand discord.com links to the app, so they keep the normal link.
 */
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[data-app]");
  if (!a || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  if (/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)) return;
  e.preventDefault();
  let left = false;
  const gone = () => { left = true; };
  window.addEventListener("blur", gone, { once: true });
  document.addEventListener("visibilitychange", gone, { once: true });
  location.href = a.dataset.app;
  setTimeout(() => {
    window.removeEventListener("blur", gone); document.removeEventListener("visibilitychange", gone);
    if (left) return; // the app (or the browser's "Open Discord?" prompt) took over
    const w = window.open(a.href, "_blank"); // (not "noopener": that always returns null, so a blocked popup couldn't be told apart)
    if (w) w.opener = null; else location.href = a.href; // popup blocked: use this tab
  }, 1500);
});

/**
 * A "Last updated 8:41:05 PM · Refresh" bar above the page, so people don't have to guess whether
 * what they see is current. Call markUpdated() after every successful load.
 */
function refreshBar(load) {
  const main = document.querySelector("main");
  if (!main || $("refreshBar")) return;
  const bar = document.createElement("div");
  bar.id = "refreshBar"; bar.className = "refreshBar"; bar.hidden = true; // shown after the first successful load
  bar.innerHTML = `<span class="muted" id="updatedAt" aria-live="polite"></span><button type="button" id="refreshBtn">${icon("refresh")}Refresh</button>`;
  main.before(bar);
  $("refreshBtn").onclick = async () => {
    const b = $("refreshBtn"); b.disabled = true; b.textContent = "Refreshing…";
    try { await load(); } catch (e) { markStale(e); } finally { b.disabled = false; b.innerHTML = `${icon("refresh")}Refresh`; }
  };
}
const clock = (d) => d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit", second: "2-digit", timeZoneName: "short" }); // seconds, so a Refresh within the same minute visibly lands
let lastGood = null;
function markUpdated() {
  const bar = $("refreshBar"); if (!bar) return;
  bar.hidden = false; lastGood = new Date();
  const u = $("updatedAt"); u.className = "muted"; u.textContent = "Updated " + clock(lastGood);
}
/** A refresh failed but the page still shows the last good data: say so, instead of silently going stale. */
function markStale(err) {
  const u = $("updatedAt"); if (!u || !lastGood) return;
  u.className = "warn";
  u.textContent = `${err?.offline ? "Can't reach the site" : "Couldn't refresh"}. Showing data from ${clock(lastGood)}.`;
}

/**
 * Before a redraw: if keyboard focus is on a control inside <main>, remember how to find that control again
 * (its id, or its data-* / href attributes) and return a function that refocuses its replacement.
 */
function focusKey() {
  const a = document.activeElement;
  if (!a || a === document.body || !a.closest("main") || !a.matches(":focus-visible")) return null;
  let sel = a.id ? `#${CSS.escape(a.id)}` : null;
  if (!sel && a.tagName === "SUMMARY" && a.parentElement?.dataset.uid) sel = `details[data-uid="${CSS.escape(a.parentElement.dataset.uid)}"] > summary`;
  if (!sel) {
    const attrs = ["data-act", "data-series", "data-btab", "data-team", "data-tab", "data-sort", "data-div", "data-tier", "href"].filter((n) => a.hasAttribute(n));
    if (attrs.length) sel = a.tagName.toLowerCase() + attrs.map((n) => `[${n}="${CSS.escape(a.getAttribute(n))}"]`).join("");
  }
  if (!sel) return null;
  return () => { const el = document.querySelector(`main ${sel}`); if (el && document.activeElement !== el) el.focus({ preventScroll: true }); };
}

/**
 * Re-run a page's load() every `every()` ms (default 30 s; the player and Admin pages use 1 min) while the tab is visible, so signups, reports and bracket moves show up without a reload.
 * Never while someone is typing in a field, and `skip()` can hold it back (an open editor, a page that has nothing live).
 */
function autoRefresh(load, skip = () => false, every = () => 30000) {
  let busy = false, last = Date.now();
  const tick = async (force) => {
    if (busy || document.hidden || skip() || (force !== true && Date.now() - last < every() - 1000)) return;
    const a = document.activeElement;
    if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
    if ([...document.querySelectorAll("main input:not([type=checkbox]):not([type=radio]), main textarea")].some((x) => x.value !== x.defaultValue)) return; // half-typed score or name
    busy = true; last = Date.now();
    const back = focusKey(); // the redraw replaces the page; a keyboard user keeps their place
    try { await load(); back?.(); } catch (e) { markStale(e); /* try again next time */ } finally { busy = false; }
  };
  setInterval(tick, 10000);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) tick(true); });
}
const LIVE_STATUSES = ["signups_open", "signups_closed", "team_review", "live"];

let toastTimer;
function toast(text) {
  let el = document.querySelector(".toast");
  if (!el) { el = document.createElement("div"); el.className = "toast"; el.setAttribute("role", "status"); document.body.appendChild(el); }
  el.textContent = text;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2200);
}

/**
 * The Discord server check: what to show someone who can't use the site yet (signed out, not in the RSC Discord,
 * or signed in before the check was turned on). Returns "" when they're allowed in.
 */
/** Faint 8-team single-elimination bracket behind the hero text. */
const HERO_ART = `<svg class="heroArt" viewBox="0 0 320 200" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 12H60V36H10M60 24H120M10 64H60V88H10M60 76H120M10 112H60V136H10M60 124H120M10 164H60V188H10M60 176H120M120 24V76M120 50H180M120 124V176M120 150H180M180 50V150M180 100H291"/><circle cx="300" cy="100" r="9"/></svg>`;
const heroBox = (title, lead, row, fine = "", tiles = "") => `<div class="box gate hero"><div class="heroTop">${HERO_ART}<h2>${title}</h2>
    <p class="lead">${lead}</p><div class="row">${row}</div>${fine ? `<p class="fine">${fine}</p>` : ""}</div>${tiles}</div>`;

function gatePage(me, compact = false) {
  const g = me?.gate;
  if (!g || g === "ok") return "";
  const join = esc(me.joinUrl || "https://discord.gg/rsc");
  const joinText = join.replace(/^https?:\/\//, "");
  const demo = `<a class="btn" href="/demo">Try the demo</a>`;
  // Almost everyone here is a player who can't do anything but wait: the demo is the one useful thing, so it leads.
  // Staff get a quiet link (not shown once signed in: a signed-in visitor here isn't staff).
  if (g === "maintenance") return heroBox("Down for maintenance", esc(me.message || "The events site is down for maintenance. Please check back soon."),
    `<a class="btn primary" href="/demo">Try the demo</a>`, me.loggedIn ? "The demo uses sample data, so you can look around while you wait." : `The demo uses sample data, so you can look around while you wait. Staff can still work on the site: <a href="/auth/login">Staff sign in</a>`);
  if (g === "guest") return heroBox("Join the RSC Discord", `You're signed in as <b>${esc(me.username ?? "")}</b>, but you're not in the RSC Discord server. The events site is for RSC members.`,
    `<a class="btn primary" href="${join}" target="_blank" rel="noopener">Join the RSC Discord</a><a class="btn" href="/auth/login">I've joined, sign in again</a>${demo}`,
    `Join the RSC Discord to use the events site: <a href="${join}" target="_blank" rel="noopener">${joinText}</a>`);
  const again = g === "recheck";
  const tiles = again || compact ? "" : `<div class="heroTiles">
    <div class="hTile"><b>Sign up</b><span>Join solo and get a balanced team, or bring your own.</span></div>
    <div class="hTile"><b>Play</b><span>Brackets, Swiss and group stages. Report scores right here.</span></div>
    <div class="hTile"><b>Track</b><span>Leaderboards, seasons and player stats.</span></div></div>`;
  return heroBox(again ? "Please sign in again" : "Welcome to RSC Events",
    again ? "The site now checks that you're in the RSC Discord. Sign in again to continue." : "Sign in with Discord to sign up for tournaments, report scores and see stats. You need to be in the RSC Discord server.",
    `<a class="btn primary" href="/auth/login">Sign in with Discord</a>${demo}`,
    `Not in the server yet? Join the RSC Discord: <a href="${join}" target="_blank" rel="noopener">${joinText}</a>`, tiles);
}

/** Show a message in a .banner element. kind: ok | warn | bad | info */
function banner(el, text, kind = "bad") {
  if (!el) return;
  el.className = `banner ${kind}`;
  el.textContent = text || "";
}

// ---- theme: Dark (default), Light or Auto (same behaviour as Lineups and Trade Hub) ----
const THEME_KEY = "rscev_theme";
function themeChoice() {
  try { return localStorage.getItem(THEME_KEY) || "dark"; } catch { return "dark"; /* storage blocked */ }
}
function applyTheme(t = themeChoice()) {
  const dark = t === "dark" || (t === "auto" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.setAttribute("data-theme", dark ? "dark" : "light");
  document.querySelectorAll("[data-theme-set]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.themeSet === t)));
}
function setTheme(t) {
  try { localStorage.setItem(THEME_KEY, t); } catch { /* applies to this page only */ }
  applyTheme(t);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", () => applyTheme());

/** The account menu: name, Theme and (when signed in) Sign out. label and head are HTML. */
const accountMenu = (label, head, signOut = false) => `<div class="pop"><button type="button" id="acctBtn" aria-controls="acctMenu" aria-expanded="false" title="${signOut ? "Account and theme" : "Theme"}"><span id="who">${label}</span>${icon("caret")}</button>
  <div class="menu" id="acctMenu" hidden>${head ? `<div class="mhead">${head}</div>` : ""}<div class="mrow"><span>Theme</span><span class="seg" role="group" aria-label="Theme">${["auto", "light", "dark"].map((t) => `<button type="button" data-theme-set="${t}" aria-pressed="false">${t[0].toUpperCase()}${t.slice(1)}</button>`).join("")}</span></div>
  ${signOut ? `<button type="button" id="logoutBtn">Sign out</button>` : ""}</div></div>`;
function toggleMenu(open) {
  const m = $("acctMenu"); if (!m) return;
  m.hidden = !open;
  $("acctBtn").setAttribute("aria-expanded", String(open));
}
/** Fill the header's right side. The page redraws every minute: an unchanged header is left alone, and an open menu stays open. */
let metaHtml = null;
function setMeta(html) {
  if (html !== metaHtml) {
    const open = $("acctMenu") && !$("acctMenu").hidden, a = document.activeElement;
    const sel = a?.closest("#meta") ? (a.id ? `#${a.id}` : a.dataset.themeSet ? `[data-theme-set="${a.dataset.themeSet}"]` : null) : null;
    $("meta").innerHTML = metaHtml = html;
    if (open) toggleMenu(true);
    if (sel) $("meta").querySelector(sel)?.focus();
  }
  applyTheme();
}
document.addEventListener("click", (e) => {
  const t = e.target.closest?.("[data-theme-set]");
  if (t) return setTheme(t.dataset.themeSet);
  if (e.target.closest?.("#acctBtn")) return toggleMenu($("acctMenu").hidden);
  if (!e.target.closest?.("#acctMenu")) toggleMenu(false);
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("acctMenu") && !$("acctMenu").hidden) { toggleMenu(false); $("acctBtn").focus(); }
});
document.addEventListener("focusin", (e) => { if (!e.target.closest?.(".pop")) toggleMenu(false); });

/** Header right side. page: "home" | "admin" | "stats" */
function renderHeader(me, page) {
  const meta = $("meta");
  const parts = [];
  parts.push(page === "stats" ? `<a class="hbtn" href="/">${icon("trophy")}Tournament</a>` : `<a class="hbtn" href="/stats">${icon("stats")}Stats</a>`);
  if (me?.loggedIn) {
    if (page === "admin") parts.push(`<a class="hbtn" href="/">${icon("trophy")}Public view</a>`);
    else if (me.isAdmin) parts.push(`<a class="hbtn" href="/admin">${icon("admin")}Admin</a>`);
  }
  if (me?.loggedIn && me.online) parts.push(`<span class="online" title="${esc(me.online.names ? "Online now: " + me.online.names.join(", ") : "Signed in and active in the last 5 minutes")}"><i></i>${me.online.count} online</span>`);
  // Pages that show the sign-in card (home, or any page while the server check blocks the visitor) have their own button, so the header one is left out there.
  if (!me?.loggedIn && page !== "home" && !me?.gate) parts.push(`<a class="hbtn primary" href="/auth/login">Sign in with Discord</a>`);
  parts.push(me?.loggedIn ? accountMenu(esc(me.username || "Account"), `Signed in as <b>${esc(me.username ?? "")}</b>`, true) : accountMenu("Theme", ""));
  setMeta(parts.join(""));
  const h1a = document.querySelector("header h1 a");
  if (h1a && me?.season && !document.getElementById("seasonTag")) h1a.insertAdjacentHTML("afterend", `<span class="season" id="seasonTag">Season ${Number(me.season)}</span>`);
  // Staff keep working while the site is in maintenance mode: remind them everyone else is locked out.
  let mb = document.getElementById("maintBanner");
  if (me?.maintenance && me.isAdmin) {
    if (!mb) { mb = document.createElement("div"); mb.id = "maintBanner"; mb.className = "banner warn"; mb.style.margin = "0"; mb.style.borderRadius = "0"; meta.closest("header")?.after(mb); }
    mb.textContent = "Maintenance mode is on: only staff can use the site right now." + (me.role === "admin" ? " Turn it off on the Admin tab." : "");
  } else mb?.remove();
  if ($("logoutBtn")) $("logoutBtn").onclick = async () => { await fetch("/auth/logout", { method: "POST" }); location.href = "/"; };
}

/** "Bo5" for best-of series, "3 games" for fixed group series, "1 game" for tiebreakers. */
const seriesLen = (s) => (s.fixed ? (s.bestOf === 1 ? "1 game" : `${s.bestOf} games`) : `Bo${s.bestOf}`);

// ---- game modes / team sizes (mirrors src/tournament.ts) ----
const MODE_LABEL = { standard: "Standard", hoops: "Hoops", rumble: "Rumble", dropshot: "Dropshot", snowday: "Snowday" };
const MODE_SIZES = { standard: [1, 2, 3], hoops: [2], rumble: [3], dropshot: [3], snowday: [3] };
const SIZE_SIGNUPS = { 1: ["solo"], 2: ["solo", "mixed"], 3: ["solo", "team", "mixed"] };
const DIV_LABEL = { lower: "Lower", mid: "Mid", upper: "Upper" };
const signupLabel = (type, n) => n === 1 ? "Individual" : { solo: `Solo · auto-balanced teams of ${n}`, team: `Full teams of ${n}`, mixed: `Full teams of ${n} or solo (solos auto-balanced)` }[type];
const modeText = (c) => `${MODE_LABEL[c.gameMode] ?? "Standard"} ${c.teamSize}v${c.teamSize}`;
const SPLIT_LABEL = { none: "No split (one bracket)", division: "By division (Upper / Mid / Lower)", tier: "By tier" };
const MIN_BRACKET_TEAMS = 4;
const FORMAT_LABEL = { single: "Single elimination", double: "Double elimination", groups: "Groups → playoffs", swiss: "Swiss → playoffs" };
/** Keys a split works in, high → low (mirrors src/split.ts). */
const splitKeys = (split, order) => (split === "division" ? ["upper", "mid", "lower"] : split === "tier" ? [...order] : ["all"]);
const keyLabel = (split, k) => (split === "division" ? DIV_LABEL[k] ?? k : k === "all" ? "Main" : k);
/** Remembered bracket tab, per page. */
function bracketTab(store, brackets, fallback) {
  let v = null;
  try { v = localStorage.getItem(store); } catch { /* */ }
  return brackets.some((b) => String(b.id) === v) || (v === "all" && brackets.length > 1) ? v : fallback;
}
function setBracketTab(store, v) { try { localStorage.setItem(store, String(v)); } catch { /* */ } }
const tabsBar = (brackets, cur, withAll) => `<div class="btabs" role="group" aria-label="Bracket">${withAll ? `<button data-btab="all" class="${cur === "all" ? "on" : ""}" aria-pressed="${cur === "all"}">All</button>` : ""}${brackets.map((b) => `<button data-btab="${b.id}" class="${String(b.id) === String(cur) ? "on" : ""}" aria-pressed="${String(b.id) === String(cur)}">${esc(b.name)}</button>`).join("")}</div>`;

/** 1v1 divisions from tier order (high → low): top 3 Upper, bottom 3 Lower, rest Mid. */
function divisions(order) {
  const out = { upper: [], mid: [], lower: [] };
  order.forEach((t, i) => out[i < 3 ? "upper" : i >= order.length - 3 ? "lower" : "mid"].push(t));
  return out;
}
