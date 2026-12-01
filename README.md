# RSC Events

A tournament site for RSC events, running on Cloudflare Workers with a D1 database. Players sign in with Discord and sign up; the Events Committee runs events (solo, team and mixed signups; single and double elimination, groups and Swiss formats); results feed seasons, leaderboards and stats. A demo with made-up data is built in.

## Screenshots

Both are from the built-in demo, which uses made-up players.

![Tournament page: event details, a player's own series and a single-elimination bracket](docs/screenshots/demo-tournament.png)

![Stats page: season leaderboard with filters](docs/screenshots/demo-stats.png)

## Guides

- [Events Committee guide](docs/events-committee-guide.md): running an event.
- [Head / Admin guide](docs/admin-guide.md): sheet, tiers, staff, seasons, maintenance mode, Discord server membership.
- [Deploy and rollback checklist](docs/deploy.md)
- [Handover notes](docs/handover.md): what a new owner needs (secrets, Discord app, announcements webhook).

## Stack

TypeScript Worker (`src/`), static pages in `public/` (no build step), D1 migrations in `migrations/`. Player ratings come from a public Google Sheet (a Contracts sheet with MMS and Contracts tabs); its ID is stored in the database, never in code.

## Local development

```bash
npm install
npm run db:migrate:local
cp .dev.vars.example .dev.vars   # then fill in the three values (see below)
npm run dev                      # http://localhost:8787
```

`.dev.vars` (gitignored) needs:

| Name | What |
| :- | :- |
| `DISCORD_CLIENT_ID` | Discord application client ID |
| `DISCORD_CLIENT_SECRET` | Discord application client secret |
| `SESSION_SECRET` | Random string for signing session cookies (`openssl rand -base64 32`) |

In the Discord Developer Portal add `http://localhost:8787/auth/callback` as an OAuth2 redirect. Then seed the local database (these helpers only touch the local database):

```bash
scripts/set-local-sheet.sh <CONTRACTS_SHEET_ID>
scripts/add-local-admin.sh <YOUR_DISCORD_ID>
```

This makes you an Admin (the role that sees the Admin tab). Open `/admin`, set the tier order on the Admin tab (Fill from sheet, then reorder).

## Tests

```bash
npm test                 # everything: unit, API, browser (about 5 minutes)
tests/run.sh unit        # fast, no server
tests/run.sh e2e         # API tests against a local server
tests/run.sh browser     # Chrome tests (set CHROME_PATH if Chrome is not in the macOS default location)
```

Tests run on a throwaway database in `.test-state/` and a server on port 8788, with made-up players. They need `.dev.vars`, a Contracts sheet ID and tier order in your local dev database (or `CONTRACTS_SHEET_ID` and `TIER_ORDER_JSON` in the environment), and network access to the sheet.

## Security notes

- Sessions are signed HTTP-only cookies; staff roles are read from the database on every request.
- Every state-changing API call must come from the site's own origin.
- Pages send a Content-Security-Policy and anti-framing headers (`public/_headers`). If you change the inline theme script in the HTML pages, update its hash in that file.
- Per-IP rate limits on `/api/*` and `/auth/*` are set in `wrangler.toml`.
- Secrets live only in Cloudflare secrets or `.dev.vars`. Never commit them, or Discord IDs, sheet IDs or player data.

## Backups

`scripts/backup.sh` exports the production database to a dated SQL file. Run it before any deploy that includes migrations. See the checklist.

`scripts/backup-local.sh` (`npm run backup:local`) snapshots your local development database into `backups/local/`. It runs automatically before `npm run dev`, local migrations and `npm test`, and never deletes old snapshots.

## Deploying

See [docs/deploy.md](docs/deploy.md).

## License

The code and documentation are released under the [MIT License](LICENSE). The RSC name and the RSC logo are not part of that license; see [NOTICE.md](NOTICE.md) for that and for third-party material.
