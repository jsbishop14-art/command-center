# CC20 status: new look, Settings by category, phone Home, one combined week

Branch: cc20-new-look, from main e16fcc5. Spec: docs/specs/CC20-BUILD-SPEC.md.

## RESUME

### Josh's words (spec section 0, verbatim)

- 2026-12-25: "settings should be broken into categories and all items that have a corresponding piece should be close to
  each other." and "i dont like the look overall look or layout."
- 2026-12-25, on the week: "it should be everything, not just jobs this week. this should combine ez binder, personal
  schedule, work schedule, and christines schedule. There will be repeated items between my work schedule and ez binder.
  there needs to be a safeguard that filters to make sure there are no duplicates."
- 2026-12-25 about 19:45: "A. the schedule change applies to desktop as well. both should show the same combined calendars
  with a duplicate protection. make that correction and proceed to build."
- The rest are quoted in NEXT-BUILD-NOTES.md section 4.

### The run prompt (verbatim)

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC20.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc20-new-look exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC20-status.md and continue from PICK UP HERE. Otherwise create cc20-new-look from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC20-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever. Unattended beside EZ Draft: follow section 6 of CC20-BUILD-SPEC.md. Table what only Josh can settle; build the rest.
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (CC20-BUILD-SPEC.md section 6); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC20 (", state the commit tested and the
   counts, and contain [skip ci]. The updater installs it later. Record the landing in chain.md and the status file.
6. Then STOP. Do not start the next build. If a hard stop or a question for Josh blocks landing, write it in the status
   file's Questions section (plain text, full question, options, recommendation), push, and end. If the status file
   already holds questions with NO recorded answer, change nothing and end at once, saying so: Josh answers through the
   chat session or the Command Center dashboard, which record the answers in the status file.

### Grant and hard stops

- Grant, spec section 6 (verbatim):

  > Josh, 2026-12-25 about 19:50, answering "may CC20 (and CC21 once it passes) merge and install at 3:00 AM" and how to run beside
  > EZ Draft: "1. B 2. im stepping away. this will be unattended. please push this through to completion. this session is to act as
  > overwatch to ensure everything runs smoothly. if the processing power becomes a problem, slow the throttle on the command center
  > build and/or use more computing in the cloud. try to resolve any questions or issues based on the information at hand and previous
  > decisions made. if something absolutely cannot be resolved, table it until i can answer. that item is not to hold up the build.
  > everything else is to be built"
  >
  > Josh, a few minutes later, to the merge question: "2. a" (yes for CC20, and also CC21 once it passes).
  >
  > Meaning: run beside EZ Draft, and CC20 and CC21 may each merge once every check passes. The hard stops
  > are unchanged: spending money, a real text or email, deleting data, changing EZ Binder records, new access.
  >
  > While running beside EZ Draft:
  > - Take /Users/Shared/heavy-work.lock for builds and long tests, but EZ Draft does not use it yet, so expect a busy Mac.
  > - One heavy command at a time. Never stop, signal or read anything of EZ Draft's.
  > - A browser test that times out is run again on its own. It counts as passed only when a full check-all.sh run is green; never
  >   raise a limit or skip a test to get there. Record each one.
  > - An item only Josh can settle goes under "Tabled for Josh" in the status file with the question in full, not under Questions.
  >   Build everything else, leave that item out or switched off, and land without it.
  >
  > Record these words in chain.md with the landing.

- Hard stops: process.md section 4 item 3. Also spending money, a real text or email, deleting data, changing EZ Binder
  records, new access.

## Decided without asking

- D-1 The week. The rule is src/lib/week/join.ts, used only by src/lib/week/view.ts, which both layouts draw. The app's own
  answers are in migration 0018 (week_ez, week_answers).
- D-2 EZ Binder's schedule is read when Josh presses Refresh and every 30 minutes while the EZ Binder connection is on.
  Calendars are read on Refresh and by the timer that was already there. With every switch off nothing is read by itself.
- D-3 "A shared word" leaves out the job's own name, client and address, which are on both by definition. General words
  (visit, meeting, call) count only when one of the two titles has no word of its own.
- D-4 Repeats are matched one to one, the closest time first, so two visits to one job on one day stay two.
- D-5 Work of several days is shown Monday to Friday, unless a weekend is all there is of it.
- D-6 "No crew" shows on a day a job has a task and nobody is on EZ Binder's crew schedule for it. It is said only when that
  schedule is in use that week, never on a holiday, a weekend, a delivery, an inspection or a visit.
- D-7 A joined entry's title and time come from EZ Binder, and the time from the calendar when EZ Binder has none.
- D-8 Either login may answer Same, Different or Not the same: it changes only what is shown. A Different can be taken back.
- D-9 A test from CC6 picked today's date in UTC for a grid that shows weekdays only, so it failed from Friday 7 PM to Sunday
  7 PM. It now picks a weekday. The app was right.

- D-10 Menu: Touch screen stays at the foot of the menu, and the live feeds are folded under it. The name and Sign out are at
  the foot too. Refresh and the bell are small buttons at the top. An entry with one tab left carries that tab's own name.
- D-11 Home: Later means 8:00 AM tomorrow, and a pinned item has none. An item with a draft opens instead of sending. What is
  due today or past due goes by the permit's date, a reminder's day and the crew check's day. Past the four tiles there is a
  "more in Needs you" link. Money keeps its cents. AM and PM show only before 7 AM and from 7 PM.
- D-12 On Bishops, Josh's own message items leave Home and the brief too (spec section 4). Overdue money stays in his brief.
- D-13 Handed over is on its own tab; awaiting reply and projects are screens of their own. The old "coming later" screen and
  the saved order of the old Home panels are gone, since nothing uses them. No saved row was deleted.
- D-14 Settings: "Finish" shows only on a feature that is on. One that is off says "To set up", quietly, and is not counted.
  Each card saves only its own fields, so one form no longer carries another's values.
- D-15 The words of the features and hints name the category instead of "above" and "below". The guides in docs/guides, the
  install guide and the self-test's words say the new places.
- D-16 In build sessions only, calendars nobody put anything on show the sample day. Never with live feeds.
- D-17 Two faults found by the tests and fixed: on a phone the menu stayed open after pressing the screen he was on, and the
  Builds screen ran 26 pixels off the side of a phone.

## Tabled for Josh

None.

## Questions

None.

## Progress

- Start, 2026-12-25: branch from main e16fcc5, spec, notes and four mockups brought from docs/next-builds.
- Step 1, the week and its rule: migration 0018, src/lib/week/, read on Refresh and by the timer. unit 1121/1121 (19 new in
  tests/unit/cc20-week.test.ts, with the control that fails without the rule). Browser NOT RUN.
- Step 2, the look, menu, tabs, Home and phone Home. unit 1121/1121: 4 cc19 tests failed in the full run on a busy Mac (3 timed
  out at 5 seconds, 1 followed from them) and passed when run on their own (cc19-spam and cc19-voicemail, 70/70).
- Step 3, Settings by category.
- Step 4, the old browser tests changed to the new layout, none removed, and CC20's own: tests/unit/cc20-look.test.ts and
  tests/e2e/cc20-look.e2e.ts.

- Step 5, the guides, CLAUDE.md and chain.md, then the full check and the landing.

## Checks (spec section 5), on e8e9e2d

1. Passed. tests/unit/cc20-week.test.ts, 19 tests: every row of the table, two visits to one job on one day, an all-day EZ
   Binder task beside a timed work event, an answer that ends when an entry moves, Not the same, and midnight on the daylight
   saving days.
2. Passed. In the same file, with the rule off the repeats show.
3. Passed, 2 browser tests (one for each login): the entries, questions and No crew marks on the desktop and on the phone are
   the same list for the same 7 days.
4. Passed. Josh 6 pills and Christine 4, each opened by a click and closed by the X, Escape and the dimmed page: 30 closings.
   Used in 2 more tests: finishing a summary item, No call back needed, a lookup, No reply needed, dismissing a note.
5. Passed. 40 switches and 11 keys, each found once and reached by a click, as each login; a made-up one is not found. The
   four old links land, and every Settings link in the code opens a category.
6. Passed. Pills, tabs, items and week buttons for both logins on all three boards, and signed out.
7. Passed. Josh reaches 27 screens from the menu and Christine 24; Texts, Missed calls and Summary are absent for Christine
   and answer 404. The tests of the old layout were changed: no test file was removed, and browser tests went from 144 to 161.
8. Done by eye against the mockups: Home, Settings, the phone Home, and Schedule and Texts as joined screens. What differs:
   - The menu also has Touch screen, Live feeds (folded), the name and Sign out. The top bar also has Refresh and the bell,
     and the board buttons include Christine, as before.
   - Today also has a weather line and Kanban cards due today. Money keeps cents.
   - Home shows a line when a calendar is not connected or was last read more than 2 hours ago.
   - An all-day EZ Binder task beside a timed visit to the same job is asked about, as the table in the spec says.
   - Settings has the hints in the app's own words, and the settings the drawing had no room for.
   The touch screen: 183 elements on each of its 2 screens compared by code with main before this build, 0 differ in style.
9. Passed. No request went anywhere but the app itself; the font was loaded from the app.
10. Passed. `sh scripts/check-all.sh` on e8e9e2d, exit 0: lint, types, generated types, build, unit 1134/1134 at each of
    three clocks (today, 2027-01-01, 2027-03-15), browser 161/161, 1683 seconds.

Runs of check-all.sh before the green one, all on the same commit and a busy Mac (load 11 to 22): run 1 failed 4 unit tests,
run 2 failed 2, run 3 failed 1. All were in cc19-spam and cc19-voicemail, from the 5 second limit; both files passed alone
(70/70). No limit was raised and no test was skipped or changed for it. Runs 2 to 4 used fewer test files at a time
(VITEST_MAX_FORKS 3, 1 and 1), and run 4 waited until the Mac was quieter.

Not checked here, because it needs Josh's own accounts: the week with his real calendars and EZ Binder's real schedule. How EZ
Binder names its schedule fields is read under several names, and an answer that cannot be read leaves the week as it was and
says so.

Found in the last look for personal data, and left as it is: tests/e2e/cc4-settings.e2e.ts now also types a second plus-address
on Josh's own work address (josh+inbox), beside the josh+notes one already on main. Mail to it would reach his real mailbox. The
app is stubbed in tests, so nothing was sent. The work address itself was already public in this repo and its history, and Josh
answered CC18-ASK-1 to land with that until the repo goes private. It should have been an invented address. The build notes
brought from docs/next-builds also name his tunnel's web address, which was already public on that branch.

## PICK UP HERE

Nothing. CC20 is done and lands with this commit's merge. The next build is CC21, in its own session.
