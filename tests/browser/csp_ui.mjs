// Browser: the Content-Security-Policy blocks nothing the site needs, and the page can't be framed.
import fs from "node:fs"; import crypto from "node:crypto"; import puppeteer from "puppeteer-core";
const [ROOT] = process.argv.slice(2); process.chdir(ROOT);
const B = "http://localhost:8788";
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const v = Buffer.from(JSON.stringify({ discordId: "998000000000000001", username: "Tester", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url");
const tok = `${v}.${crypto.createHmac("sha256", secret).update(v).digest("base64url")}`;
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 400)}`); if (!c) fails++; };
const br = await puppeteer.launch({ executablePath: process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", headless: true });
for (const [path, signedIn] of [["/", false], ["/", true], ["/admin", true], ["/stats", true], ["/demo/", false], ["/demo/stats", false], ["/privacy", false]]) {
  const ctx = await br.createBrowserContext(); const pg = await ctx.newPage();
  const csp = [], errs = [];
  pg.on("console", (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) csp.push(m.text()); });
  pg.on("pageerror", (e) => errs.push(e.message));
  if (signedIn) await pg.setCookie({ name: "session", value: tok, domain: "localhost", path: "/" });
  await pg.goto(B + path, { waitUntil: "networkidle0" });
  const theme = await pg.evaluate(() => document.documentElement.getAttribute("data-theme"));
  ok(!csp.length && !errs.length && (theme === "dark" || theme === "light"), `${path}${signedIn ? " (signed in)" : ""}: no CSP violations, theme script ran`, { csp, errs, theme });
  await ctx.close();
}
// Framing is refused.
const pg = await br.newPage();
await pg.setContent(`<iframe id="f" src="${B}/admin"></iframe>`);
await new Promise((r) => setTimeout(r, 1500));
const framed = await pg.evaluate(() => { try { return !!document.getElementById("f").contentDocument?.body?.innerText; } catch { return false; } });
ok(!framed, "the site refuses to load inside a frame");
await br.close();
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
