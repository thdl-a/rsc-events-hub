# Handover: what a new owner needs

Placeholders: never write real IDs, secrets or URLs with tokens in this file.

## Where things live

- **Code and deploys:** this repository, deployed with `npx wrangler deploy` from a machine logged in to the Cloudflare account. See `docs/deploy.md` for the checklist, backups and rollback.
- **Database:** Cloudflare D1 database `events`. Back it up with `scripts/backup.sh`.
- **Secrets (Cloudflare Workers):** `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `SESSION_SECRET`, and optionally `DISCORD_ANNOUNCE_WEBHOOK`. `npx wrangler secret list` shows names only.
- **Staff:** three roles: Admin (the site itself: maintenance mode, Contracts sheet, tier order, who the Heads and Admins are, clearing the audit log), Events Committee Head (everything about events, plus committee members) and Events Committee Member. Admins add and remove Heads and Admins on the Team tab; Heads add and remove committee members. No code change is needed. Keep at least two Admins. If every Admin is gone, add one with `npx wrangler d1 execute events --remote --command "INSERT INTO admins (discord_id, role, protected) VALUES ('<DISCORD_ID>', 'admin', 1) ON CONFLICT(discord_id) DO UPDATE SET role = 'admin', protected = 1, paused_at = NULL"`.

## The Discord sign-in app (do this now)

Sign-in runs on a Discord application in the Discord Developer Portal. It belongs to one Discord account. If that account is lost, nobody else can change its redirect URLs or reset its secret, and sign-in breaks.

Move the application to a **Discord Team** (Developer Portal, Teams, create a team, then the application's Settings, Transfer to a team) and add a second trusted owner. Do this while the current owner still has access.

## The "modmail" link in the page footer

The footer on every page links "modmail" to the modmail bot's Discord profile: `https://discord.com/users/<bot user ID>`. On a computer a small script in `public/common.js` tries `discord://-/users/<bot user ID>` first (which launches the Discord app) and opens the web link if nothing took over; on a phone the normal link already opens the app. The player then presses Message. To point it at a different bot, replace the ID (in both the `href` and the `data-app`) in the footer of `public/index.html`, `public/admin.html`, `public/stats.html`, `public/demo/index.html` and `public/demo/stats.html`, then deploy. (To get a bot's ID: Discord, Settings, Advanced, Developer Mode on, then right-click the bot and Copy User ID.)

## Discord announcements (optional)

Announcements work without any setup: staff use **Copy for Discord**. To let the **Announce to Discord** button post for you:

1. In Discord, someone with Manage Webhooks opens the announcements channel, Edit Channel, Integrations, Webhooks, New Webhook, and copies the webhook URL.
2. `npx wrangler secret put DISCORD_ANNOUNCE_WEBHOOK` and paste the URL.
3. `npx wrangler deploy` is not needed for a secret change on its own, but run it if the Events tab still says "Not connected".
4. On the Events tab (as an Events Committee Head or Admin): under "Roles to ping", add each role you want to be able to ping (a label you will recognise plus its role ID, up to 5) and press Save roles, then press Send test message. Remove a role with its Remove button, then Save roles again.

**If the webhook is deleted or the channel changes:** the Events tab shows an error when announcing. Create a new webhook and repeat step 2. Existing events and their stored Discord post IDs are unaffected, except that posts made by the old webhook can no longer be edited (the site then posts a fresh one).

**To turn it off:** `npx wrangler secret delete DISCORD_ANNOUNCE_WEBHOOK`. Copy for Discord keeps working.
