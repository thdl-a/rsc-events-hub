// Mock Discord API for the server-check tests. Token = the OAuth code, which encodes the user:
//   "<discordId>|<membership: member|not|error|bad404>|<scope>|<name>"
import http from "node:http";
const GUILD = process.env.GUILD;
const parse = (tok) => { const [id, mem, scope, name] = decodeURIComponent(tok).split("|"); return { id, mem, scope, name }; };
http.createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(JSON.stringify(body)); };
  let body = ""; for await (const c of req) body += c;
  const url = new URL(req.url, "http://x");
  if (req.method === "POST" && url.pathname === "/api/oauth2/token") {
    const code = new URLSearchParams(body).get("code");
    if (code === "badcode") return send(400, { error: "invalid_grant" });
    return send(200, { access_token: encodeURIComponent(code), token_type: "Bearer", scope: parse(code).scope });
  }
  const tok = (req.headers.authorization ?? "").replace("Bearer ", "");
  const u = parse(tok);
  if (url.pathname === "/api/users/@me") return send(200, { id: u.id, username: u.name || "user" + u.id.slice(-3), global_name: null });
  const m = url.pathname.match(/^\/api\/v10\/users\/@me\/guilds\/(\d+)\/member$/);
  if (m) {
    if (u.mem === "error") return send(500, { message: "oops" });
    if (u.mem === "slow") { await new Promise((r) => setTimeout(r, 7000)); return send(200, {}); }
    if (u.mem === "bad404") return send(404, { message: "404: Not Found", code: 0 });
    if (m[1] !== (u.mem === "member" || u.mem === "not" ? GUILD : "") && u.mem === "member" && m[1] !== GUILD) return send(404, { message: "Unknown Guild", code: 10004 });
    if (u.mem === "member" && m[1] === GUILD) return send(200, { user: { id: u.id }, roles: [] });
    return send(404, { message: "Unknown Guild", code: 10004 });
  }
  send(404, { message: "nope" });
}).listen(8799, () => console.log("mock on 8799"));
