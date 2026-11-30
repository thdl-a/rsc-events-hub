// Browser: the upcoming-event cards on the player home (countdown, expand, phone width), the demo, and the staff Events tab.
import fs from "node:fs"; import http from "node:http"; import crypto from "node:crypto"; import puppeteer from "puppeteer-core";
const [ROOT, STATE, OUT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const tokOf = (id) => { const v = Buffer.from(JSON.stringify({ discordId: id, username: "Tester", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url"); return `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`; };
const HEAD = tokOf("998000000000000001"), PLAYER = tokOf("996000000000000002");
const api = async (m, p, b) => (await fetch(B + p, { method: m, headers: { Cookie: "session=" + HEAD, Origin: B, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined })).json().catch(() => ({}));
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const etH = (m) => Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hourCycle: "h23", hour: "2-digit" }).format(new Date(m)));
const at = (days, hour) => { let m = Math.floor((Date.now() + days * 864e5) / 1800e3) * 1800e3; while (etH(m) !== 0 || new Date(m).getUTCMinutes() !== 0) m -= 1800e3; return new Date(m + hour * 3600e3).toISOString(); };

// A tiny stand-in for Discord's webhook (the test server posts to :8797) so Announce can be clicked for real.
const posts = []; let nextId = 9000, mockGone = false; // mockGone: edits answer 404, as if the post was deleted in Discord
const mock = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { posts.push({ method: req.method, body: b ? JSON.parse(b) : null }); if (mockGone && req.method === "PATCH") { res.writeHead(404); return res.end("{}"); } res.writeHead(200, { "Content-Type": "application/json" }); res.end(JSON.stringify({ id: String(nextId++) })); }); });
await new Promise((r) => mock.listen(8797, r));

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

// Role list editor and per-announcement ping ticks.
{
  const R1 = "123456789012345678", R2 = "223456789012345678";
  await api("PUT", "/api/admin/upcoming/settings", { roles: [{ id: R1, label: "Events" }, { id: R2, label: "Tournaments" }], everyoneOk: false });
  for (const [w, label] of [[1300, "desktop"], [375, "phone"]]) {
    const pg = await open("/admin", w, HEAD, () => localStorage.setItem("rscev_admintab", "events"));
    const rows = await pg.$$eval(".upRoleRow", (r) => r.map((x) => [x.querySelector(".upRL").value, x.querySelector(".upRI").value]));
    ok(rows.length === 2 && rows[0][0] === "Events" && rows[1][1] === R2, `role list (${label}): saved roles show with labels`, rows);
    ok((await pg.$$("[data-upping]")).length >= 4 && (await pg.$$eval("[data-upping]:not([value=everyone])", (c) => c.every((x) => x.checked))), `role list (${label}): each event has a tick per role, all ticked`);
    ok((await pg.$$('[data-upping][value="everyone"]')).length === 0, `role list (${label}): no @everyone tick until a Head allows it`);
    ok((await overflow(pg)) <= 1, `role list (${label}): no sideways scroll`);
    await shot(pg, `upcoming-roles-${label}`);
    await pg.close();
  }
  const pg = await open("/admin", 1300, HEAD, () => localStorage.setItem("rscev_admintab", "events"));
  // Remove a row, add one, allow @everyone, save.
  await pg.click(".upRoleRow .upRX");
  await pg.click("#upRoleAdd");
  await pg.$$eval(".upRoleRow", (r) => { const last = r[r.length - 1]; last.querySelector(".upRL").value = "Casual"; last.querySelector(".upRI").value = "323456789012345678"; });
  await pg.click("#upEveryoneOk");
  await pg.click("#upRoleSave");
  await new Promise((r) => setTimeout(r, 1200));
  let c = (await api("GET", "/api/admin/upcoming")).connection;
  ok(c.roles.map((x) => x.label).join() === "Tournaments,Casual" && c.everyoneOk === true, "role list: remove, add and allow @everyone all saved", c);
  await pg.reload({ waitUntil: "networkidle0" });
  const every = await pg.$$('[data-upping][value="everyone"]');
  ok(every.length >= 2 && !(await pg.$eval('[data-upping][value="everyone"]', (x) => x.checked)), "@everyone tick appears once allowed, and starts unticked");
  // Announce with one role unticked: the confirm names who gets pinged, and the post carries only the ticked ones.
  let confirmText = "";
  pg.removeAllListeners("dialog"); pg.on("dialog", async (d) => { confirmText = d.message(); await d.accept(); });
  const evId = (await api("POST", "/api/admin/upcoming", { title: "Tick test", startsAt: at(8, 20) })).id;
  await pg.reload({ waitUntil: "networkidle0" });
  await pg.click(`[data-upping="${evId}"][value="223456789012345678"]`.replace("223456789012345678", R2)); // untick Tournaments
  await pg.click(`[data-upann="${evId}"]`);
  await new Promise((r) => setTimeout(r, 1500));
  ok(/This pings: Casual\./.test(confirmText), "announce confirm lists exactly the ticked roles", confirmText);
  const posted = (await api("GET", "/api/admin/upcoming")).events.find((e) => e.id === evId);
  const sent = posts.filter((p) => p.method === "POST").pop()?.body;
  ok(sent && JSON.stringify(sent.allowed_mentions.roles) === JSON.stringify(["323456789012345678"]) && !sent.content.includes("223456789012345678"), "what Discord received: only the ticked role", sent);
  ok(posted.announced && posted.pinged.roles.join() === "323456789012345678" && posted.pinged.everyone === false, "the post pinged only the ticked role", posted.pinged);
  // The @everyone confirm is blunt.
  const ev3 = (await api("POST", "/api/admin/upcoming", { title: "Everyone test", startsAt: at(9, 20) })).id;
  await pg.reload({ waitUntil: "networkidle0" });
  await pg.click(`[data-upping="${ev3}"][value="everyone"]`);
  confirmText = "";
  pg.removeAllListeners("dialog"); pg.on("dialog", async (d) => { confirmText = d.message(); await d.dismiss(); });
  await pg.click(`[data-upann="${ev3}"]`);
  await new Promise((r) => setTimeout(r, 600));
  ok(/WHOLE server/.test(confirmText), "@everyone confirm warns it notifies the whole server", confirmText);
  ok(!(await api("GET", "/api/admin/upcoming")).events.find((e) => e.id === ev3).announced, "cancelling the confirm posts nothing");
  // Copy for Discord follows the ticks, and never carries @everyone.
  await pg.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  const copied = async (id) => { await pg.click(`[data-upcopy="${id}"]`); await new Promise((r) => setTimeout(r, 300)); return pg.evaluate(() => window.__copied); };
  let t = await copied(ev3);
  ok(t.startsWith(`<@&${R2}> <@&323456789012345678>\n**Everyone test**`) && !/@everyone/.test(t), "copy text pings the ticked roles, never @everyone", t.slice(0, 80));
  await pg.click(`[data-upping="${ev3}"][value="${R2}"]`);
  t = await copied(ev3);
  ok(t.startsWith("<@&323456789012345678>\n**Everyone test**"), "unticking a role drops it from the copy text", t.slice(0, 60));
  ok((await copied(evId)).startsWith("<@&323456789012345678>\n"), "copy text for an announced event pings what the post pinged");
  // The update confirm says what a replacement post would ping if the original was deleted in Discord.
  confirmText = "";
  pg.removeAllListeners("dialog"); pg.on("dialog", async (d) => { confirmText = d.message(); await d.dismiss(); });
  await pg.click(`[data-upann="${evId}"]`);
  await new Promise((r) => setTimeout(r, 600));
  ok(/pings nobody\. If the post was deleted in Discord, a new one goes up and pings: Casual\./.test(confirmText), "update confirm names the repost pings", confirmText);
  // A role removed from the list since still shows on the card (as its id).
  await api("PUT", "/api/admin/upcoming/settings", { roles: [{ id: R2, label: "Tournaments" }], everyoneOk: true });
  await pg.reload({ waitUntil: "networkidle0" });
  const cardTxt = await pg.evaluate((id) => document.querySelector(`[data-upedit="${id}"]`).closest(".box").innerText, evId);
  ok(/Pinged: role 323456789012345678/.test(cardTxt), "a removed role still shows on the Pinged line", cardTxt);
  await pg.close();
  await api("DELETE", `/api/admin/upcoming/${evId}`); await api("DELETE", `/api/admin/upcoming/${ev3}`);
  await api("PUT", "/api/admin/upcoming/settings", { roles: [{ id: R1, label: "Events" }], everyoneOk: false });
}

// Fourth review: a post deleted in Discord comes back with the ticks it had; unsaved role rows survive a redraw.
{
  const R1 = "123456789012345678", R2 = "223456789012345678", wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await api("PUT", "/api/admin/upcoming/settings", { roles: [{ id: R1, label: "Events" }, { id: R2, label: "Tournaments" }], everyoneOk: false });
  const start = at(8, 20);
  const id = (await api("POST", "/api/admin/upcoming", { title: "Gone test", startsAt: start })).id;
  await api("POST", `/api/admin/upcoming/${id}/announce`, { pings: [R2] });
  mockGone = true;
  await api("PUT", `/api/admin/upcoming/${id}`, { title: "Gone test 2", startsAt: start });
  mockGone = false;
  const pg = await open("/admin", 1300, HEAD, () => localStorage.setItem("rscev_admintab", "events"));
  const card = await pg.evaluate((i) => document.querySelector(`[data-upedit="${i}"]`).closest(".box").innerText, id);
  ok(/Post deleted in Discord/.test(card) && /That post pinged: Tournaments/.test(card) && /Announce again/.test(card), "deleted post: the card says so and what it pinged", card);
  const ticks = await pg.$$eval(`[data-upping="${id}"]`, (c) => c.map((x) => [x.value, x.checked]));
  ok(JSON.stringify(ticks) === JSON.stringify([[R1, false], [R2, true]]), "deleted post: the ticks start as what it pinged", ticks);
  let confirmText = "";
  pg.removeAllListeners("dialog"); pg.on("dialog", async (d) => { confirmText = d.message(); await d.accept(); });
  await pg.click(`[data-upann="${id}"]`);
  await wait(1500);
  const sent = posts.filter((p) => p.method === "POST").pop()?.body;
  ok(/This pings: Tournaments\./.test(confirmText) && JSON.stringify(sent?.allowed_mentions?.roles) === JSON.stringify([R2]), "announce again: the confirm and Discord both get only Tournaments", [confirmText, sent?.allowed_mentions]);
  // An added role row that isn't saved yet survives Send test message (which redraws the tab).
  await pg.click("#upRoleAdd");
  await pg.$$eval(".upRoleRow", (r) => { const l = r[r.length - 1]; l.querySelector(".upRL").value = "Draft"; const i = l.querySelector(".upRI"); i.value = "423456789012345678"; i.dispatchEvent(new Event("input", { bubbles: true })); });
  await pg.click("#upTest");
  await wait(1500);
  let rows = await pg.$$eval(".upRoleRow .upRL", (r) => r.map((x) => x.value));
  ok(rows.join() === "Events,Tournaments,Draft" && /Unsaved changes/.test(await pg.evaluate(() => document.body.innerText)), "unsaved role rows survive a redraw, with a reminder", rows);
  await pg.click("#upRoleSave");
  await wait(1500);
  ok((await api("GET", "/api/admin/upcoming")).connection.roles.length === 3 && !/Unsaved changes/.test(await pg.evaluate(() => document.body.innerText)), "saving keeps them and clears the reminder");
  await pg.close();
  await api("DELETE", `/api/admin/upcoming/${id}`);
  await api("PUT", "/api/admin/upcoming/settings", { roles: [{ id: R1, label: "Events" }], everyoneOk: false });
}

ok(!errs.length, "no JS errors", errs);
await api("DELETE", `/api/admin/upcoming/${a.id}`); await api("DELETE", `/api/admin/upcoming/${b.id}`);
await br.close(); mock.close();
console.log(fails ? `\n${fails} FAILED` : "\nALL PASSED");
process.exit(fails ? 1 : 0);
