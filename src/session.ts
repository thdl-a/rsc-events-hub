// Signed, HTTP-only cookie sessions (HMAC-SHA256). No server-side session store.

export interface Session {
  discordId: string;
  username: string;
  exp: number; // unix seconds
  /** Server-membership check: the server ID it was checked against, and whether they're a member. Absent = not checked. */
  g?: string;
  m?: boolean;
}

const enc = new TextEncoder();
const SESSION_COOKIE = "session";
const STATE_COOKIE = "oauth_state";
const SESSION_TTL = 60 * 60 * 24 * 7;

function b64url(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function unb64url(s: string): Uint8Array {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
}

async function sign(value: string, secret: string): Promise<string> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), enc.encode(value));
  return `${value}.${b64url(sig)}`;
}

async function unsign(token: string, secret: string): Promise<string | null> {
  const i = token.lastIndexOf(".");
  if (i < 0) return null;
  const value = token.slice(0, i);
  let sig: Uint8Array;
  try {
    sig = unb64url(token.slice(i + 1));
  } catch {
    return null;
  }
  const ok = await crypto.subtle.verify("HMAC", await hmacKey(secret), sig, enc.encode(value));
  return ok ? value : null;
}

export function getCookie(req: Request, name: string): string | null {
  const header = req.headers.get("Cookie") ?? "";
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return v.join("=");
  }
  return null;
}

/** On HTTPS the names carry the __Host- prefix: browsers then refuse a cookie of that name set by another site on the same domain. */
const cookieName = (name: string, secure: boolean) => (secure ? "__Host-" : "") + name;
const isSecure = (req: Request) => new URL(req.url).protocol === "https:";

function cookie(name: string, value: string, maxAge: number, secure: boolean): string {
  return `${cookieName(name, secure)}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

export async function readSession(req: Request, secret: string): Promise<Session | null> {
  const token = getCookie(req, cookieName(SESSION_COOKIE, isSecure(req)));
  if (!token) return null;
  const value = await unsign(token, secret);
  if (!value) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(unb64url(value))) as Session;
    return s.exp > Date.now() / 1000 ? s : null;
  } catch {
    return null;
  }
}

export async function sessionCookie(s: Omit<Session, "exp">, secret: string, secure: boolean): Promise<string> {
  const payload: Session = { ...s, exp: Math.floor(Date.now() / 1000) + SESSION_TTL };
  const token = await sign(b64url(enc.encode(JSON.stringify(payload))), secret);
  return cookie(SESSION_COOKIE, token, SESSION_TTL, secure);
}

export const clearSessionCookie = (secure: boolean) => cookie(SESSION_COOKIE, "", 0, secure);

export function stateCookie(state: string, secure: boolean): string {
  return cookie(STATE_COOKIE, state, 600, secure);
}
export const clearStateCookie = (secure: boolean) => cookie(STATE_COOKIE, "", 0, secure);
export const readStateCookie = (req: Request) => getCookie(req, cookieName(STATE_COOKIE, isSecure(req)));
