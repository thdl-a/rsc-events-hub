# Changelog

## Unreleased

First release candidate.

### Player home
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
