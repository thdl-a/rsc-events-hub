// Browser: every admin tab and the player pages fit a phone screen (no sideways page scroll, no clipped controls).
import fs from "node:fs"; import crypto from "node:crypto"; import puppeteer from "puppeteer-core";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const v = Buffer.from(JSON.stringify({ discordId: "998000000000000001", username: "Tester", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url");
const tok = `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`;
const api = async (m, p, b) => (await fetch(B + p, { method: m, headers: { Cookie: "session=" + tok, Origin: B, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).json().catch(() => ({}));
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
// A live team event so the Run tab is at its busiest.
await api("POST", "/api/admin/tournament", { name: "Phone check", test: true });
await api("PUT", "/api/admin/tournament", { config: { teamSize: 3, signupType: "solo", startTime: new Date(Date.now() + 30 * 3600e3).toISOString(), signupClose: new Date(Date.now() + 29 * 3600e3).toISOString() } });
await api("POST", "/api/admin/tournament/status", { status: "signups_open" });
await api("POST", "/api/admin/test/players", { count: 24 });
await api("POST", "/api/admin/tournament/status", { status: "signups_closed" });
await api("POST", "/api/admin/tournament/status", { status: "team_review" });
const states = [["review", "/admin?tab=run"]];
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const pg = await br.newPage(); await pg.setViewport({ width: 375, height: 800, isMobile: true, hasTouch: true });
const errs = []; pg.on("pageerror", (e) => errs.push(e.message)); pg.on("dialog", (d) => d.dismiss());
await pg.setCookie({ name: "session", value: tok, domain: "localhost", path: "/" });
const overflow = () => pg.evaluate(() => {
  const w = document.documentElement.clientWidth; const bad = [];
  for (const el of document.querySelectorAll("main *, header *")) {
    if (el.closest(".scroll, .bracket, pre, details:not([open])")) continue; // wide tables and brackets scroll inside their own box
    const r = el.getBoundingClientRect(); if (r.width && r.right > w + 1 && getComputedStyle(el).position !== "fixed") bad.push(el.tagName + "." + el.className + " " + Math.round(r.right));
  }
  return { page: document.documentElement.scrollWidth - w, bad: bad.slice(0, 4) };
});
const go = async (path, label) => {
  await pg.goto(B + path, { waitUntil: "networkidle0" });
  const o = await overflow(); ok(o.page <= 1 && o.bad.length === 0, `${label}: fits a 375px screen`, o);
  if (OUT) await pg.screenshot({ path: `${OUT}/mobile-${label.replace(/\W+/g, "-")}.png`, fullPage: true });
};
await go("/admin", "admin run (team review)");
for (const [tab, name] of [["setup", "Setup"], ["season", "Season"], ["history", "History"], ["players", "Players"], ["team", "Team"], ["audit", "Audit log"]]) {
  await pg.goto(B + "/admin", { waitUntil: "networkidle0" });
  const clicked = await pg.evaluate((n) => { const b = [...document.querySelectorAll("nav button, .tabs button, [data-tab]")].find((x) => x.textContent.trim() === n); if (b) b.click(); return !!b; }, name);
  await new Promise((r) => setTimeout(r, 900));
  const o = await overflow(); ok(clicked && o.page <= 1 && o.bad.length === 0, `admin ${name} tab: fits a 375px screen`, { clicked, ...o });
  if (OUT) await pg.screenshot({ path: `${OUT}/mobile-${tab}.png`, fullPage: true });
}
await api("POST", "/api/admin/tournament/status", { status: "live", formats: Object.fromEntries((await api("GET", "/api/tournament")).brackets.map((b) => [b.id, "swiss"])) });
await go("/admin", "admin run (live swiss)");
await go("/", "home (staff, live)");
await go("/stats", "stats");
await go("/demo/", "demo home");
ok(errs.length === 0, "no page errors", errs);
await br.close();
await api("DELETE", "/api/admin/tournament", { confirmName: "Phone check" });
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
