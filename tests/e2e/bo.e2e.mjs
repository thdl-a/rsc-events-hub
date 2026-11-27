import fs from "node:fs"; import crypto from "node:crypto";
process.chdir(process.argv[2]);
const B = "http://localhost:8788";
const secret = fs.readFileSync(".dev.vars", "utf8").match(/^SESSION_SECRET=(.+)$/m)[1].trim();
const v0 = Buffer.from(JSON.stringify({ discordId: "998000000000000001", username: "t", exp: Math.floor(Date.now() / 1000) + 3000 })).toString("base64url");
const A = `session=${v0}.${crypto.createHmac("sha256", secret).update(v0).digest("base64url")}`;
const api = async (m, p, b) => { const r = await fetch(B + p, { method: m, headers: { Cookie: A, Origin: B, "Content-Type": "application/json" }, body: b ? JSON.stringify(b) : undefined }); return { ...(await r.json().catch(() => ({}))), http: r.status }; };
let fails = 0; const ok = (c, m, x = "") => { console.log(`${c ? "PASS" : "FAIL"} ${m}${c ? "" : " " + JSON.stringify(x).slice(0, 300)}`); if (!c) fails++; };
await api("DELETE", "/api/admin/tournament"); await api("POST", "/api/admin/tournament", { name: "Bo", test: true });
const put = (bestOf) => api("PUT", "/api/admin/tournament", { config: { bestOf: { default: 3, semis: 5, final: 7, swiss: 5, ...bestOf } } });
for (const k of ["default", "swiss"]) {
  for (const v of [1, 3, 5]) ok((await put({ [k]: v })).http === 200, `${k}: Bo${v} accepted`);
  const r = await put({ [k]: 7 }); const t = await api("GET", "/api/tournament");
  ok(r.http === 200 && t.config.bestOf[k] === 5, `${k}: an old Bo7 becomes Bo5`, [r.http, t.config.bestOf[k]]);
  ok((await put({ [k]: 2 })).http === 400, `${k}: Bo2 refused`);
}
for (const k of ["semis", "final"]) for (const v of [1, 3, 5, 7]) { ok((await put({ [k]: v })).http === 200, `${k}: Bo${v} accepted`); }
await api("DELETE", "/api/admin/tournament"); await api("POST", "/api/admin/tournament", { name: "Defaults" });
const d = (await api("GET", "/api/tournament")).config;
ok(d.bestOf.default === 5 && d.bestOf.semis === 5 && d.bestOf.final === 7 && d.bestOf.swiss === 3 && d.groupSeries === "fixed3", "new events default to Bo5 / Bo5 / Bo7, Swiss Bo3, groups fixed 3", [d.bestOf, d.groupSeries]);
for (const g of ["fixed3", "bo3", "bo5"]) { await api("PUT", "/api/admin/tournament", { config: { groupSeries: g } }); ok((await api("GET", "/api/tournament")).config.groupSeries === g, "group series can be set to " + g); }
await api("PUT", "/api/admin/tournament", { config: { groupSeries: "bo7" } }); ok((await api("GET", "/api/tournament")).config.groupSeries === "fixed3", "an unknown group series falls back to fixed 3");
await api("DELETE", "/api/admin/tournament");
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
