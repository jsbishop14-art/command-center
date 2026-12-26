# Going live with the Assistant

Do these steps in order on the Mac mini. Each step says what to do and what you should see. If you see something else, stop
at that step and tell Claude what you saw. Nothing later depends on being fast.

Steps 1 to 6 take about two hours of your time, plus one day of waiting in step 1. Step 7 is spread over about two weeks, and
step 8 runs beside it. Everything is off until you turn it on, and every switch can be turned off again.

"Settings, Accounts" means: open Settings at the foot of the menu and press Accounts in the list on the left. The other
categories work the same way. You can also type a word in **Search settings**. A number beside a category is how many
features there are on and not finished.

## Step 1. Move to port 3100, then test for 24 hours

Nothing else is turned on until this passes. The details are in docs/guides/beside_another_build.md.

| Do this | You should see |
| --- | --- |
| Settings, This Mac, Updates. Press **Check for updates now** | The live version is the CC20 one, or a later one. If it is older, wait a few minutes and look again |
| Do "Moving from port 3000 to 3100" in that guide | The installer lists what it changed. The app opens at `http://localhost:3100` |
| Restart the touch screen window | The touch screen shows as before |
| Make sure the other build uses the shared lock (same guide) | Its own notes say it does |
| Do "The 24-hour test with both running" in that guide | All four lines at its end are true |

If the 24-hour test fails, press Pause in Settings, This Mac, and tell Claude.

## Step 2. The outside monitor

If this Mac stops, Command Center cannot tell you. A free outside monitor can.

| Do this | You should see |
| --- | --- |
| Make a free account at a heartbeat monitor, for example healthchecks.io | A page to add a check |
| Add one check. Expected every 5 minutes, with 10 minutes of grace. Send alerts to your phone or email | An address that starts with `https://` |
| Settings, This Mac, **Outage alert**. Paste the address and press Save | "Saved" |
| Turn on **Outage alert** under Features | Within 5 minutes: "Last call", the time, and "answered" |
| Press **Pause Command Center**. Wait 20 minutes | The monitor alerts you |
| In Terminal: `sh ~/command-center/scripts/service.sh start` | The monitor says it is back |

## Step 3. Turn on the live connections, and connect Google again

Until now the app may have shown sample data. Three lines in one file make it use the real services.

1. In Terminal, find the file:

   ```
   ls ~/.commandcenter/env ~/Library/Application\ Support/CommandCenter/env
   ```

   One of the two is listed without an error. That is yours.
2. Open it, for example `open -e ~/.commandcenter/env`. Add these lines at the end if they are not there, and save. Change
   nothing else: the file also holds the app's secret key.

   ```
   CC_LIVE_FEEDS=1
   CC_LIVE_AI=1
   CC_LIVE_GITHUB=1
   ```

3. Still in Terminal, type `claude` and press Return. You should see Claude start without asking you to sign in. If it asks,
   sign in with your own plan. Type `/exit` to leave.
4. For the build status, make the GitHub token in docs/guides/github_token.md and save it in Settings, Software builds. You should see
   "set" and its last four characters.
5. Restart the app: `launchctl kickstart -k gui/$(id -u)/com.bishop.commandcenter.app`. Settings opens again after a few
   seconds.

Then connect Google (docs/guides/google_connect.md). If you connected some of these before, press Connect again on the
ones marked "again", because they need a permission they did not have.

| Connection | Where | What Google asks, and why |
| --- | --- | --- |
| Gmail, again | Settings, Accounts | Read mail: to find what needs you, receipts, packages and trips. Drafts: for Draft reply. Send: for your own summary and the receipts you approve, to the two addresses you set and no other |
| Josh work calendar, again | Settings, Calendar and day | Change events: to add a time both sides agreed on. It invites nobody and leaves events with other guests alone |
| Josh personal and Christine | Settings, Calendar and day | Read events: for the day plan and the touch screen. Christine signs in to hers |
| Intake mailbox | Settings, Inbox and Kanban | Read mail: notes, packages and trips sent there |
| Permit tracker | Settings, Jobs and permits | Read sheets: Google has nothing smaller. The app opens the one tab you choose (docs/guides/jobs_and_day_setup.md, section 3) |

You should see your real events in Today after you press Refresh, and no Google line on the Problems screen.

Publish the consent screen, or Google signs you out every 7 days. Two steps, in this order:

1. Let Google's two pages through, below. You should see both pages in a private window, and still be asked for the PIN on every
   other address.
2. Do "Publish it" in docs/guides/google_connect.md, step 3. You should see "In production" on Google's Audience page.

If the sweep or a calendar stops with an error from Google, **Problems** says why and has a button to the place that fixes it.

**Let Google's two pages through.** The home page and the privacy page name nobody and show nothing from the app. Use your own web
address in place of `command.yourhome.example`. In the Cloudflare Zero Trust dashboard, open **Access**, then **Applications**:

1. Press **Add an application**, then **Self-hosted**.
2. Name it `Command Center public pages`.
3. Add the address `command.yourhome.example` with the path `about`.
4. Add a second address, `command.yourhome.example` with the path `privacy`.
5. Add a policy with the action **Bypass** that includes **Everyone**.
6. Save.
7. Open `https://command.yourhome.example/about` in a private window. You should see "One place for work and home".
8. Open `https://command.yourhome.example/privacy`. You should see "Privacy policy".
9. Open `https://command.yourhome.example` in the same window. You should still be asked for the PIN. If you are not, delete the
   application you just made and tell Claude.

To have Command Center on the Dock, the taskbar and your iPhone: docs/guides/install_app.md.

**Which mail is read:** only Gmail and the intake mailbox connected here. Christine's own Gmail is not read, so packages and
trips she books herself do not show.

## Step 4. Connect EZ Binder

| Do this | You should see |
| --- | --- |
| Settings, Needs you and sweep. Turn on **Needs you list** | Needs you in the menu |
| Settings, Accounts. Turn on **EZ Binder connection** | A Connect button on that card |
| Press **Connect** and sign in to EZ Binder | "Connected" |
| Press **Test** | "Connected. EZ Binder lists" and the number of jobs. Compare it with EZ Binder |

If it says "Practice only", the installer has not been run since CC13. Go back to step 1.

## Step 5. The Mac's permissions, then the tests

Everything here is in docs/guides/texts_setup.md. Do its sections in this order:

| Do this | You should see |
| --- | --- |
| Section 1, on your iPhone: same account, **Text Message Forwarding**, calls on other devices | The Mac mini is switched on in both lists |
| Section 2, on the Mac | Your recent texts show in Messages |
| Sections 3 and 4: turn on Texts screen, Missed calls and Send approved replies, enter your number, give Full Disk Access and Automation, press **Check** | Every line says Ready |
| In Terminal: `cd ~/command-center`, then `scripts/messages/selftest` | The same checks, and the times of your five newest threads. No names, no messages |
| `scripts/messages/selftest --send-to-me` | One text to yourself arrives, and the test says it arrived |
| Section 6, voicemail. Compare two with your iPhone | The same words and length |

Leave section 7 (reporting spam to Apple) for the end of step 7.

## Step 6. Fill in the settings

All in Settings, each on the card of the feature that uses it. Save shows once you change something. Type only the last 4 digits of any card or account.

| Fill in | Guide |
| --- | --- |
| Texts and calls: work contacts, group chats, and people who must never be read | docs/guides/texts_setup.md |
| Calendar and day: **Alert hours** and quiet days | They start at 7:00 AM to 8:00 PM |
| Needs you and sweep: **your work address** and the **delivery person** | docs/guides/sweep_setup.md, section 2 |
| Money and receipts: **business card endings**, the **accounting receipt address** and the **accounts** for the statement audit | docs/guides/receipts_and_audit_setup.md, section 1 |
| Calendar and day: the **address where your day starts**. The times on that screen and on Jobs and permits are filled in | docs/guides/jobs_and_day_setup.md, sections 1 and 2 |
| Jobs and permits: the **link** and the **tab** of the permit tracker | docs/guides/jobs_and_day_setup.md, section 3 |
| Claude use: the **Weekly cap**, if you want one | Empty means no cap |

You should see "Saved" each time. If a contact you typed matches nobody, Settings names it.

## Step 7. Turn the features on, a few at a time

In Settings. A feature that is on and not finished says **Finish**, and what it still needs. Turn on one group, use it for the days
shown, then go on. If one is wrong, turn that one off and tell Claude.

| Group | Turn on | Then look at | Days |
| --- | --- | --- | --- |
| A | Token meters, Repeating reminders, Shared lists, Hand to the other person | Put in two real bills. Add to Groceries from your phone and see it on Christine's | 1 |
| B | Crew schedule check, Missing daily logs, Build status | At 3:30 PM: an item only if nobody is on tomorrow's schedule | 2 |
| C | Day plan, Prep brief, Morning brief, Weekly preview, Permits, Punch items | The brief at 6:30 AM under **Morning brief** on Home and in your email. Compare one drive time with Maps | 2 |
| D | Packages, Overdue invoices, Estimate follow-ups, Statement audit | Compare the invoice list with EZ Binder | 2 |
| E | Receipts and **Scheduled sweep** | After 12:00 and 5:00 PM: your receipts, each waiting for your yes. The first job receipt you confirm shows in EZ Binder's review queue | 3 |
| F | Urgent text alert | One text when a client with an active job has waited 2 hours | 2 |
| G | Text and email sweep, with Promises, Leads, Appointments and deliveries, Summary and approvals by text, Reply learning, Spam by confirmation, Change orders and bids, Payments, Trips, Daily recap | See below | |

**Group G is last, because it starts with the 60-day review.** Pick a quiet hour:

1. Turn on the features in group G.
2. In Settings, Needs you and sweep, press **Run now**. You should see it finish within a few minutes. Look at the token meter before and
   after: this first run is the biggest one.
3. Open **Summary**. You should see one list of what it found in the last 60 days. Nothing on it has been done yet.
4. Approve all of it, or one line at a time. Approving never sends a reply.
5. After the next scheduled sweep you get one summary text. Answer it with a number to try it.
6. Open **Trips**. Say "It is mine" or "Not mine" to each trip it asks about.

Then, if you want it, do section 7 of docs/guides/texts_setup.md and turn on **Report spam in Messages** and **Report spam
voicemail**. Leave replies that send by themselves off until you have seen ten in a row go out unchanged.

## Step 8. Retire the old scheduled checks, one by one

You have eight scheduled checks in Claude that this app replaces. **The app cannot stop them.** Settings, Claude use, **Old
scheduled checks** tells you when you can.

| Old check | Replaced by |
| --- | --- |
| Receipts to accounting | Receipts |
| Calendar sync from email | Text and email sweep, with Appointments and deliveries |
| Nobody left waiting | Texts screen, with Text and email sweep |
| Morning brief | Morning brief |
| Monday weekly preview | Weekly preview |
| Next day schedule check, and its email | Crew schedule check |
| Build watch | Build status |
| Permit check | Keep it. See the city test below |

Each evening at 9:00 PM the app notes whether each replacement ran that day with no problem. It cannot know whether what it
said was right. So for each one:

1. While both run, compare them. If the new one missed something or was wrong, press **It was wrong**. The count starts again.
2. After 5 working days in a row the line says **Ready to stop**.
3. In Claude, open your scheduled tasks and pause the old one. If you cannot find it, tell Claude its name and ask it to
   pause it. Pause it, do not delete it, for the first month.
4. Press **I stopped it**. The line says "You stopped it" and the day.
5. If you miss it, start the old one again in Claude and press **It is running again**.

While both run, you get some things twice, and the old receipts check can forward a receipt that you also confirm here.
Retire **Receipts to accounting** first.

**The city test, for the permit check.** For 10 working days, look at the Permits screen. Stop the old check only when both
are true:

- Every open permit shows something under **City says**. "Not available" for even one city means no.
- What it says matched the city's own page every time you opened it.

Otherwise keep the old check. There is no button for this one, because the app cannot judge it.

## Step 9. Make the repo private

Do this last. The repo is public now. When it is private, the Mac needs a GitHub sign-in, or updates stop.

1. In Terminal: `gh auth status`. You should see "Logged in to github.com" and your account. If not, run `gh auth login`, choose
   GitHub.com, HTTPS, and sign in with the browser.
2. Run `gh auth setup-git`. It prints nothing. It lets the updater use that sign-in.
3. The token from step 3 must include the command-center and build-control repos (docs/guides/github_token.md, step 4 there).
4. On github.com, open the command-center repo, **Settings**, scroll to **Danger Zone**, **Change visibility**, **Make private**. Do the
   same for build-control.
5. Test it. In Terminal:

   ```
   cd ~/command-center
   GIT_TERMINAL_PROMPT=0 git fetch origin main && echo "The Mac can still read it"
   ```

   You should see "The Mac can still read it". If it asks for a name or shows an error, do 1 and 2 again.
6. Settings, This Mac, **Check for updates now**. You should see a new time for the last check and no failure.
7. Open **Builds** in the menu and press Refresh. You should see the Command Center project with no error.
8. Open the repo's address in a private browser window. You should see GitHub's 404 page.

If 5 or 6 fails and signing in again does not help, make the repo public again the same way. Updates then work as before.

## After go-live

- **Problems** is the one screen to look at when something seems quiet. Every connection that stops says so there.
- To stop everything the Assistant does, turn its switches off. Your lists, reminders and history stay.
- To pause the whole app: Settings, This Mac, Pause Command Center.
