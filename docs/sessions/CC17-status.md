# CC17 status: jobs and the day

Branch: cc17-jobs-day. Spec: docs/specs/CC17-BUILD-SPEC.md. Plan: docs/specs/ASSISTANT-HANDOFF.md.

## RESUME

### Josh's words

The spec has no section 0 of its own. The words behind it are in ASSISTANT-HANDOFF.md section 0. The ones that decide this
build (verbatim, Eastern time, 2026-12-24):

- 06:41: "i want this to run for free besides the claude tokens and i want to minimize the token consumption by making as
  much as possible run with algorithms."
- 06:59: "this console will be my main interface because countless tasks and schedules in the claude interface are missed"
- 07:25: "drive time should factor traffic/time of day"

### The run prompt (verbatim)

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC17.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc17-jobs-day exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC17-status.md and continue from PICK UP HERE. Otherwise create cc17-jobs-day from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC17-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever.
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (ASSISTANT-HANDOFF.md section 1); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC17 (", state the commit tested and the
   counts, and contain [skip ci]. The updater installs it later. Record the landing in chain.md and the status file.
6. Then STOP. Do not start the next build. If a hard stop or a question for Josh blocks landing, write it in the status
   file's Questions section (plain text, full question, options, recommendation), push, and end. If the status file
   already holds questions with NO recorded answer, change nothing and end at once, saying so: Josh answers through the
   chat session or the Command Center dashboard, which record the answers in the status file.

### Grant and hard stops

- Grant: merge to main when every check passes (handoff section 1, and the run prompt above). No production grant.
- Hard stops: process.md section 4 item 3. Also stop and ask before spending money, sending a real text or email,
  deleting data, changing EZ Binder records, or granting new access.

## Decided without asking

- D-1. The spec has no section 0, so the RESUME block quotes the handoff's section 1 instead.
- D-2. The Builds screen's real GitHub read had never been wired (the installed copy showed the stand-in's data). CC17
  adds a read-only read, every 15 minutes and on Refresh, into its own tables. Writing answers and the budget to GitHub
  is still not wired, and the screen says so in plain words when it is tried.
- D-3. A project's build list (scripts/run_chain.py) is read as text and never run. "Paused" is looked for in
  docs/claude/STATE.md, STATE.md and docs/STATE.md on the project's working branch. No quiet item when all is landed, when
  it waits on Josh, when the budget holds it, or when it could not be read.
- D-4. The permit tracker has its own Google sign-in, read only, made by Josh at go-live. Headings are read first and then
  only the named columns; a heading that names a password or a login is never read. A link to a Google file is never
  treated as a city page, so a checklist cannot be opened that way either.
- D-5. City pages: robots.txt is asked first and obeyed; a site that turns the read down, checks for robots or wants a
  sign-in is marked "Not available" and is not asked again until somebody presses Try again.
- D-6. The maps helper is shipped as source and built on the Mac mini on first use, into the app's data folder. It needs
  Apple's Command Line Tools; without them a Problem says so.
- D-7. Which stops can move is marked on the Day screen, only in this app. Another order is suggested when it saves 10
  minutes or more, for up to 5 stops with an address. All-day entries are listed and not driven.
- D-8. Prep brief: what EZ Binder says is read an hour before and kept; messages, money and promises are read when Josh
  opens the page and are never kept or shown to anyone else. The item goes when the meeting starts.
- D-9. The touch screen's brief has no message items and no money, whoever is signed in. Christine's brief has her items
  and the shared ones, and no permits, money or messages.
- D-10. The morning brief is not emailed after noon (the Mac was off). The recap goes out with the last sweep of the day
  even when nothing else is new.
- D-11. A punch item starts from a client's message on Texts. The photo itself cannot be sent to EZ Binder, so Josh types
  what it shows. If EZ Binder does not confirm, one item asks him to look there first.
- D-12. The city's own site is asked at 7 AM and 1 PM, the tracker every two hours from 6 AM to 8 PM.
- D-13. Christine may change the times and the starting address; only Josh may choose the tracker's sheet or add a punch item.

## Checks (spec section 4)

1. Schedule check: tests/unit/cc17-jobs.test.ts. Entries, none, holiday, tasks only, set after the item, unreachable (said
   once). PASS.
2. Permits: tests/unit/cc17-permits.test.ts. A checklist's id and another tab are refused before Google is asked; each date
   makes one item; city page read, changed layout, and blocked four ways. PASS.
3. Drive times: tests/unit/cc17-day.test.ts with a stand-in helper: normal, slow, limited, no route, bad address, and the time
   asked for is the departure time. The real helper was compiled on this Mac (swiftc -O) and asked about public landmarks only:
   Lincoln Memorial to Washington Monument 3 min, to Union Station 11 min at 8 AM and 13 min at midnight. PASS.
4. Day plan: same file. Tight, impossible, no address, two calendars, a stop that can move. PASS.
5. Briefs with every source missing in turn, and no Claude call (every file read, and a day of the timers run). PASS.
6. Builds: tests/unit/cc17-builds.test.ts. Quiet, paused and active. PASS.
7. Both logins from the menu: tests/e2e/cc17-jobs-day.e2e.ts, 8/8, at night and with the clock at midday. Every login and
   token: tests/unit/cc17-permissions.test.ts. PASS.

Found on the way: the production build damaged a pattern in the punch form, so the room was never found in the built app
although the unit test passed. The browser test caught it. The other patterns in the built app were checked and are whole.

## What only the real accounts can show, at go-live

- The tracker's real headings, and whether each city's page can be read.
- The exact shape of EZ Binder's answers for the schedule, missing logs, daily logs and punch items. Several likely shapes are
  read; a schedule that cannot be read says so and is never taken for "nobody".
- The read of the real GitHub, which was tested on GitHub's documented answers.

**For CC18:** the go-live guide has to include docs/guides/jobs_and_day_setup.md.

## Questions

None.

## Progress

- Start, 2026-12-24: branch from main a545682.
- c16790b: job checks, permits, day plan, briefs, build status (code).
- Screens (Day, Permits, prep brief, Home and touch brief, punch form, settings) and unit tests: unit 1017/1017, types and
  lint pass. Browser tests followed: 8/8.
- Guide, CLAUDE.md and chain.md updated. 
- Full check on 17fc7f4, exit 0: unit 1017/1017 at each of three clocks, browser 133/133. The run before it, on 9bf088c, had 2
  browser failures: one old test took Missing daily logs for a later build's feature. Corrected.
- Landed on main 2026-12-24 with the merge commit "[Merge] CC17 (". Only docs/ changed after the tested commit 17fc7f4.

## PICK UP HERE

Nothing left to build. Next in the chain is CC18, in its own session.
