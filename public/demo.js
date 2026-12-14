// Demo mode: the real pages, fed canned sample data (demo-data.js). No sign-in, and nothing here reaches the server:
// api() answers from the sample data, every change is refused, and the browser can't call /api or /auth from this page.
window.DEMO = true;
const DEMO_WRITE = "Demo only, nothing is saved.";

// Block any direct call to the real site from demo pages, in case some code path bypasses api().
const realFetch = window.fetch.bind(window);
window.fetch = (input, init) => {
  const u = new URL(typeof input === "string" ? input : input.url, location.href);
  if (u.origin === location.origin && /^\/(api|auth)\//.test(u.pathname)) return Promise.reject(new Error(DEMO_WRITE));
  return realFetch(input, init);
};

// Overrides api() from common.js (a later function declaration wins).
async function api(path, method = "GET") {
  if (method !== "GET") throw new Error(DEMO_WRITE);
  const d = window.DEMO_DATA, [p, qs] = path.split("?"), q = new URLSearchParams(qs ?? "");
  if (p === "/api/upcoming") { // one made-up upcoming event, always a few days out
    const day = 864e5, start = new Date(Date.now() + 3 * day); start.setUTCHours(1, 0, 0, 0);
    return { events: [{ id: 1, title: "Demo Friday Cup", summary: "3v3 single elimination, all tiers.", details: "Sign up solo and get placed on a balanced team.\nBest of 5, best of 7 in the final.", startsAt: start.toISOString(), signupsOpenAt: new Date(Date.now() + day).toISOString(), signupCloseAt: new Date(start.getTime() - 1800e3).toISOString(), announcementUrl: null }] };
  }
  if (p === "/api/players/search") {
    const s = (q.get("q") ?? "").toLowerCase();
    const rows = d["/api/stats/leaderboard?"]?.rows ?? [];
    return { players: rows.filter((r) => r.name.toLowerCase().includes(s) || r.rscId.toLowerCase().includes(s)).slice(0, 8).map((r) => ({ rscId: r.rscId, name: r.name, tier: r.tier })) };
  }
  if (p === "/api/stats/leaderboard") {
    // Only the tier filter changes anything in the sample (one season, one mode, one team size).
    const rows = structuredClone(d["/api/stats/leaderboard?"]?.rows ?? []);
    const tier = q.get("tier");
    return { rows: tier ? rows.filter((r) => r.tier === tier).map((r, i) => ({ ...r, rank: i + 1 })) : rows };
  }
  const key = path in d ? path : Object.keys(d).find((k) => k.split("?")[0] === p);
  if (!key) throw new Error("That isn't part of the demo.");
  return structuredClone(d[key]);
}

// Overrides renderHeader() from common.js: demo links, an exit link and the DEMO banner.
function renderHeader(me, page) {
  $("meta").innerHTML = [
    page === "stats" ? `<a class="hbtn" href="/demo/">Tournament</a>` : `<a class="hbtn" href="/demo/stats">Stats</a>`,
    `<span class="acct"><span class="online" title="Sample number"><i></i>12 online</span>`,
    me?.loggedIn ? `<span class="who"><span class="who-label">Viewing as </span><b>${esc(me.playerName ?? "Demo player")}</b></span>` : "",
    `<button id="themeBtn" title="Theme">Theme: Auto</button>`,
    `<a class="hbtn hide-sm" href="/">Exit demo</a></span>`, // phones use the banner's Exit demo link
  ].join("");
  $("themeBtn").onclick = cycleTheme;
  applyTheme();
  if (!$("demoBanner")) {
    const b = document.createElement("div");
    b.id = "demoBanner";
    b.className = "banner warn demo-banner";
    b.innerHTML = `<b>DEMO</b> · Sample data with made-up players. Look around: buttons work, but ${DEMO_WRITE.toLowerCase()} <a href="/">Exit demo</a>`;
    document.querySelector("main").prepend(b);
  }
}

// Keep links inside the demo: /stats → /demo/stats, / → /demo/. Admin and sign-in links show a note instead.
function demoHref(h) {
  if (!h || !h.startsWith("/") || h.startsWith("/demo")) return null;
  if (h === "/" || h.startsWith("/?")) return "/demo/" + h.slice(1);
  if (h === "/stats" || h.startsWith("/stats?")) return "/demo" + h;
  return null;
}
const fixLinks = (root) => root.querySelectorAll?.("a[href]").forEach((a) => {
  if (a.id === "exitDemo" || a.closest("#demoBanner") || a.closest("#meta")) return;
  const to = demoHref(a.getAttribute("href"));
  if (to) a.setAttribute("href", to);
  else if (/^\/(admin|auth)/.test(a.getAttribute("href"))) a.dataset.demoBlocked = "1";
});
new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && fixLinks(n.parentNode ?? n)))).observe(document.documentElement, { childList: true, subtree: true });
document.addEventListener("click", (e) => {
  const a = e.target.closest?.("a[data-demo-blocked]");
  if (a) { e.preventDefault(); toast(DEMO_WRITE); }
}, true);
