import { readSession, readStateCookie, sessionCookie, stateCookie } from "../../src/session";
let f = 0; const ok = (c: boolean, m: string) => { console.log((c ? "PASS " : "FAIL ") + m); if (!c) f++; };
const req = (url: string, cookie: string) => new Request(url, { headers: { Cookie: cookie } });
(async () => {
  const set = await sessionCookie({ discordId: "1", username: "t" }, "k", true), pair = set.split(";")[0];
  ok(set.startsWith("__Host-session=") && /; Path=\/;/.test(set) && /; Secure/.test(set) && !/Domain/i.test(set), "HTTPS session cookie meets the __Host- rules");
  ok((await readSession(req("https://x.test/", pair), "k"))?.discordId === "1", "HTTPS: the prefixed cookie signs you in");
  ok((await readSession(req("https://x.test/", pair.replace("__Host-", "")), "k")) === null, "HTTPS: the same cookie without the prefix is ignored");
  const st = stateCookie("abc", true).split(";")[0];
  ok(st === "__Host-oauth_state=abc" && readStateCookie(req("https://x.test/", st)) === "abc" && readStateCookie(req("https://x.test/", "oauth_state=abc")) === null, "HTTPS: the sign-in state cookie too");
  const local = (await sessionCookie({ discordId: "1", username: "t" }, "k", false)).split(";")[0];
  ok(local.startsWith("session=") && (await readSession(req("http://localhost/", local), "k"))?.discordId === "1", "http (local dev): plain name");
  process.exit(f ? 1 : 0);
})();
