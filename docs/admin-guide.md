# Managing the Events Site: Events Committee Head and RSC Admin Guide

This guide is for Events Committee Heads and RSC Admins. Most of it applies to both; the parts only an Admin can do are marked **Admin only**. It covers the settings that keep the events site running: Discord announcements, the player records sheet, tiers, staff, seasons, points, and past events. You do not need any technical knowledge. It goes tab by tab, with numbered steps. For running an event night, see the [Events Committee guide](events-committee-guide.md).

## Contents

1. [Who can do what](#who-can-do-what)
2. [Getting in and the tabs](#getting-in-and-the-tabs)
3. [Start of a season checklist](#start-of-a-season-checklist)
4. [Events tab: Discord announcements](#events-tab-discord-announcements)
5. [Admin tab: Contracts sheet, tiers, maintenance mode](#admin-tab-contracts-sheet-tiers-maintenance-mode)
6. [Players tab: MMR overrides and account links](#players-tab-mmr-overrides-and-account-links)
7. [Team tab: staff](#team-tab-staff)
8. [History tab: seasons, points and past events](#history-tab-seasons-points-and-past-events)
9. [Run and Setup tabs](#run-and-setup-tabs)
10. [Audit log tab](#audit-log-tab)
11. [Rules and habits](#rules-and-habits)

## Who can do what

There are three roles. Admins look after the site itself. Events Committee Heads look after everything about events and the committee, without needing an Admin. Committee members host events.

| Task | Admin | Events Committee Head | Events Committee Member |
| :- | :- | :- | :- |
| Set up, run and report events | Yes | Yes | Yes |
| Start the bracket of an event they created | Yes | Yes | Only once a Head or an Admin approves it |
| Approve an event a member created | Yes | Yes | No |
| Add, announce and start upcoming events | Yes | Yes | Yes |
| Substitute players, add late players, remove teams, export results, use test events | Yes | Yes | Yes |
| Clear a finished tournament | Yes | Yes | Yes |
| Delete a draft or running tournament | Yes | Yes | No |
| Reopen a finished event | Yes (type the event name to confirm) | Yes (same) | No |
| Discord announcement settings: roles to ping, @everyone, test message | Yes | Yes | No |
| Seasons, points, editing or deleting archived events (recorded in the audit log) | Yes | Yes | No (they can mark an event official or unofficial) |
| MMR overrides and account links | Yes | Yes | No |
| Add, pause-restore or remove committee members | Yes | Yes | No (they can see who is on staff) |
| View the audit log, see who is online by name | Yes | Yes | No |
| Add, change or remove Events Committee Heads and Admins | Yes | No | No |
| Clear the audit log | Yes | No | No |
| Maintenance mode, Contracts sheet, tier order (the Admin tab) | Yes | No | No |

Outside the site, deploying updates, secrets, the database and backups are for Admins only.

Members cannot score a series they play in, change the roster of a team they are on, add or move themselves, or remove their own team.

## Getting in and the tabs

1. Open the events site and sign in with Discord. Approve the permission Discord asks for the first time. A bar near the top of the home and Admin pages shows **Last updated** and a **Refresh** button.
2. Open the **Admin** page. You will see the tabs below. Events Committee Heads see every tab except Admin. Members see only Run, Setup, Events, History and Team.

- **Run:** run the current event.
- **Setup:** settings for the current event.
- **Events:** upcoming events and Discord announcements.
- **History:** seasons, leaderboard points and past events.
- **Players:** MMR overrides and manual account links.
- **Team:** staff list and roles.
- **Admin** (Admins only): the Contracts sheet, the tier order, divisions, maintenance mode. This is the tab to update at the start of each season.
- **Audit log:** a record of every change made on the Admin page.

## Start of a season checklist

1. **Admin** tab: paste the new Contracts sheet ID or link and press **Save**. Press **Refresh** and check the status line says the sheet loaded.
2. **Admin** tab: check the tier order and press **Save**.
3. **History** tab: press **Add season**, then **Make current** on the new season.
4. **History** tab: review the leaderboard points and press **Save points** if you changed them.
5. **Team** tab: check the staff list is up to date.

## Events tab: Discord announcements

Committee members add and announce upcoming events here (see the Events Committee guide). Heads also look after the Discord connection. The box at the top of the tab shows the state: **Connected**, **Not connected**, or a warning that the webhook is invalid.

### Connect Discord (once, optional)

Without this, everyone uses **Copy for Discord** and pastes the post themselves. Steps are in `docs/handover.md`. In short: a Discord server admin creates a webhook in the announcements channel, and whoever deploys the site saves its URL as a Cloudflare secret. The webhook is never stored in the database.

1. Once the secret is saved, reload the Events tab. The box should say **Connected**.
2. Press **Send test message**. A short "ignore this" message appears in the announcements channel and pings nobody.
3. If it says "invalid", the secret is wrong. Follow `docs/handover.md` to replace it.

### Choose which roles can be pinged

1. Turn on Developer Mode in Discord: User Settings, Advanced, Developer Mode.
2. In Discord open Server Settings, Roles, right-click the role and choose **Copy Role ID**.
3. On the Events tab, under **Roles to ping**, press **Add role**.
4. Type a **Label** you will recognise (for example "Events"). Only staff see it. Paste the **Role ID**.
5. Repeat for up to 5 roles.
6. Press **Save roles**.
7. To remove a role, press **Remove** on its row, then **Save roles**.

Each announcement then shows a tick box per role (all ticked to start), so whoever announces chooses who is pinged. An announcement pings only the roles ticked, and nobody else.

### Allow @everyone (optional, off by default)

1. Check the RSC admins are happy for the site to ping the whole server.
2. Tick **Allow @everyone** and press **Save roles**.
3. Each unannounced event now has an **@everyone** tick, never ticked to start. The confirm box says it notifies the whole server.
4. **Copy for Discord** never includes @everyone. It pings only the roles ticked on the card.
5. To switch it off, untick it and press **Save roles**.

### After an event is announced

- The card shows **Announced** and who was pinged.
- Editing the event or pressing **Update Discord post** changes the post but never pings again.
- If the post was deleted in Discord, **Update Discord post** puts up a new one pinging the same roles as the first, minus any removed from the list since. The confirm box names them.
- If an edit finds the post was deleted, the card says **Post deleted in Discord**. Its ticks start as what that post pinged. Change them if needed, then press **Announce again**.
- A role removed from the list still shows on the card's "Pinged" line, as its role ID.
- **Delete** removes the Discord post first. If Discord refuses, you are asked whether to delete anyway.
- If Discord accepted a post but did not return its id, the site says so. It cannot edit or delete that post: fix it in Discord by hand. It also will not post the same event twice.

Every add, edit, announcement, start and delete is in the audit log.

## Admin tab: Contracts sheet, tiers, maintenance mode

**Admin only.** Events Committee Heads do not see this tab.

### The Contracts sheet

The site reads player names, MMR and tiers from a Google Sheet. The sheet must be shared as "anyone with the link can view" and must have tabs named MMS and Contracts. Change it each season.

1. Open the **Admin** tab.
2. Paste the sheet's full link or just its ID into the Contracts sheet box.
3. Press **Save**. The site copies the new sheet at once. It keeps that copy and re-reads Google in the background about every 10 minutes, so pages never wait on Google.
4. Check the status line says the sheet loaded. If it reports a problem, check the sharing setting and the tab names first.
5. If a player's MMR or tier changed in the sheet and the site still shows the old one, press **Refresh** to re-read it now. If Google can't be reached, the site says so and keeps using its last copy.

### The tier order

1. On the **Admin** tab find the tier order box.
2. Enter one tier per line, highest first. The names must match the Tier column in the Contracts sheet exactly.
3. Or press **Fill from sheet** to load the tiers it finds in the sheet, then check and reorder them.
4. Press **Save**.

The tier order controls the highest-tier rule, bracket splitting by tier and by division, and how stats group players. The Divisions box shows what the order produces: the top 3 tiers are Upper, the bottom 3 are Lower, and the rest are Mid.

### Maintenance mode

Maintenance mode takes the site offline for everyone except staff, so you can update it safely. Visitors and players see a Down for maintenance page with your message. Staff can still sign in and use everything. **Admin only:** only an Admin can turn it on or off.

Use it between events. While it is on, nobody can sign up, report scores or see brackets, and a confirmation box warns you if an event is in progress. To update the site:

1. On the **Admin** tab turn on maintenance mode. Add a message such as "Back in about 15 minutes".
2. Make the update: deploy the new version and apply any database changes.
3. Check the site as staff: open the home page and the Admin page.
4. Turn maintenance mode off.

The person deploying can also force maintenance mode on from the deployment itself, without using the database. If the Admin tab says it is off but the site still shows the maintenance page, that setting is still on the deployment and needs to be removed.

### Discord server membership (not a setting)

Only members of the RSC Discord can use the site. Everyone else sees a page asking them to join the RSC Discord, with a link to the demo, and cannot go further until they join. This is always on: there is no setting for it anywhere on the Admin page.

Everyone approves one extra permission Discord asks for the first time they sign in. If Discord is slow or down, nobody is treated as a non-member: sign-in asks them to try again.

Staff who sign in while not in the RSC Discord are paused, not deleted, and the pause is recorded in the audit log. The Team tab shows them as Paused: not in server since a date, with **Restore** and **Remove** buttons. Protected staff and the last active Admin are never paused. An Events Committee Head can restore or remove a paused committee member; a paused Head or Admin needs an Admin.

If someone outside the RSC Discord ever gets past the join page, tell whoever deploys the site.

## Players tab: MMR overrides and account links

**Find a player:** type a player name (or an RSC ID) in the **Find a player** box at the top. Both lists below filter as you type. In the Identity links list the search covers every link, not only the latest 200, and also matches a Discord ID. Both lists show the RSC ID in its own column, to the left of the player.

### Add an MMR override

For players who have no row in the Contracts sheet, or a missing MMR. An override is used only when the sheet has no MMR for that player.

1. Open the **Players** tab.
2. Choose the player.
3. Enter an MMR, and optionally choose a tier.
4. Press **Save override**.
5. To delete one, press **remove** next to it.

### Link a player's accounts

Players link their own Discord account to their RSC ID the first time they sign in. If the site cannot match someone automatically:

1. Open the **Players** tab.
2. Find the player's Discord ID: in Discord open Settings, then Advanced, turn on Developer Mode, then right-click the user and choose **Copy User ID**.
3. Enter the Discord ID and the RSC ID and press **Link**. Manual links are labelled "manual".
4. To remove a link, press **unlink**.

## Team tab: staff

- **Admin:** everything, including the site itself and who the Heads and Admins are.
- **Events Committee Head:** everything about events and the committee: can add, restore and remove committee members, but not Heads or Admins.
- **Events Committee Member:** set up, run and report events, add late players, remove teams that do not show, and clear a finished tournament.

### Add someone

1. Open the **Team** tab.
2. Enter their Discord ID (see Players tab above for how to find it) and a name.
3. Choose a role and press **Add**. An Events Committee Head can only add committee members.

### Change a role or remove someone

1. **Admin only:** use the role dropdown on their row to change the role.
2. Press **remove** to take someone off staff. An Events Committee Head sees **remove** only on committee members' rows.

Safety rules:

- Nobody can change their own role or remove themselves.
- The last active Admin cannot be demoted or removed.
- A person marked protected cannot be demoted or removed from the site.
- An Events Committee Head cannot add, change, restore or remove a Head or an Admin.

The tab has an **In server** column, and staff who signed in while not in the RSC Discord are marked Paused (see Discord server membership above). The header shows how many signed-in people were active in the last 5 minutes. Hover over the number to see their names (Events Committee Heads and Admins only).

## History tab: seasons, points and past events

### Add a season

1. Open the **History** tab.
2. Press **Add season** and give it a name.
3. Press **Make current** on it, so new events go into that season.
4. **Rename** changes the name. A season with no events can be deleted.

New tournaments leave Season and Event # blank in Setup, and the site fills them in when the event is saved to history: the current season and the next official event number. Setup shows the expected values in grey. Type a value only to override it.

### Change leaderboard points

1. On the **History** tab find the points boxes: 1st, 2nd, 3rd to 4th, 5th to 8th, everyone else, and a bonus per series won.
2. Change the numbers and press **Save points**.

A change applies to every event, past and future, because leaderboards are recalculated from saved results. The defaults are 100, 70, 50, 35, 20 and 5. Ties on the leaderboard are broken by titles, then best finish, then series win percentage. Each bracket in an event also has a weight that multiplies its points: edit weights on the archived event.

### Work with a past event

Every finished event is saved automatically and listed under **Archived events**. For each event you can:

1. **Edit:** change its name, season, event number and bracket weights.
2. **Export:** download an .xlsx spreadsheet (Summary, one sheet per bracket, and Players).
3. **Make official / Make unofficial:** unofficial events do not count toward stats, leaderboards or event numbers. Making an event official gives it the next number in its season.
4. **Delete:** removes it permanently. Heads and Admins only.

### What reopening and clearing do

- **Clear tournament…** (Run tab, after the final): removes the live event and keeps its saved history. Nothing is lost.
- **Back to Team review** from a finished event: deletes the bracket, every result and the saved history for that event. The site asks you to type the event name to confirm.
- **Delete draft:** removes an event that never started.
- Editing a finished result in a Swiss or group stage can re-pair or reset later rounds. The site warns you first.

## Run and Setup tabs

These work the same as for members: open signups, close them, review teams, start the bracket and report scores. The Events Committee guide has the step-by-step for each stage, and for test events, which are dry runs with made-up players that are never saved, counted or shown to the public. **Clear test event** removes everything one created.

**Approving members' events.** An event created by an Events Committee Member (from **Create tournament** or **Start** on an upcoming event) can be set up, opened and reviewed as normal, but its bracket can't start until a Head or an Admin approves it. On the Run tab you see a yellow note and an **Approve event** button. Press it, or press **Start bracket** yourself, which also approves it. The audit log records who approved it, and the start line names the approver. If the member changes the event's name or settings after it was approved, it needs approving again. Events created by a Head or an Admin, and test events, need no approval.

The demo (**Try the demo** on the sign-in page) shows the real pages with made-up sample data and saves nothing. Use it to show someone the site without touching a real event.

Extra for Heads and Admins: **Delete draft** on the Run tab removes an event that never started, and **Back to Team review** reopens a finished event (type the name to confirm).

## Audit log tab

The Audit log tab lists every change made on the Admin page: who did it, their role, when, and what. Heads and Admins only.

1. Open the **Audit log** tab.
2. The newest entries show first, 100 at a time. Press **Load older** for more.
3. Entries from test events start with [TEST]. Blocked actions are not recorded.
4. The Role column shows Admin, Head or Member. Entries made before the three roles existed show Head for anyone who was a Committee Head then.
5. **Admin only:** **Clear log** deletes every entry. Events Committee Heads can read the log but do not see the button. It asks for confirmation first, cannot be undone, and leaves one entry saying who cleared it and how many entries were deleted.

## Rules and habits

### Signup rules

These apply to every event:

- Signups close by themselves at the signups close time, 30 minutes before the start unless changed in Setup. Staff can close them earlier.
- There is no check-in. A player or team that is signed up counts as present.
- Players and teams can withdraw themselves until the bracket starts.
- From the moment signups close until the bracket starts, any staff member can add late players and teams. The usual tier, MMR cap and bracket rules still apply.
- Staff can remove a team before the bracket, or during it if the team does not show up. A team removed during the bracket keeps its results so far and forfeits every series it has left.

### Sensible habits

- Run a test event before an event with a new format or team size.
- Press **Refresh** after changing the Contracts sheet.
- Check the Team tab when committee members change.
- Keep the Discord IDs, sheet link, webhook URL and any passwords out of public places such as the public GitHub repository.

### Limits to know about

- Only one tournament exists at a time. Clear the current one before creating the next.
- Test events and real events cannot run together.
- The site re-reads the sheet in the background about every 10 minutes, or at once when you press **Refresh**. If Google is down, it keeps using the last copy it saved.
