# How to Run an Event: Events Committee Guide

This guide is for Events Committee members who host RSC events on the events site. You do not need any technical knowledge. Every step names the button or tab you will see on the screen.

## What you can and cannot do

As an Events Committee Member you can set up an event, run it from signups to the final result, enter and fix scores, add late players and teams, substitute players, remove a team that does not show, export results, and clear a finished event. You can also practice with a test event.

Some things are for the Events Committee Head and RSC Admins only. If you need one of these, ask an Events Committee Head or an RSC Admin:

- Deleting an unfinished event (a draft).
- Reopening a finished event (this deletes its results and saved history).
- Changing the Contracts sheet, the tier order, player MMR overrides or account links.
- Seasons, leaderboard points and editing past events.
- Adding or removing staff, and viewing the audit log.

You also cannot enter or change the result of a series you are playing in, and you cannot change the roster of a team you are on or remove it. Ask another committee member, an Events Committee Head or an RSC Admin instead.

## Getting in

1. Open the events site and sign in with Discord. If Discord asks for permission to see your servers, approve it: the site uses it to check that you are in the RSC Discord.
2. Open the Admin page. You will see the tabs Run, Setup, Events, History and Team.

Run is where you do most of the work. Setup holds the event settings. Events is where you announce upcoming events. History lists finished events. Team shows who is on staff. To look around with sample data first, open the demo (Try the demo on the sign-in page). Nothing you do in the demo is saved.

## Announcing an upcoming event (Events tab)

Do this first, days ahead, so players see the event on the home page with a countdown.

1. Open the Events tab and fill in the form: title, a short summary, details (rules, format, prizes), the start time and, if you like, when signups open and close. Times are US Eastern; players see their own time zone.
2. Press **Add event**. Players now see it under Upcoming event on the home page and can click it for the details.
3. Announce it in Discord, one of two ways:
   - **Announce to Discord:** posts the announcement to the announcements channel for you (and pings the roles ticked next to the button; all configured roles start ticked, untick any you do not want pinged. Ticks cannot be changed after posting). Only shown when the site is connected to Discord (the box at the top of the tab says so).
   - **Copy for Discord:** copies a ready-made post. Paste it into Discord yourself. The times in it show in each reader's own time zone, with a live countdown.
4. Edited something? Press Edit, change it and Save. If the event was announced by the button, the Discord post is updated too. If you posted it yourself, edit your Discord post by hand.
5. If you announced it by hand in Discord, paste that message's link into **Discord announcement link** and players get a Discussion in Discord button.
6. When it is time to run it, press **Start event**. This creates the tournament draft from the event (name, description, start and signup close times) and takes it off the upcoming list. Finish setting it up on the Setup tab, then open signups. Start event is greyed out while another tournament exists.
7. **Delete** removes an event (and its Discord post, if the button posted it). An event stays on the home page for 6 hours after its start time in case you haven't started it yet.

## Before the event: create and set up

1. On the Run tab, type a tournament name and press Create tournament. Only one tournament can exist at a time.
2. Open the Setup tab and fill in each section, then press Save.

### The Setup sections

- **Schedule:** the start time and when signups close. This section comes first: pick the event date and start time, and signups close 30 minutes before the start unless you change it. The start time must be between 12:00 PM and 11:30 PM US Eastern, and signups must close before the start.
- **Basics:** name, game mode, team size, signup type, how teammates join and a description. Season, event number and whether the event counts toward stats sit in a smaller row under Season and stats: leave season and event number blank and the site fills them in when the event is saved to history.
- **Who can play:** whether everyone plays in one bracket or the event is split by division or by tier, the highest tier allowed to play, and an MMR cap for a team's total.
- **Series length:** best-of for early rounds, semifinals, the final, Swiss rounds, and group series. This section is folded away by default; click Series length to open it. New events start with early rounds Bo5, semifinals Bo5, final Bo7, Swiss Bo3 and groups a fixed 3 games, and you can change them for each event. Early rounds and Swiss go up to Bo5, the semifinals and final up to Bo7. Group series can be a fixed 3 games, best of 3 or best of 5.

### Signup types

- **Solo:** players sign up alone and the site builds balanced teams for you.
- **Team:** captains sign up a full team.
- **Mixed:** both. Full teams stay together and solo players are balanced into new teams.

1v1 events are always solo. After players have signed up you can no longer change team size, signup type or how teammates join.

## Running the event, step by step

An event moves through these stages, shown as a row of steps at the top of the Run tab: Draft, Signups open, Signups closed, Team review, Live, Complete. There is no check-in: a player or team that is signed up counts as present. You move forward with the large button at the top of the Run tab. The site makes one move on its own: it closes signups at the signups close time. If the start time passes and the bracket has not started, a banner on the Run tab reminds you.

1. **Open signups.** Press Open signups. Players can now sign up on the home page. Both Schedule fields must be filled in first, and the signups close time must still be ahead.
2. **Signups close.** They close by themselves at the signups close time, 30 minutes before the start unless you changed it. To close them early, press Close signups now. After that, players cannot sign up themselves, but you can still add them (see Late players, withdrawals and removed teams).
3. **Start team review.** Press Start team review. A confirmation box asks you to confirm. If signups are still open, this also closes them.
4. **Fix the teams** (see the next section), then choose a format for each bracket.
5. **Start the bracket.** Press Start bracket.
6. **Report scores** until the final is finished. The event becomes Complete and is saved to history automatically.

While an event is in progress the Run page refreshes every minute and the player page every 2 minutes, and both refresh as soon as you return to the tab, so you do not need to reload.

## Team review

This is where you check every team before the bracket starts. Teams with a problem are flagged with the reason (for example a tier that is too high or a team over the MMR cap). The bracket cannot start until flagged teams are fixed.

- **Swap:** swap two players between teams.
- **Place:** put a waitlisted or dropped player onto a team with an open spot.
- **bench (a small link next to a player):** move a player to the waitlist.
- **rename (a small link next to a team):** change a team name. Names are up to 16 characters.
- **drop team (a small link next to a team):** remove a whole team from the event. Its players are marked dropped.
- **Rebalance affected teams only:** fill the spots left by players who withdrew, and place players added late. Teams that are already full stay as they are.
- **Re-run all:** rebuild every auto-balanced team from scratch. Manual swaps are lost.

In split events, small brackets (fewer than 4 teams) must be merged with a neighbour. Use Merge or Split next to a bracket, or Redo automatic grouping to start over.

Players and teams can still withdraw during team review. When a player leaves an auto-balanced team, a yellow banner says so: press Rebalance affected teams only to fill the gap without touching the other teams. When a full team loses a player, use Place to add a sub, or drop the team.

If you go back to Signups closed, auto-balanced teams are deleted and built again when you restart team review. Full teams that captains made stay.

## Late players, withdrawals and removed teams

Signups close by themselves at the signups close time. After that, staff decide who else gets in, and who is taken out.

- **Adding late players or teams:** from the moment signups close until the bracket starts, use the Add a late player or team box on the Run tab. Enter an RSC ID and press Add player. In team and mixed events you can also enter a team name and the players' RSC IDs and press Add team. The usual rules still apply: highest tier, MMR cap and bracket level. A player added during team review waits under Not on a team yet until you press Rebalance affected teams only.
- **Withdrawals:** players can withdraw themselves on the home page at any time before the bracket starts. A player on an auto-balanced team leaves alone; a full team withdraws as a whole. Teammate invites that nobody accepted are cancelled when signups close, and the team shows as short.
- **Removing a team before the bracket:** use remove team next to a full team in the Teams list while signups are open or closed, or drop team in team review.
- **Removing a team during the bracket:** if a whole team does not show up or stops responding, press remove team next to it in the Teams list. Its results so far stay, and every series it has left counts as a forfeit, so its opponents go through. In a group stage all its remaining group series are forfeited at once. Going back to Team review undoes the removal, along with every result.

You cannot remove a team you are on, or add, move or remove yourself or your teammates. Ask another committee member, an Events Committee Head or an RSC Admin.

## Choosing a format and starting

Pick a format for each bracket before pressing Start bracket:

- **Single elimination:** lose once and you are out. Works for any number of teams.
- **Double elimination:** lose twice to be out. For 3 to 8 teams. The upper bracket winner starts the grand final up 1-0.
- **Groups, then playoffs:** for exactly 8 or 16 teams, in groups of 4 balanced by MMR. Every team plays everyone in its group, and the top 2 of each group go to a playoff.
- **Swiss, then playoffs:** teams play several rounds against similar records. 8 teams advance at 2 wins, 16 teams at 3 wins, and half the field reaches the playoff.

In solo 1v1 events seeds follow tier. In team events seeds are random.

## Reporting scores

### Normal case: players report

1. One team reports the score on the site.
2. The other team confirms it. The result then counts and the winner advances.
3. If they disagree the series is marked disputed. A red banner appears on the Run tab.

### When you need to step in

1. On the Run tab, click the series in the bracket.
2. Enter both scores and press Set result. Or use the forfeit buttons (the team name followed by "forfeits"). Or press Clear result to take a result back.

Series lengths are fixed by the event settings. The score box tells you what is valid, for example a Bo5 winner needs exactly 3 wins. In the double elimination grand final, include the upper bracket team's free first game.

### Changing a result that already advanced a team

Changing a winner resets later series on that path. In Swiss and group stages the site first shows a warning that says exactly what will be redone, and you confirm before anything changes.

## Substituting a player during the event

1. While the bracket is live, find the team on the Run tab in the Teams list.
2. Press sub next to the player who is leaving.
3. Enter the replacement's RSC ID and confirm.

The team keeps its name, seed and results. The replacement must be in the RSC player records with an MMR, and cannot already be on a team. If the new roster would break the event rules, you see a warning and can confirm anyway. A player who leaves keeps credit in history only if their team had already finished a series. Substitutions are not available in 1v1 events.

## After the final

1. The event shows Complete and is saved to history automatically, with stats and leaderboards updated.
2. Press Export .xlsx to download the results as a spreadsheet.
3. When you are ready for the next event, press Clear tournament… and type the tournament name to confirm. History is kept.

Events marked unofficial do not count toward stats or leaderboards. You can change this on the History tab (Make official or Make unofficial) or in Setup under Basics.

## Practice with a test event

A test event is a dry run with made-up players. Nothing from it is saved, counted or shown to the public. Only staff can see it.

1. On the Run tab with no tournament, press Create test event.
2. Fill in Setup (dates are optional for a test), then press Open signups.
3. In the Test event box, type a number and press Add test players. For mixed events you can tick "as premade teams".
4. Press Close signups now, then move through Team review and Start bracket like a normal event.
5. Press Play next round or Play whole bracket to enter random scores. It plays a couple of series at a time and keeps going by itself.
6. When finished, press Clear test event. Every made-up player is removed.

Use a test event to try different formats and team sizes before a real night. You can also practice substitutions, late adds and removing a team in one.

## If something goes wrong

- **The start time passed but the bracket has not started:** the site only closes signups by itself. Press the next-stage button.
- **A score was entered wrong:** click the series, enter the right score and press Set result.
- **A player did not show up:** use sub. Before the bracket starts, use Bench or Swap in team review.
- **A whole team did not show up:** during the bracket, press remove team next to it in the Teams list. Before the bracket, use drop team in team review.
- **Someone wants to play after signups closed:** add them with the Add a late player or team box on the Run tab, any time before the bracket starts.
- **A player's tier or MMR looks wrong:** ask an Events Committee Head or an RSC Admin. They can add an MMR override.
- **You need to reopen a finished event:** ask an Events Committee Head or an RSC Admin. This deletes its results and history.
- **An error message appears:** read it. It usually says what to fix. If it does not, tell an Events Committee Head or an RSC Admin what you were doing.

Every change you make on the Admin page is recorded with your name, so mistakes are easy to trace and fix. If the site says it is down for maintenance, staff can still sign in; everyone else waits until an Events Committee Head or an RSC Admin turns it off. If you see "Too many requests", wait a minute and try again: the site slows down anyone who sends a lot of requests at once.
