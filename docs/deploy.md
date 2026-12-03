# Deploy and rollback checklist

Placeholders: `<WORKER_URL>` is the site's address. Never write real IDs, secrets or player data in this file.

Deploys run from a developer machine that is logged in to Cloudflare (`npx wrangler login`). Nothing here runs by itself.

**Deploy owner:** the site owner. Only the owner (logged in to the Cloudflare account) deploys, runs migrations and restores backups. No second person is set up yet; add one here when there is one.

## Every deploy

Do this between events, never while one is running.

1. `npm test` passes and `npx tsc --noEmit` is clean.
2. **Back up the database:** `scripts/backup.sh`. Keep the file private (it contains player data).
3. **Turn on maintenance mode** (Admin page, Admin tab, with a message such as "Back in about 15 minutes"). If the site is already broken, use `npx wrangler deploy --var MAINTENANCE:1` instead.
4. **Apply new migrations first:** `npm run db:migrate:remote`. Migrations only add tables and columns, so the old code keeps working until the new code is deployed. Never deploy before this step: new code reading a column that isn't there yet breaks those pages (for example, the Events tab and the home page's upcoming list fail with "no such column").
   For example, migration `0022_lobbies.sql` must be applied before the lobby code is deployed. The site keeps working without it (lobbies are skipped and an error is logged), but no lobbies appear until the table exists.
   Migration `0023_admin_role.sql` (three staff roles) must also be applied before its code: it turns protected Heads into Admins and every other Head into an Events Committee Head. Deployed without it, nobody is an Admin, so nobody can turn maintenance mode off on the page until the migration runs. If you roll the code back afterwards, also run `UPDATE admins SET role = 'head' WHERE role = 'admin'` so Admins keep full access on the old code.
   Migration `0025_event_approval.sql` adds the approval columns to the tournament table. Apply it **before** deploying its code: the new code reads those columns, so without them the Run tab and player pages fail. It is additive, so rolling the code back afterwards is safe.
   Migration `0024_sheet_cache.sql` adds the table that holds the copy of the Contracts sheet. It is additive: deployed without it, the site reads Google directly as before. The first request after deploying copies the sheet (about a second, once).
5. **Deploy the code:** `npx wrangler deploy` (without `--var MAINTENANCE:1` once you are done, otherwise the hard switch stays on).
6. **Smoke test as staff:**
   - Home page loads and you are signed in.
   - Admin page loads on every tab; the Admin tab shows the sheet loaded.
   - `<WORKER_URL>/api/tournament` answers.
   - Open the demo.
7. **Turn maintenance mode off** and check the home page as a signed-out visitor.
8. Write down what was deployed and when.

## First-time setup (once)

1. `npx wrangler d1 create events`, put the new database ID in `wrangler.toml` (it is not a secret, but nothing else is).
2. `npm run db:migrate:remote` (applies every migration, in order).
3. Secrets: `npx wrangler secret put DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `SESSION_SECRET` (use `openssl rand -base64 32` for the last). Optional: `DISCORD_ANNOUNCE_WEBHOOK` (see `docs/handover.md`); without it, staff use Copy for Discord.
4. Discord Developer Portal: add `<WORKER_URL>/auth/callback` as an OAuth2 redirect.
5. Seed the database with remote commands (never in code or the repo):
   - the Contracts sheet ID: `UPDATE settings SET contracts_sheet_id = '<CONTRACTS_SHEET_ID>' WHERE id = 1`
   - the tier order (JSON array, highest first) in `settings.tier_order`
   - at least one head admin in `admins` (role `head`, `protected = 1`)
   - the RSC Discord server ID: `UPDATE settings SET discord_guild_home = '<RSC_SERVER_ID>' WHERE id = 1`. **Required:** once stored, only RSC Discord members can sign in (there is no switch); if it is missing the site is open to anyone with a Discord account.
   - run these with `npx wrangler d1 execute events --remote --command "..."`.
6. `npx wrangler deploy`, then the smoke test above.
7. In `wrangler.toml` the two `[[ratelimits]]` blocks need Cloudflare's rate limiting binding. If deploy rejects them on your plan, remove the blocks; the code works without them (nothing is limited).
8. Test server membership with a second Discord account that is not in the RSC server: it should see the join page. Emergency off (everyone locked out by a wrong ID): `npx wrangler d1 execute events --remote --command "UPDATE settings SET discord_guild_home = NULL"`, then fix the ID and set it again.

## Rollback

- **Code only (most failures):** `npx wrangler rollback` restores the previous deployed version. Use maintenance mode meanwhile if players are affected.
- **A bad migration or bad data:** restore from the backup taken in step 2. Restore into a fresh database and test it before pointing the site at it: `npx wrangler d1 create events-restore`, then `npx wrangler d1 execute events-restore --remote --file <backup file>`. Ask a developer before replacing the live database.
- After any rollback, run the smoke test again and turn maintenance mode off.

## If the site is down and you cannot get in

Staff can still sign in during maintenance mode. If sign-in itself is broken, check the Discord redirect URL and the three secrets (`npx wrangler secret list` shows names only).
