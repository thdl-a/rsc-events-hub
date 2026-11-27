// Per-IP rate limiting: a burst gets 429s, normal use and the localhost default don't.
const B = "http://localhost:8788";
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 300)}`); if (!c) fails++; };
const hit = (path, h = {}) => fetch(B + path, { headers: h, redirect: "manual" }).then((r) => r.status);

// Localhost is exempt by default (the suites make hundreds of calls).
const plain = []; for (let i = 0; i < 150; i++) plain.push(await hit("/api/tournament"));
ok(plain.every((s) => s === 200), "localhost: 150 quick calls, none limited");

// With the test header the real limits apply: 120 per minute for the API.
const T = { "X-Test-Rate-Limit": "1" };
const burst = []; for (let i = 0; i < 150; i++) burst.push(await hit("/api/tournament", T));
const okN = burst.filter((s) => s === 200).length, limited = burst.filter((s) => s === 429).length;
ok(okN >= 100 && okN <= 125 && limited >= 25, `API burst: ${okN} allowed, ${limited} limited (limit 120/min)`, { okN, limited });
const r = await fetch(B + "/api/tournament", { headers: T });
ok(r.status === 429 && r.headers.get("retry-after") === "60" && /Too many requests/.test((await r.json()).error), "limited response: 429, Retry-After, readable message");
ok((await hit("/api/tournament")) === 200, "calls without the test header are still unaffected");
ok((await hit("/index.html", T)) === 200 || (await hit("/", T)) === 200, "static pages are never limited");

// Sign-in has its own, smaller limit (20/min).
const auth = []; for (let i = 0; i < 30; i++) auth.push(await hit("/auth/login", T));
ok(auth.filter((s) => s === 302).length >= 15 && auth.filter((s) => s === 302).length <= 22 && auth.some((s) => s === 429), "sign-in: about 20 allowed, then limited", auth.join(","));
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
