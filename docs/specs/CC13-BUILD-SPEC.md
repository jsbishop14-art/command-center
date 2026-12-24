# CC13 build spec: Assistant foundation

Read first: ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md. Section 0 of the handoff is this build's section 0; quote it
in the status file and record its rulings and the pre-authorization in chain.md and CLAUDE.md in the first commit.

## 1. First commits, before any feature

1. **Rules.** Update CLAUDE.md sections 1, 3, 7 and 8 to match the handoff section 2, with the pre-authorization quoted.
   Add CC13 to CC18 to the build order in chain.md.
2. **Stop automatic Actions runs.** Change .github/workflows/ci.yml to manual start only. Keep the jobs.
3. **Local checks.** Add scripts/check-all.sh: lint, type check, generated types in sync, production build, unit tests,
   browser tests, in that order. Each exit code is read on its own, the script stops at the first failure, and it prints
   the commit, the counts and the times. It uses its own database, kanban folder and port 3190, never 3000 or 3100.
4. **Date failures.** Three unit tests fail because they assume November 2026: "an older summary never overwrites a
   newer one" and "the same event delivered twice changes data once" (cc6-ezbinder), and "the dashboard-this-week and
   last-run tiles reflect the run" (cc7-sync). With the clock set to 2026-11-19 all 247 pass. Fix the tests by fixing
   the clock or using relative dates, not by loosening them. Run the unit suite with the clock at today, 2027-01-01 and
   2027-03-15.

## 2. What Josh gets

- **Needs you.** A list at the top of Home, on its own screen in the menu, and as a count on touch screen 1. Each item
  has a title, a source, a job if known, when it arrived, and its buttons. Items leave only by being finished, skipped
  or snoozed to a date and time. Pinned items cannot be snoozed. Items are kept per board, with a searchable history.
  Other builds add to it through one function, and the same source never creates two open items.
- **Settings, Assistant section:**
  - Sweep days and times (default weekdays 12:00 PM and 5:00 PM), with Run now
  - A switch for every feature in the handoff section 6, off by default, each showing what setup it still needs
  - Weekly caps, alert hours (default 7:00 AM to 8:00 PM), quiet days
  - Business card endings, work contacts, group chats, people to leave out (used by later builds)
- **Token meters** on Settings, the Sync popup and touch screen 2, two separate numbers:
  - **Command Center:** tokens this week from real runs, by feature, against the weekly cap. The cap is empty at first,
    which means no cap. One month after the first live run, a Needs you item shows the real weekly use and asks for one.
  - **All Claude use:** the plan's weekly percentage and reset time, with when it was last read.
  - At the cap, Claude calls stop, an item says so, and code features continue. An override lasts until the weekly reset.
- **EZ Binder connection** per EZ-BINDER-CONNECTOR.md, with Connect, Test and Disconnect in Settings.
- **Outage alert.** Command Center calls a heartbeat address from Settings every 5 minutes. The address belongs to any
  free outside monitor, which alerts Josh when the calls stop. The call carries no data. Empty means off.
- **Its own port.** New installs use 3100, and the installer checks the port is free first and names what holds it. An
  existing install keeps its port until reinstalled. Update the tunnel, kiosk and install guides to match.

## 3. How Claude is called

One module makes every Claude call; nothing else may start the command line. Today's live call never reads usage, so the
recorded figure is not real. Fix that.

- Signed in to the plan, API key variables removed, standard input closed, a time limit, no session saved.
- No tools, no MCP servers, no user or project settings loaded: the prompt holds everything it needs.
- A JSON schema for every reply. An invalid reply is retried once, then becomes a Problem; nothing is half applied.
- Read real token counts and the plan percentage from the run's own output (stream-json). A missing field shows "not
  read", never zero or a guess.
- Smallest model that does the job: the current Haiku for sorting, the current Sonnet for drafting. Models are settings.
- Never put message text in logs.

## 4. Must stay true

- Build sessions never touch the installed copy, its data, launchd or the real Messages database, and make no real
  outside calls.
- With every switch off, the app behaves exactly as CC12 does.

## 5. Checks

1. check-all.sh passes, and fails when any one step is made to fail (prove each).
2. Unit suite green at the three clock settings.
3. As Josh and as Christine: reach Needs you and the Assistant settings from the menu; finish, skip and snooze an item;
   a pinned item offers no snooze; a duplicate source adds nothing.
4. Changing sweep times in Settings changes the next run without a restart. A missed time runs once, not once per miss.
5. Meters match a recorded real-shaped run to the token. Missing fields show "not read". The cap stops Claude calls and
   nothing else. The two numbers never mix.
6. EZ Binder stub: connect, refresh, expired token, refused sign-in, a changed tool, and a tool outside the list refused.
7. A static test proves only the one module starts Claude, and only from the sweep, Sync, or a button.
8. Installer dry run: port 3100, busy port reported, existing install unchanged.

## 6. Waits on Josh after landing

Turn on nothing yet. The go-live guide comes in CC18.
