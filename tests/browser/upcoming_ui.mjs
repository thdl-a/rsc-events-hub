// Browser: the upcoming-event cards on the player home (countdown, expand, phone width), the demo, and the staff Events tab.
import fs from "node:fs"; import crypto from "node:crypto"; import puppeteer from "puppeteer-core";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const tokOf = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "Tester", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const HEAD = tokOf("998000000000000001"), PLAYER = tokOf("996000000000000002");
const api = async (m, p, b) => (await fetch(B + p, { method: m, headers: { Cookie: "session=" + HEAD, Origin: B, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).json().catch(() => ({}));
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const etH = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
const at = (days, hour) => { let m = Math.floor((Date.now() + days * 864e5) / 1800e3) * 1800e3; while (etH(m) !== 0 || new Date(m).getUTCMinutes() !== 0) m -= 1800e3; return new Date(m + hour * 3600e3).toISOString(); };

await api("DELETE", "/api/admin/tournament"); // no tournament, so the upcoming card takes the empty-state slot
const a = await api("POST", "/api/admin/upcoming", { title: "Friday Cup", summary: "3v3 single elimination, all tiers.", details: "Sign up solo and get a balanced team.\nBest of 5, best of 7 in the final.", startsAt: at(3, 20), signupsOpenAt: at(1, 18), signupCloseAt: at(3, 19), announcementUrl: "https://discord.com/channels/111111111111111111/222222222222222222/333333333333333333" });
const b = await api("POST", "/api/admin/upcoming", { title: "Sunday Open", summary: "2v2, all tiers.", details: "", startsAt: at(5, 21), signupCloseAt: at(5, 20) });
ok(a.ok && b.ok, "two upcoming events created", [a, b]);

const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
const errs = [];
const open = async (path, w, cookie = PLAYER, pre) => {
  const pg = await br.newPage(); await pg.setViewport({ width: w, height: 900, isMobile: w < 600 });
  pg.on("pageerror", (e) => errs.push(path + ": " + e.message)); pg.on("dialog", (d) => d.dismiss());
  if (pre) await pg.evaluateOnNewDocument(pre);
  if (cookie) await pg.setCookie({ name: "session", value: cookie, domain: "localhost", path: "/" });
  await pg.goto(B + path, { waitUntil: "networkidle0" });
  return pg;
};
const overflow = (pg) => pg.evaluate(() => { const w = document.documentElement.clientWidth; return document.documentElement.scrollWidth - w; });
const shot = (pg, name) => OUT && pg.screenshot({ path: `${OUT}/${name}.png`, fullPage: true });

// ----- player home -----
for (const [w, label] of [[1300, "desktop"], [375, "phone"]]) {
  const pg = await open("/", w);
  const txt = await pg.evaluate(() => document.body.innerText);
  ok(/Upcoming events/.test(txt) && /Friday Cup/.test(txt) && /Sunday Open/.test(txt), `home (${label}): both events listed`, txt.slice(0, 300));
  ok(!/Nothing scheduled right now/.test(txt), `home (${label}): the empty-state card gives way to the events`);
  const cds = await pg.$$eval("[data-cd]", (els) => els.map((e) => e.textContent));
  ok(cds.length === 2 && cds.every((c) => /^in \d+d \d+h$/.test(c)), `home (${label}): countdowns show days and hours`, cds);
  ok(!/Best of 5, best of 7/.test(await pg.$eval("details.upc", (d) => d.innerText).catch(() => "")) || (await pg.$eval("details.upc", (d) => d.open)), `home (${label}): details start collapsed`);
  await pg.click("details.upc summary");
  const opened = await pg.$eval("details.upc", (d) => d.innerText);
  ok(/Best of 5, best of 7 in the final/.test(opened) && /Signups close/.test(opened) && /Discussion in Discord/.test(opened), `home (${label}): opening a card shows details, times and the Discord link`, opened);
  const href = await pg.$eval("details.upc a.btn", (a) => a.href);
  ok(href.startsWith("https://discord.com/channels/"), `home (${label}): link goes to Discord`, href);
  ok((await overflow(pg)) <= 1, `home (${label}): no sideways scroll`);
  await shot(pg, `upcoming-home-${label}`);
  if (w === 1300) { // the countdown ticks without a reload
    const before = await pg.$eval("[data-cd]", (e) => e.textContent);
    await pg.evaluate(() => { document.querySelector("[data-cd]").dataset.cd = new Date(Date.now() + 65e3).toISOString(); });
    await new Promise((r) => setTimeout(r, 1500));
    const after = await pg.$eval("[data-cd]", (e) => e.textContent);
    ok(/^in 1m \d\ds$/.test(after) && after !== before, "countdown updates every second", { before, after });
  }
  await pg.close();
}

// ----- demo -----
{
  const pg = await open("/demo/", 1300, null);
  const txt = await pg.evaluate(() => document.body.innerText);
  ok(/Demo Friday Cup/.test(txt) && (await pg.$$("[data-cd]")).length === 1, "demo: shows its made-up upcoming event");
  await pg.close();
}

// ----- staff Events tab -----
for (const [w, label] of [[1300, "desktop"], [375, "phone"]]) {
  const pg = await open("/admin", w, HEAD, () => localStorage.setItem("rscev_admintab", "events"));
  const txt = await pg.evaluate(() => document.body.innerText);
  ok(/Discord announcements/.test(txt) && /New upcoming event/.test(txt) && /Connected/.test(txt), `staff Events tab (${label}): connection box and form`, txt.slice(0, 300));
  ok(/Friday Cup/.test(txt) && /Sunday Open/.test(txt) && (await pg.$$("[data-upann]")).length === 2 && (await pg.$$("[data-upcopy]")).length === 2 && (await pg.$$("[data-upstart]")).length === 2, `staff Events tab (${label}): announce, copy and start buttons per event`);
  ok((await overflow(pg)) <= 1, `staff Events tab (${label}): no sideways scroll`);
  await shot(pg, `upcoming-admin-${label}`);
  await pg.close();
}
// Edit loads the event into the form.
{
  const pg = await open("/admin", 1300, HEAD, () => localStorage.setItem("rscev_admintab", "events"));
  await pg.click("[data-upedit]");
  await new Promise((r) => setTimeout(r, 800));
  const v = await pg.$eval("#upTitle", (i) => i.value);
  ok(v === "Sunday Open" || v === "Friday Cup", "edit fills the form with the event", v);
  ok((await pg.$eval("#upSave", (b) => b.textContent)) === "Save changes", "edit: button says Save changes");
  await pg.close();
}

// A signup-close time of 11:45 PM shows in the edit form (it used to come up blank).
{
  const late = await api("POST", "/api/admin/upcoming", { title: "Late close", startsAt: at(7, 13), signupCloseAt: at(6, 23.75) });
  const pg = await open("/admin", 1300, HEAD, () => localStorage.setItem("rscev_admintab", "events"));
  ok(late.ok, "event with an 11:45 PM signup close created", late);
  await pg.click(`[data-upedit="${late.id}"]`);
  await new Promise((r) => setTimeout(r, 800));
  const t = await pg.$eval("#upCloseT", (sel) => ({ v: sel.value, label: sel.selectedOptions[0]?.textContent }));
  ok(t.v === "23:45" && t.label === "11:45 PM", "edit form shows a signups-close time of 11:45 PM", t);
  await pg.close();
  await api("DELETE", `/api/admin/upcoming/${late.id}`);
}

// Saving other fields keeps a time that isn't on the 15-minute menu (it used to be rounded silently).
{
  const odd = new Date(Date.parse(at(6, 20)) + 7 * 60e3).toISOString(); // 8:07 PM ET
  const ev2 = await api("POST", "/api/admin/upcoming", { title: "Odd time", startsAt: odd });
  const pg = await open("/admin", 1300, HEAD, () => localStorage.setItem("rscev_admintab", "events"));
  await pg.click(`[data-upedit="${ev2.id}"]`);
  await new Promise((r) => setTimeout(r, 800));
  await pg.$eval("#upSummary", (i) => (i.value = "Edited summary"));
  await pg.click("#upSave");
  await new Promise((r) => setTimeout(r, 1200));
  const saved = (await api("GET", "/api/admin/upcoming")).events.find((e) => e.id === ev2.id);
  ok(saved.summary === "Edited summary" && saved.startsAt === odd, "edit: saving another field keeps an 8:07 PM start exactly", saved);
  await pg.close();
  await api("DELETE", `/api/admin/upcoming/${ev2.id}`);
}

ok(!errs.length, "no JS errors", errs);
await api("DELETE", `/api/admin/upcoming/${a.id}`); await api("DELETE", `/api/admin/upcoming/${b.id}`);
await br.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
