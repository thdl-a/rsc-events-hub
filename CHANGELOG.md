# Changelog

## Unreleased

First release candidate.

### Look
- Restyled to match RSC Lineups, RSC Trade Hub and rscna.com: charcoal background, amber accent, the Inter font (served from this site), rounder cards, underlined tabs and outlined table frames. The slanted Exo 2 title font is gone.
- New visitors start in the dark theme. Anyone who already picked a theme keeps it.
- Theme and Sign out moved into an account menu at the top right.
- Bracket tiles show the series length and status in a strip at the top, with small-capital round names.

### Privacy
- The footer and new `/privacy` page (Privacy Notice, linked in the footer) match RSC Lineups and RSC Trade Hub: unofficial, what is collected, where it goes, and who to DM to have it removed. This replaces the modmail link.
- "Last seen" records older than 30 days are deleted whenever someone signs in.
- The stats API no longer includes MMR. Staff still get it in the event export.
- On HTTPS the sign-in cookies use the `__Host-` prefix, so another site on the same domain can't set them. Everyone has to sign in again once after the deploy.

### Event approval
- An event created by an Events Committee Member needs an Events Committee Head's or an Admin's approval before its bracket can start. The member can still set it up, run signups and review teams; the Run tab tells them it is waiting. Heads and Admins get an **Approve event** button, and their own Start also approves it. The audit log records who approved it. A member changing the name or settings after approval needs it approved again. Events created by Heads and Admins, and test events, need none. Checked on the server, not only in the page. Migration `0025_event_approval.sql` (additive; apply before deploying).

### Speed
- The Contracts sheet is copied into the database and read from there; Google is re-read in the background about every 10 minutes and the copy is rewritten only when the sheet changed. Before, any new Worker instance downloaded the whole sheet (850 KB) first, which made `/api/me` take about a second. If Google is down, the last copy stays in use, and the Refresh button says so. Migration `0024_sheet_cache.sql` (additive).
- Switching Admin tabs reuses data loaded in the last 30 seconds and fetches only that tab's own data. Overrides and links load only on the Players tab. During an event the Run tab always refetches the bracket. Actions, Refresh and auto-refresh reload everything.
- The settings row and the signed-in user's role are read once per request instead of several times; the role lookup starts alongside the settings read.
- Every API answer carries a `Server-Timing` header (total time, D1 query count and time) for checking speed in the browser.

### Staff roles
- Three staff roles instead of two. **Admin**: the site itself (maintenance mode, Contracts sheet, tier order), adding, changing and removing Heads and Admins, and clearing the audit log. **Events Committee Head**: everything about events without needing an Admin: deleting and reopening events, Discord announcement settings, seasons, points and archived events, MMR overrides, identity links, adding, restoring and removing committee members, reading the audit log and seeing who is online. **Events Committee Member**: unchanged.
- Safeguards: nobody can change their own role or remove themselves, protected accounts stay protected, the last active Admin can't be demoted, removed or paused (even by two requests at the same moment), and a Head can't touch a Head or an Admin. Heads no longer see the Admin tab or the Clear log button.
- Migration `0023_admin_role.sql` rebuilds the staff table to allow the new role: protected Heads become Admins, other Heads become Events Committee Heads. Apply it before deploying.

### Lobbies
- Each series gets an in-game lobby once both teams are known: room RSC100, RSC101, … (restarting each event, and after going back to team review) and a random 4-digit password. Only the two teams and staff ever receive it; it is not in the bracket, stats, archive or demo. A replayed series keeps its lobby. Staff see all open lobbies in a list on the Run tab and in the series editor. Migration `0022_lobbies.sql` adds the table (additive).

### Disputes
- The dispute banner now lists each disputed series (teams, round, bracket) and jumps to it, switching bracket if needed; the series editor shows which team disputed.
- A player disputing a result can add a note of up to 140 characters (wrong score or in-game issue). Staff and the disputing team see it; the other team and other players never do. Migration `0021_dispute_note.sql` adds the column (additive).

### Player home
- The signed-up and waitlist lists are grouped by tier, highest first, for everyone (the tier name only, never MMR or RSC ID).
- A finished event shows its full final standings and points at the top of the home page, in larger type, until the event is cleared.
- A "Last updated · Refresh" bar on the home and Admin pages; the player page now refreshes every minute (was two).
- A player who can't sign up is told to contact an Events Committee member or an Admin to be added by hand.
- Admin, Players tab: RSC ID is its own column left of the player, and a search box (name or RSC ID) filters both lists; the links search covers every link.
- When no event is running, the home page shows the last event's champions, your own season card (rank, points, events, best finish), the season top 5 with the all-time title leader, and a short "How events work" guide.

### Upcoming events
- Discord pings: Heads keep a list of up to 5 labelled roles (add and remove on the Events tab); each announcement has a tick per role, and an optional, off-by-default @everyone that a Head must allow first. The card records who was pinged; edits never ping again. Migration 0020 (additive; the first role mirrors the old single setting).
- Events tab: staff add upcoming events (title, summary, details, start, signups open/close, optional Discord link). Players see them on the home page with a live countdown; click for the details.
- Announce to Discord through a webhook (no bot): posts an embed with the events-role ping and time-zone-aware timestamps, and keeps the post updated when the event is edited. Or Copy for Discord to paste by hand.
- Start event turns an upcoming event into the tournament draft.

### Events
- Solo, team and mixed signups; 1v1 to team sizes; auto-balanced teams by MMR with a team-review step.
- Formats: single elimination, double elimination, groups then playoffs (8 or 16 teams), Swiss then playoffs.
- Split events by division or tier; per-event series lengths; seeding by tier (1v1) or random (teams).
- Score reporting by players with confirmation; staff overrides, forfeits and clears.
- Signups close automatically at the signups close time; no check-in. Late players and teams can be added, and teams removed during the bracket (their remaining series are forfeits).
- Live substitutions; test events with made-up players; .xlsx export.

### Season and stats
- Seasons, leaderboard points, per-bracket weights, official/unofficial events, archived events, player and event stats pages.

### Administration
- Contracts sheet, tier order, MMR overrides, manual account links, staff roles (Head/Admin and Member), audit log.
- Maintenance mode (site offline for non-staff), Discord server membership required (members of the RSC Discord only, no setting), presence counter.
- Read-only demo with sample data.

### Security
- Discord sign-in with signed HTTP-only sessions; roles read from the database on every request.
- Origin check on every state-changing request; Content-Security-Policy and anti-framing headers.
- Committee members cannot score their own series, or change, add or remove their own team or themselves.
- Per-IP rate limits on `/api/*` and `/auth/*`.
