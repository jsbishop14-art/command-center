# Notes for the next Command Center build

Collected while Josh tests CC18 (live since 2026-12-25). Specs written 2026-12-25: CC20-BUILD-SPEC.md (section 4) and
CC21-BUILD-SPEC.md (sections 1 to 3), after Josh said "proceed to build". Section numbers below are not spec sections.

## 1. Josh's decisions, verbatim

- Josh, 2026-12-25 (Mac chat session): "i wanted this to be a software the run locally and can be added to the bar at the
  bottom of the mac. then the windows pc and iphone remotely connect and also act like a native software"
- Josh, 2026-12-25, choosing option A (installable app: Dock and Applications on the Mac, taskbar and Start menu on the
  Windows PC, Home Screen on the iPhone, each in its own window, no store, no cost) over B (separate native apps): "ill go
  with a now but might switch to partially b later. i like the idea of a native software for the mac and windows
  machines. im not doing anything with the native iphone app for now. before we build these, lets finish testing so any
  updates can be built at the same time"

Background: COMMAND-CENTER-HANDOFF.md says "Locally hosted desktop software, not a hosted website. A desktop window on
the Mac mini and on Josh's Windows PC". CC1 chose a browser in app mode (CC1-status D-2) and no build added a Dock icon.
Mobile was "held until the build is complete". Leave room for native Mac and Windows apps later (option B, partly).

## 2. Found during setup

- **Installer port move misses a two-line plist.** scripts/install-mac.sh reads OLD_PORT with a one-line sed
  (`<key>PORT</key><string>N</string>`). The installed app plist had them on separate lines, so on 2026-12-25 the move
  from 3000 to 3100 skipped step 4b: the tunnel's `~/.cloudflared/config.yml` kept `localhost:3000`. The chat session
  changed that one line by hand before running the installer (old file kept as config.yml.before-port-3100). Fix the
  detection and add a test with a multi-line plist.
- **No touch-screen launcher file** (`~/start-touch.command`) was found on the Mac, so the port move had none to change.
- **EZ Draft does not take /Users/Shared/heavy-work.lock yet** (an EZ Draft ticket, not this repo). Needed before the
  24-hour test in assistant_go_live.md step 1. EZ Draft is paused until Josh resumes it.

## 3. Found during Josh's testing

- **Public home page and privacy policy, for publishing the Google consent screen.** Google's Audience page blocks
  "Publish app" (still Testing, so every Google sign-in expires after 7 days): "Valid app name, support email, homepage
  url, and privacy policy url are required for switching the app to external production mode." Both links must be on an
  authorized domain: worthpropops.com (registered at Cloudflare 2026-11-19, serves only the tunnel today). The Google
  Cloud project is under Josh's personal Google account; 4 accounts connect (Josh personal, Josh work, Christine, the
  intake mailbox). Josh, 2026-12-25, choosing "B" (add the pages to Command Center in the next build) over a Cloudflare
  Pages upload now or staying in Testing: "B / keep family name out of it". So: no family name on either page. The pages
  must open without the Cloudflare Access PIN (an Access bypass for those two paths; say so in the go-live guide) and
  without a Command Center sign-in. Terms of service are not required. Until this lands, Google feeds need Reconnect
  every 7 days.
- **EZ Binder refuses Command Center's sign-in** (go-live step 4, 2026-12-25). EZ Binder answered: "This sign-in request
  didn't come from Claude (claude.ai), so EZ Binder won't connect it." The connector contract (EZ-BINDER-CONNECTOR.md)
  marked this "Not proven". The account used does not matter; EZ Binder checks the client. Josh: EZ Binder "is my
  software". The fix is on the EZ Binder side: allow Command Center as a client (its registration with redirect
  `https://command.worthpropops.com/api/auth/ezbinder/callback`), or give it its own key. EZ Binder's code is not on this
  Mac or under jsbishop14-art on GitHub. Until then the EZ Binder connection switch stays off. The older CC6 API-key
  client (ez_binder_api_key is set) is untested.
- **scripts/messages/selftest looks for the wrong database.** It defaults APP_DB to
  `~/Library/Application Support/CommandCenter/cc.db`; this Mac's install uses `~/.commandcenter/cc.db`
  (CC_CONFIG_DIR). So `--send-to-me` said "enter your mobile number" although `texts_my_number` is saved, and
  `--report-junk` / `--report-voicemail` would have the same problem. Setting CC_DB_PATH alone does not help: any one
  CC_* place variable switches the script into test mode and points every other place at /nonexistent. Fix: read the
  app's real config folder (as the installer does) and keep test mode separate from CC_DB_PATH. Workaround used
  2026-12-25: set all five variables (CC_MESSAGES_DB, CC_CALLS_DB, CC_VOICEMAIL_DB, CC_OSASCRIPT, CC_DB_PATH).
- **Token meter is hard to find (Josh, 2026-12-25: "i dont see the meter anywhere convienent").** It shows only in
  Settings → Assistant → Token meters and in the Sync button's panel. It read 0 correctly: `claude_calls` had no rows,
  because no Claude-using feature had run yet. Next build: put it somewhere Josh sees every day (Home or the top bar),
  Settled 2026-12-25: Home side column, see section 4.
- **Sweep's Google error hides the reason.** The sweep stopped twice on 2026-12-25 (12:00 scheduled, 16:37 Run now) with
  "Google answered with an error (403)". `src/lib/mail/api.ts` throws away Google's answer, so the app cannot say why
  (Gmail API not turned on in the Cloud project, or a permission left unticked at Connect). Fix: keep Google's reason and
  show it on Problems with what to do.
- **Josh's Google Cloud to-do, tabled until after the fix build (Josh, 2026-12-25: "table this until after the fix
  build and ill do all cloud.google things at the same time").** (1) Check the Gmail API is turned on, then Run now on
  the sweep. (2) Publish the consent screen with the new home and privacy pages, so sign-ins stop expiring every 7 days.

## 4. New look: Home and Settings (chosen 2026-12-25)

Mockups, with made-up data: docs/mockup/HomeNew.dc.html, docs/mockup/HomePanels.dc.html (what each pill opens) and
docs/mockup/SettingsNew.dc.html. For Home and Settings they replace Main.dc.html as the layout to follow.

### Josh's words

- Josh, 2026-12-25: "settings should be broken into categories and all items that have a corresponding piece should be
  close to each other." and "i dont like the look overall look or layout."
- Josh, 2026-12-25, on two of the mockups: "a3 has a good feel. it feels like a modern app but the sidebar should be
  different color so it stands out. i like how it highlights 1 item at the top to make it prominent and easy to address.
  i like how its broken into clean tiles with a snapshot on the side column." and "a2 is nice how to shows the whole week
  and business overview and has simple action buttons for the "needs you" section"
- Josh, 2026-12-25, answering three questions "a / a / a": the side menu is indigo; the week of jobs goes below the Needs
  you tiles; the combined mockup (HomeNew) is the look to build from. "make sure settings is reorganized as well."

### Home, top to bottom

- Dark indigo side menu, grouped: Work, Messages, Home, then Builds, Problems, Settings at the bottom.
- A row of pill buttons between the greeting and the first tiles. Josh, 2026-12-25: "add a row of pill buttons between "good
  morning josh. five things need you" and the first row of tiles. these buttons should be things like "last summary" and
  inbox notes"."
  - The pills: Last summary, Inbox notes, Morning brief, Awaiting reply, Missed calls, Look up a number. Josh, 2026-12-25, on
    a suggested Groceries pill: "remove groceries".
  - Pressing one slides a panel over Home from the right, with the item's own buttons and a link to its full screen. Closing
    it leaves Home where it was. Josh, 2026-12-25: "2. a".
  - A count shows only when something is waiting. A pill whose feature is switched off is left out. Last summary and Missed
    calls never show for Christine.
- One Needs you item opened up at the top with its buttons, then the next four as tiles. Every tile has one action button
  and Later.
- Side column: Today, Money, and Claude this week. This settles where the token meter goes (section 3).
- This week below the tiles: a row for each job, then Work, Personal and Christine, for 7 days from today, with days that
  have no crew marked. "Two weeks" shows the longer view.

### Home on the phone

Mockup, with made-up data: docs/mockup/HomePhone.dc.html.

- Josh, 2026-12-25: "only build the phone home screen. this will have to be simplified. home on phone should only have key
  items. today, permits, pill buttons last summary inbox notes morning brief and awaiting rely. week schedule."
- In his order, and nothing else: Today, Permits, the four pills, the week. A menu button reaches every other screen. The
  pills open the same panels as on the desktop, full width.
- The week starts tomorrow, since Today is above it. A strip of days shows one day at a time, All shows every day, and a dot
  marks a day with a problem or a question.

### One week from every calendar, with no repeats

- Josh, 2026-12-25: "on the week schedule, it should be everything, not just jobs this week. this should combine ez binder,
  personal schedule, work schedule, and christines schedule. There will be repeated items between my work schedule and ez
  binder. there needs to be a safeguard that filters to make sure there are no duplicates."
- Every row says which calendars it came from. Rules proposed for the spec, all in code, never Claude:
  1. Joined for certain: both were made by the app for the same item (it keeps EZ Binder's id and the calendar event's id).
  2. Joined: same day and same job, with start times within 15 minutes and a shared word for the work. Across the Google
     calendars: same title, start and end.
  3. Not sure (same day and job, but the times or words do not match, or one has no time): both show under "Same thing?" with
     Same and Different. The answer is kept and not asked again unless one of them moves to another day or time.
  4. Never joined: different days, or two different jobs.
- Nothing is dropped silently. A joined row opens to show each calendar's own wording, with "Not the same, show both". If a
  joined pair later stops matching, both show again. The join is for display only and changes no calendar and no EZ Binder record.
- Tests to require: each rule, a pair that must not join, two visits to one job on one day, an all-day EZ Binder task beside
  a timed work event, a moved event, and a control where the rule is switched off and the repeats show.
- Today in the code: stopsBetween (src/lib/day/stops.ts) joins only an exact title, start and end within one person's
  calendars, and never looks at EZ Binder. The stored EZ Binder tasks (ezb_tasks) have dates and no times, so rule 2 needs
  the times from the connector's get_schedule; its real answer is not yet seen.
- Depends on EZ Binder accepting Command Center's sign-in (section 3). Until then the week can show only the Google calendars,
  and it must say that EZ Binder is missing.
- Josh, 2026-12-25, on UI-ASK-11: "A. the schedule change applies to desktop as well. both should show the same combined
  calendars with a duplicate protection."

### Settings

Eleven categories down the side, one shown at a time, with a search box across all of them. The separate Keys and Assistant
sections go away: each key, number, time and address sits in the card of the feature that uses it.

| Category | Cards |
| --- | --- |
| Accounts | EZ Binder connection, Google sign-in, Your Gmail |
| Needs you and sweep | Needs you list, Text and email sweep (with its schedule), What the sweep looks for, Appointments and deliveries, Summary and approvals by text (with Daily recap), Reply learning (with replies that send without asking) |
| Texts and calls | Texts screen (number, contacts, macOS check), Urgent text alert, Send approved replies, Missed calls (with Voicemail), Spam by confirmation (with both reporting switches and self-tests), Phone lookup (keys and scoring) |
| Jobs and permits | Crew schedule check, Missing daily logs, Punch items, Permits (with its Google account and sheet) |
| Money and receipts | Receipts (card endings, accounting address), Statement audit (accounts), Payments, Overdue invoices, Estimate follow-ups |
| Calendar and day | Calendars (with weather zip), Day plan with drive times, Morning brief (with Weekly preview), Prep brief, Alert hours |
| Home and family | Repeating reminders, Shared lists, Hand to the other person, Packages, Trips |
| Inbox and Kanban | Notes by email or text, iPhone Shortcut, Nudge message, Kanban access |
| Software builds | Projects (with the GitHub token), Build status, Build budget |
| Claude use | Token meters (with the weekly cap), Claude models, Old scheduled checks |
| This Mac | Updates, Touch screen, Outage alert, Pause Command Center |

- Checked against main at e16fcc5: all 40 feature switches and all 11 keys have a place.
- A switched-on feature that still needs something says so on its card, and its category shows a count.
- Save appears on a card once something in it changes.

### For the spec to keep or settle

- Links into Settings (`/settings#assistant`, `#texts`, `#jobs-day`, `#audit-accounts`) must open the right category.
- Who may see and change what stays as in CLAUDE.md section 7. The item opened up at the top of Home must never come from
  Josh's messages when Christine is signed in or the Bishops board is showing.
- The mockup font is Outfit, loaded from Google. The app makes no outside font call, so it needs a copy kept in the app.
- The menu joins some screens under one entry (for example Texts and calls). Josh, 2026-12-25, "2. a": each opens one screen
  with tabs across the top. A tab a person may not see (CLAUDE.md section 7) is left out for them.
- Kanban in progress, the projects grid, trips, and things handed to the other person come off Home and are reached from the
  menu. Josh, 2026-12-25: "3. b".
- Handed-over items show only on Home today, with Take back and OK. They need a new place: a tab under Lists and reminders,
  beside Trips (decided without asking, can be changed).
- Not drawn yet: the other screens, the touch screen, and other screens at phone size.
