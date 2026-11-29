# Managing the Events Site: Events Committee Head and RSC Admin Guide

This guide is for Events Committee Heads and RSC Admins. It covers the settings that keep the events site running: the player records sheet, tiers, staff, seasons, points, and past events. You do not need any technical knowledge. For running an event night, see the [Events Committee guide](events-committee-guide.md).

## Who can do what

| Task | Events Committee Head / RSC Admin | Events Committee Member |
| :- | :- | :- |
| Set up, run and report events | Yes | Yes |
| Substitute players, add late players, remove teams, export results, use test events | Yes | Yes |
| Clear a finished tournament | Yes | Yes |
| Delete a draft tournament | Yes | No |
| Reopen a finished event | Yes (type the event name to confirm) | No |
| Contracts sheet, tier order, MMR overrides, account links | Yes | No |
| Seasons, points, editing or deleting archived events | Yes | No (they can mark an event official or unofficial) |
| Add or remove staff, view the audit log | Yes | No (they can see who is on staff) |

Members cannot score a series they play in, change the roster of a team they are on, add or move themselves, or remove their own team.

## The Admin page tabs

- **Run:** run the current event.
- **Setup:** settings for the current event.
- **History:** seasons, leaderboard points and past events.
- **Players:** MMR overrides and manual account links.
- **Team:** staff list and roles.
- **Admin:** the Contracts sheet, the tier order, divisions, maintenance mode. This is the tab to update at the start of each season.
- **Audit log:** a record of every change made on the Admin page.

## Upcoming events and Discord announcements (Events tab)

Committee members add upcoming events on the Events tab (see the Events Committee guide). Heads also look after the Discord connection:

- **Webhook (optional):** lets **Announce to Discord** post for you. Without it everyone uses **Copy for Discord**. The webhook is a Cloudflare secret, never stored in the database. Setup and replacement steps are in `docs/handover.md`.
- **Roles to ping (Head only):** on the Events tab, add up to 5 roles, each with a label (only you see it) and its Discord role ID, then press Save roles. Remove a row and save again to drop a role. Each announcement has a tick per role (all ticked to start), so you choose who is pinged each time. An announcement pings only the roles ticked, nobody else.
- **@everyone:** off by default. A Head can tick "Allow @everyone" and save; each event then gets an @everyone tick (never ticked for you, and the confirm box warns it notifies the whole server). Copy for Discord never includes @everyone. Check the RSC admins are happy with this first.
- **After posting:** the card shows who was pinged. Editing or updating the post never pings again.
- **Send test message:** posts a harmless message to the announcements channel to prove the webhook works.

Every add, edit, announcement, start and delete is in the audit log.

## Start of a season checklist

1. On the Admin tab, paste the new Contracts sheet ID or link and press Save. Press Refresh to reload it and check that the status line says the sheet loaded.
2. Check the tier order and press Save (see below).
3. On the History tab, press Add season, then Make current on the new season.
4. Review the leaderboard points and press Save points if you want to change them.
5. Check the Team tab so the staff list is up to date.

## The Contracts sheet (Admin tab)

The site reads player names, MMR and tiers from a Google Sheet. The sheet must be shared as "anyone with the link can view" and must have tabs named MMS and Contracts. You can paste either the sheet's full link or just its ID. Change it each season.

- **Save** stores the sheet. **Refresh** reloads the data right away. The site otherwise caches the sheet for about 10 minutes.
- If a player's MMR or tier changed in the sheet and the site still shows the old one, press Refresh.
- If the status line reports a problem, check the sharing setting and the tab names first.

## Tier order (Admin tab)

Enter one tier per line, highest first. The names must match the Tier column in the Contracts sheet exactly. Press Save. **Fill from sheet** loads the tiers it finds in the sheet so you can check them and reorder.

The tier order controls the highest-tier rule, bracket splitting by tier and by division, and how stats group players. The Divisions box shows what the order produces: the top 3 tiers are Upper, the bottom 3 are Lower, and the rest are Mid.

## Maintenance mode (Admin tab)

Maintenance mode takes the site offline for everyone except staff, so you can update it safely. Visitors, players and the public see a Down for maintenance page with your message. Staff can still sign in and use everything. Only Events Committee Heads and RSC Admins can turn it on or off.

Use it between events. While it is on, nobody can sign up, report scores or see brackets, and a confirmation box warns you if an event is in progress. To update the site:

1. Turn on maintenance mode on the Admin tab. Add a message such as Back in about 15 minutes.
2. Make the update: deploy the new version and apply any database changes.
3. Check the site as staff: open the home page and the Admin page.
4. Turn maintenance mode off.

The person deploying can also force maintenance mode on from the deployment itself, without using the database. If the Admin tab says it is off but the site still shows the maintenance page, that setting is still on the deployment and needs to be removed.

## Discord server membership (not a setting)

Only members of the RSC Discord can use the site. Everyone else sees a page asking them to join the RSC Discord, with a link to the demo, and cannot go further until they join. This is always on: there is no setting for it anywhere on the Admin page, and nobody can turn it off from the site.

Everyone approves one extra permission Discord asks for the first time they sign in. If Discord is slow or down, nobody is treated as a non-member: sign-in asks them to try again.

Staff who sign in while not in the RSC Discord are paused, not deleted, and the pause is recorded in the audit log. The Team tab shows them as Paused: not in server since a date, with Restore and Remove buttons. Protected admins and the last active Events Committee Head or RSC Admin are never paused.

If someone outside the RSC Discord ever gets past the join page, tell whoever deploys the site.

## Player fixes (Players tab)

### MMR overrides

For players who have no row in the Contracts sheet, or a missing MMR. Choose the player, enter an MMR, optionally choose a tier, and press Save override. Press remove to delete one. An override is used only when the sheet has no MMR for that player.

### Identity links

Players link their own Discord account to their RSC ID the first time they sign in. If the site cannot match someone automatically, enter their Discord ID and RSC ID and press Link. Manual links are labelled "manual". Press unlink to remove one.

To find a Discord ID: in Discord open Settings, then Advanced, turn on Developer Mode, then right-click the user and choose Copy User ID.

## Staff (Team tab)

- **Events Committee Head / RSC Admin (the app labels this role "Admin / Committee Head"):** everything.
- **Events Committee Member:** set up, run and report events, add late players, remove teams that do not show, and clear a finished tournament.

To add someone: enter their Discord ID and a name, choose a role, and press Add. To change a role, use the role dropdown on their row. Press remove to take someone off staff.

Two safety rules: the last Events Committee Head or RSC Admin cannot be demoted or removed, and a person marked protected cannot be demoted or removed from the site.

The Team tab has an In server column, and staff who signed in while not in the RSC Discord are marked Paused. See Discord server membership.

The header shows how many signed-in people were active in the last 5 minutes. Hover over the number to see their names (Events Committee Heads and RSC Admins only).

## Seasons and points (History tab)

### Seasons

Press Add season to create one. Make current changes which season new events go into. Rename changes the name. A season with no events can be deleted. New tournaments leave Season and Event # blank in Setup, and the site fills them in when the event is saved to history: the current season and the next official event number. Setup shows the expected values in grey. Type a value only to override it.

### Leaderboard points

Points are set per finishing place: 1st, 2nd, 3rd to 4th, 5th to 8th, everyone else, and a bonus per series won. Press Save points. A change applies to every event, past and future, because leaderboards are recalculated from saved results. The defaults are 100, 70, 50, 35, 20 and 5.

Ties on the leaderboard are broken by titles, then best finish, then series win percentage.

Each bracket in an event also has a weight that multiplies its points. Edit weights on the archived event.

## Past events (History tab)

Every finished event is saved automatically and listed under Archived events. For each event you can:

- **Edit** its name, season, event number and bracket weights.
- **Export** it as an .xlsx spreadsheet (Summary, one sheet per bracket, and Players).
- **Make official or Make unofficial.** Unofficial events do not count toward stats, leaderboards or event numbers. Making an event official gives it the next number in its season.
- **Delete** it permanently (Events Committee Heads and RSC Admins only).

### What reopening and clearing do

- **Clear tournament…** (Run tab, after the final): removes the live event and keeps its saved history. Nothing is lost.
- **Back to Team review** from a finished event: deletes the bracket, every result and the saved history for that event. The site asks an Events Committee Head or an RSC Admin to type the event name to confirm.
- **Delete draft:** removes an event that never started.
- Editing a finished result in a Swiss or group stage can re-pair or reset later rounds. The site warns you first.

## Signup rules

These rules apply to every event:

- Signups close by themselves at the signups close time, 30 minutes before the start unless changed in Setup. Staff can close them earlier.
- There is no check-in. A player or team that is signed up counts as present.
- Players and teams can withdraw themselves until the bracket starts.
- From the moment signups close until the bracket starts, any staff member can add late players and teams. The usual tier, MMR cap and bracket rules still apply.
- Staff can remove a team before the bracket, or during it if the team does not show up. A team removed during the bracket keeps its results so far and forfeits every series it has left.

The Events Committee guide has the steps for each of these.

## Test events

A test event is a dry run with made-up players. It is never saved to history, never counted in stats and is visible only to staff. Use it to try formats and team sizes before a real event. See the Events Committee guide for the steps. Clear test event removes everything it created.

The demo (Try the demo on the sign-in page) shows the real pages with made-up sample data and saves nothing. Use it to show someone the site, or to look around without touching a real event.

## The audit log

The Audit log tab (Events Committee Heads and RSC Admins only) lists every change made on the Admin page: who did it, their role, when, and what. It shows the newest first, 100 at a time, with a Load older button. Entries from test events start with [TEST]. Blocked actions are not recorded.

The Role column shows Admin (an Events Committee Head or RSC Admin) or Member. An Admin can press **Clear log** to delete every entry. It asks for confirmation first, can't be undone, and leaves one entry saying who cleared it and how many entries were deleted.

## Sensible habits

- Run a test event before an event with a new format or team size.
- Press Refresh after changing the Contracts sheet.
- Check the Team tab when committee members change.
- Keep the Discord IDs, sheet link and any passwords out of public places such as the public GitHub repository.

## Limits to know about

- Only one tournament exists at a time. Clear the current one before creating the next.
- Test events and real events cannot run together.
- The site reads the sheet at most every 10 minutes unless you press Refresh.
