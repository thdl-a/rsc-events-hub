# RSC Events site: Admin and developer guide for moving it into the main RSC website

**Audience:** the primary RSC site developer, and any Admin who works with them.
**Status of the site:** built as a beta and trial for one season. It runs as a single Cloudflare Worker with a D1 (SQLite) database. This guide says how it works from an Admin's point of view, what has been checked for security, what is known about load, and what should change before it becomes part of the main site.
**Placeholders:** `<WORKER_URL>` is the site address. No real IDs, secrets or player data appear here. Details marked **Measured** were tested on this code; details marked **Estimated** were worked out from limits and have not been load-tested; **Not done** means the work does not exist yet.

---

## 1. What the site does

Players sign in with Discord, link their RSC account, sign up for events, get placed on teams, play brackets, and report results. Staff set events up and run them. After an event, results feed seasons, points, a leaderboard and player stats.

| Area | What it does |
| :- | :- |
| Home (`/`) | Sign-in, the player's event, upcoming events with countdowns, last-event recap, season card |
| Admin (`/admin`) | Everything staff do (section 3) |
| Stats (`/stats`) | Public history: events, players, leaderboard, Hall of Fame |
| Demo (`/demo`) | Fake data, nothing saved, no sign-in |

**Event formats:** single elimination, double elimination, Swiss, and groups. Events can be split into brackets by tier or division, with an MMR cap and a tier limit. Team sizes and sign-up types (solo or premade) are set per event.

**Data the site reads from outside:** one Google Sheet (the Contracts sheet with MMS and Contracts tabs) for player names, MMR, tier and season. A copy is kept in D1 (`sheet_cache`, migration 0024); requests read the copy and never wait on Google, and one request re-reads Google in the background about every 10 minutes, rewriting the copy only when the sheet changed. If Google is down, the last copy stays in use.

## 2. How it is built

| Part | Detail |
| :- | :- |
| Runtime | One Cloudflare Worker (`src/index.ts`), TypeScript, no framework |
| Database | Cloudflare D1, 25 migrations in `migrations/` (applied in order; the latest is `0025_event_approval.sql`) |
| Front end | Plain HTML, CSS and JavaScript in `public/`, served as static assets. No build step, no framework, no external scripts or fonts |
| Sign-in | Discord OAuth2 (`identify` plus `guilds.members.read`). The site is only usable by members of the RSC Discord server |
| Sessions | Signed cookie (HMAC-SHA256), HTTP-only, SameSite=Lax, Secure, 7 days. No server-side session store |
| Routing | `/api/*` and `/auth/*` run the Worker first; everything else is a static file |
| Size | About 4,800 lines of server code; 43+ automated test suites |

**Source map (`src/`):** `index.ts` (entry, sign-in, public routes, rate limit), `admin.ts` (every staff route, roles, audit log), `guild.ts` (Discord server check, maintenance, staff pausing), `session.ts` (cookies), `tournament.ts` (event lifecycle and the player view), `bracket.ts`, `series.ts` (results, disputes, lobbies), `review.ts` and `placement.ts` and `balance.ts` and `split.ts` (team building), `subs.ts`, `history.ts` (seasons, points, stats), `upcoming.ts` (upcoming events and Discord announcements), `testmode.ts` (test events), `sheets.ts` (Contracts sheet), `names.ts` (team name filter), `xlsx.ts` (results export).

**Main tables:** `admins` (staff and roles), `links` (Discord to RSC ID), `tournament` (the one live event), `teams`, `team_members`, `signups`, `brackets`, `series`, `reports`, `lobbies`, `upcoming_events`, archived history (`events`, `entries`, `results`, `seasons`, `points_config`), `mmr_overrides`, `audit_log`, `presence`, `settings`.

**One important design limit:** the live engine runs **one event at a time**. The `tournament` table has `CHECK (id = 1)`. Several tiers can run as separate brackets inside that one event, but two unrelated events cannot run at once. Anything that needs parallel events needs a schema change.

## 3. How the site works for an Admin

### 3.1 Roles

| Role | Purpose | Can do |
| :- | :- | :- |
| **Admin** | Owns the site | Everything below, plus maintenance mode, Contracts sheet, tier order, adding or changing Heads and Admins, clearing the audit log |
| **Events Committee Head** | Runs the events program | All of event work, seasons and points and archived events (audited), MMR overrides, identity links, Discord announcement settings, committee members, read the audit log, see who is online by name |
| **Events Committee Member** | Hosts events | Set up, run and report events, test events, clear a finished event; cannot score or roster their own series or team; events they create need a Head's or an Admin's approval before the bracket can start |

Rules enforced by the server: nobody changes their own role or removes themselves; protected accounts cannot be demoted or removed; the last active Admin cannot be demoted, removed or paused (checked inside the database write, so two simultaneous requests cannot both succeed); a Head cannot touch a Head or an Admin. New admin routes are **Head-or-Admin by default** and members only reach routes on an explicit allowlist (`MEMBER_OK` in `src/admin.ts`); Admin-only routes are listed in `ADMIN_ONLY`.

An event created by a Member needs approval from a Head or an Admin before its bracket can start (their own Start also approves it). The approval is for the exact version they saw, is cancelled when the member changes the name or settings, and is recorded in the audit log. Heads' and Admins' events and test events need none.

Staff who sign in while not in the RSC Discord are **paused** (not deleted) and recorded in the audit log; protected staff and the last active Admin are never paused.

### 3.2 Admin tabs

| Tab | Who | Purpose |
| :- | :- | :- |
| Run | all staff | Run the live event: status, teams, series results, disputes, lobbies, substitutes |
| Setup | all staff | Event settings: sign-up type, team size, MMR cap, tiers, brackets, dates, test mode |
| Events | all staff | Upcoming events, Discord announcements (Head and Admin also set roles to ping) |
| History | all staff (edit: Head, Admin) | Seasons, leaderboard points, archived events |
| Players | Head, Admin | MMR overrides, manual Discord to RSC links |
| Team | all staff (edit: Head for members, Admin for all) | Staff list and roles, server-membership status |
| Admin | Admin only | Maintenance mode, Contracts sheet, tier order, divisions |
| Audit log | Head, Admin (clear: Admin) | Record of every change |

### 3.3 Event lifecycle

`draft` then `signups_open`, `signups_closed`, `team_review`, `live`, `complete` (then archived into history). Going back from `live` to team review deletes the bracket, results and lobbies. A finished event can be reopened (Head or Admin, by typing the event name), which deletes its results and history. Test events (`config.test`) are visible to staff only and are labelled `[TEST]` in the audit log.

### 3.4 Things Admins routinely do

- **Start of season:** set the Contracts sheet, set the tier order, add a season and make it current, check points.
- **Before each event:** add the upcoming event, announce it, start it (this prefills the setup), open signups.
- **During:** review teams, go live, enter or fix results, resolve disputes, handle subs.
- **Updating the site:** back up, turn on maintenance mode, migrate, deploy, smoke test, turn maintenance off (`docs/deploy.md`).
- **Lobbies:** each open series gets an in-game room (`RSC100` up) and a 4-digit password, visible only to staff and the two teams.

Other guides: `docs/admin-guide.md` (step by step, per tab), `docs/events-committee-guide.md` (running an event), `docs/deploy.md` (deploy and rollback), `docs/handover.md` (accounts and secrets).

## 4. Security

### 4.1 Controls in place

| Area | Control | Where |
| :- | :- | :- |
| Sign-in | Discord OAuth2 with a random `state` cookie checked on return; `prompt=none` once approved | `src/index.ts` |
| Membership | Only members of the RSC Discord get a usable session; Discord being down never counts as "not a member" | `src/guild.ts`, `src/index.ts` |
| Sessions | HMAC-SHA256 signed cookie, HTTP-only, SameSite=Lax, Secure with the `__Host-` name prefix on HTTPS, 7-day expiry | `src/session.ts` |
| Roles | Checked on every admin request against the database, so a demotion or removal takes effect at once even with a valid cookie | `src/admin.ts` |
| CSRF | Every non-GET request must carry an `Origin` equal to the site's own | `handleApi` |
| Rate limits | Per IP: 120 requests per minute on `/api/*`, 20 per minute on `/auth/*` (Cloudflare Workers rate limiting) | `wrangler.toml`, `rateLimited()` |
| Headers | Content-Security-Policy (no external sources, one inline-script hash), `X-Frame-Options: DENY`, `frame-ancestors 'none'`, HSTS (1 year), `nosniff`, referrer and permissions policies | `public/_headers` |
| Injection | All SQL uses bound parameters or constants; output is escaped in the pages | reviewed in code review |
| Secrets | Cloudflare secrets; never in the repository. A test-only Discord URL override is honoured only on `localhost` | `Env`, `handleAuth` |
| Privacy | Lobbies, dispute notes and staff-only data are filtered on the server for everyone but staff and the teams concerned; tested against every API | `series.ts`, `tournament.ts` |
| Audit | Every staff change is written to `audit_log` with who, role, action and detail; denied actions are not logged | `handleAdmin` |
| Safety nets | Maintenance mode (page toggle or `MAINTENANCE=1` at deploy), staff pausing, protected accounts, `scripts/backup.sh` |  |
| Review | Code reviews of the lobby and roles changes; role matrix tested for all three roles (72 checks) | `tests/e2e/staff_roles.e2e.mjs` |

### 4.2 Gaps and checklist for the migration

The list of known gaps and the pre-launch security checklist are not kept in this public repository. They are in the shared summary document and the full private copy held by the Admins. Ask an Admin for access.

## 5. Server load and capacity

### 5.1 What was measured

**Measured (local server with a request counter, counting each `db.batch()` once):** the Free-plan limit that mattered during development is D1's **50 queries per request**.

| Request | D1 queries |
| :- | :- |
| Go live (any tier count) | 22 |
| Player or staff page load at go-live, 8 or 16 teams, 3 to 9 tiers | 18 to 40 (peak 40: staff, 9 tiers of Swiss or groups) |
| Editing a group result, 16 teams | 41 |
| Auto-play a chunk (2 series), Swiss or groups included | up to 35 |
| Finishing and archiving an event | 30 |

Each extra tier adds 1 query (single or double elimination) or 2 (Swiss or groups). Lobbies add at most 2 queries to a page load. The player home page adds 1 to 2 queries for the Discord server check. Measurements are in `PROGRESS.md` (section "Free plan check").

**Not measured:** CPU time per request, real latency from Cloudflare, and behaviour with hundreds of simultaneous players. Everything below is an estimate.

### 5.2 Estimated traffic

Pages refresh themselves while visible: every 30 seconds on the home page and every 60 seconds on the player and Admin pages (`autoRefresh` in `public/common.js`), and only while the tab is open and visible.

| Scenario | Estimate |
| :- | :- |
| 100 players on the home page for a 3-hour event | about 100 x 6 requests per minute x 180 minutes = 108,000 requests (more than one Free day at 100,000) |
| Same, 50 players | about 54,000 requests |
| Staff (10 people on the Admin page, 10 requests per refresh) | about 6,000 per hour |

The Free plan allows 100,000 Worker requests per day, so a busy event night on the Free plan can run out. **Estimated**, not tested.

### 5.3 Limits to plan against

These are Cloudflare's published limits at the time of writing; confirm them on Cloudflare's pages for the plan you will use.

| Limit | Free | Paid (Workers Paid) | Effect here |
| :- | :- | :- | :- |
| Worker requests | 100,000 per day | Millions included | The main risk on a busy night (above) |
| CPU time per request | 10 ms | 30 s default | Bracket generation and balancing do real work; never measured against 10 ms |
| D1 queries per request | 50 | 1,000 | The tier-split design was tuned to fit 50 (peak 41 measured) |
| D1 bound parameters per statement | 100 | 100 | Already handled (lists are chunked) |
| D1 rows read and written per day | Daily caps | Higher caps | Not measured |
| D1 database size | 500 MB (Free) | Larger | The site's data is a few MB per season |
| Subrequests (outgoing fetches) | 50 per request | 1,000 | Sign-in makes 3; announcements 1; sheet reads 1 to 2 |

**Recommendation:** use the **Workers Paid plan** for the main site. It removes the 50-query cap, the 100,000 requests per day cap and the 10 ms CPU cap, which would otherwise decide how many tiers and players an event can have.

### 5.4 Known efficiency points

- The player and Admin pages poll; replace polling with a short-lived cache or push (Durable Objects, Server-Sent Events) if event nights reach hundreds of people.
- Public reads such as `/api/stats/*` and `/api/upcoming` are not cached at the edge. Adding Cloudflare Cache for these would cut most read load.
- The Contracts sheet is copied into D1 and read from there (each Worker instance keeps it in memory and checks for a newer copy once a minute). Google is read in the background, at most once every 10 minutes for the whole site. The MMS tab is large (about 16,000 rows, 850 KB), so before this change every new Worker instance downloaded it, adding up to a second to the first request it served.
- Every API answer carries a `Server-Timing` header (total time, number of D1 queries and time in them). Open the browser's Network tab, pick a request, then Timing, to see it.
- The Admin page reuses data it loaded in the last 30 seconds when switching tabs, and fetches only the new tab's own data. Actions, Refresh and auto-refresh reload everything; during an event the Run tab always refetches the bracket.
- `presence` (who is online) writes one row per signed-in request to the database. Move this to a cache or Durable Object if traffic grows.
- Lobbies and brackets are created lazily on first view; the many-simultaneous-first-loads case was tested (one lobby per series, no gaps).

### 5.5 Load test to run before launch (Not done)

1. Seed a test event with realistic numbers (for example 9 tiers of 16 teams, 3v3 = 432 players).
2. Use a load tool (k6, for example) with signed test sessions: ramp 50, 150, then 300 simulated players polling `/api/tournament` and `/api/me`, plus 10 staff loading the Run tab, for 30 minutes each.
3. Record: requests per second, p50 and p95 latency, error rate (429, 5xx), D1 queries per request and rows read per day, and Worker CPU time (Cloudflare dashboard).
4. Repeat while auto-playing a whole bracket and while many players report results at once.
5. Pass criteria to agree up front, for example p95 under 1 second, error rate under 0.5 percent, no D1 limit errors.

## 6. Moving it into the main RSC website

### 6.1 Options

| Option | What it means | Good for |
| :- | :- | :- |
| **A. Keep it separate, link to it** | Leave it as its own Worker on an RSC subdomain (for example `events.rsc...`). The main site links to it and, ideally, shares sign-in | Lowest risk and effort; the safest for the next season |
| **B. Embed the API, replace the front end** | Keep the Worker and database as the events service; the main site builds its own pages against `/api/*` | Matching the main site's look; keeps the tested engine |
| **C. Port the engine into the main stack** | Move `bracket.ts`, `series.ts`, `placement.ts` and friends into the main codebase and its database | Only if the main site cannot run a Worker or D1; most work and most risk |

**Recommendation:** start with A on an RSC subdomain, then move to B if the main site wants a unified look. Option C re-implements about 4,800 tested lines.

### 6.2 Things that are specific to this build and will need a decision

- **Identity:** the site uses Discord IDs as the user ID and `links` to join them to RSC IDs; staff are in the `admins` table by Discord ID. The main site's user model needs a mapping.
- **Contracts sheet:** player MMR, tier and name come from a Google Sheet. If the main site has a database or API for players, swap `src/sheets.ts` for it (it is isolated behind `findByRscId`, `findByDiscordId`, `loadMms` and `sheetSeason`).
- **Discord server membership:** the `guilds.members.read` check and the RSC server ID (`settings.discord_guild_home`). Not needed if the main site already guarantees membership.
- **Announcements:** posts through a Discord webhook (no bot). A bot would allow DMs for lobbies but needs a hosted process.
- **Single live event** (section 2).
- **Hard-coded identity of the project:** the contact name in the footer and privacy page, the join-server link and the RSC logo (`public/`).
- **Static pages and CSP:** all pages are static files with one inline-script hash in the CSP (`public/_headers`). Changing inline scripts requires recomputing the hash.

### 6.3 Cut-over steps (for option A)

1. Create the production Cloudflare account resources: Worker, D1, rate-limit namespaces, secrets; move the Discord application to a Team.
2. Apply all migrations to a fresh database; seed the Contracts sheet ID, tier order and RSC server ID (`docs/deploy.md`, first-time setup).
3. Export this season's data (`scripts/backup.sh`) and import what history should carry over.
4. Add Admins and Heads from the Team tab.
5. Run the load test (5.5) and the security checklist (shared privately, see 4.2).
6. Deploy behind maintenance mode, smoke test, open.
7. Keep this trial Worker running read-only until the new one has run one full event.

## 7. Operating the site

### 7.1 Secrets and settings

| Name | Kind | Purpose |
| :- | :- | :- |
| `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET` | Secret | Discord sign-in app |
| `SESSION_SECRET` | Secret | Signs session cookies. Rotating it signs everyone out |
| `DISCORD_ANNOUNCE_WEBHOOK` | Secret, optional | Lets "Announce to Discord" post |
| `MAINTENANCE` | Variable | `1` forces maintenance mode at deploy time |
| `settings` table | Database | Contracts sheet ID, tier order, RSC server ID, maintenance on/off and message, announcement roles |

### 7.2 Backups and recovery

- Back up before every deploy: `scripts/backup.sh` (a dated SQL file; it contains player data, keep it private).
- Restore: `npx wrangler d1 execute <db> --remote --file <backup.sql>` into a fresh database.
- Rollback code: `npx wrangler rollback`. Migrations only add things, except `0023_admin_role.sql`, which rebuilds the staff table and changes roles; to roll code back past it, set `UPDATE admins SET role = 'head' WHERE role = 'admin'` first (`docs/deploy.md`).

### 7.3 Tests

`tests/run.sh all` runs unit, end-to-end and browser suites against a throwaway local database on port 8788 (57 suites). `tests/gate/` holds the Discord server-check tests; they need a mock Discord and a second local server and are run by hand.

### 7.4 Support and failure modes

| Symptom | Cause | Action |
| :- | :- | :- |
| "Too many requests" | Per-IP rate limit | Wait a minute; check for scripts or a shared network |
| Sign-in fails or loops | Discord down, redirect URL wrong, or approval screen needed | Check the Discord app's redirect URL and secrets |
| Everyone sees the "join the RSC Discord" page | The server check cannot see the member, or the server ID is wrong | Check `discord_guild_home` |
| Player MMR or tier wrong | Contracts sheet edited, wrong ID, or cache | Admin tab, Refresh; add an MMR override |
| 503 for everyone | Maintenance mode on (page toggle or `MAINTENANCE=1`) | Admin tab, or redeploy without the variable |
| Page works but admin actions 403 | Role, or staff access paused | Team tab |

## 8. Questions for the RSC site developer

1. Does the main site already have user accounts and a Discord sign-in, and should events reuse them?
2. Where should this live: a subdomain (option A), embedded pages (B), or ported into the main codebase (C)?
3. What is the main site's hosting and database? (This decides whether a Worker and D1 are acceptable.)
4. Is there a player database or API that can replace the Contracts Google Sheet?
5. What is the expected peak: simultaneous players, events per week, and whether events must run in parallel?
6. Who owns and pays for the Cloudflare account, and who are the two deploy owners?
7. What are the privacy and data-retention rules for Discord IDs and results?
8. Are there security or accessibility standards the main site requires (penetration test, WCAG level, logging)?
