# CC13 status: Assistant foundation

Branch: cc13-assistant-foundation. Spec: docs/specs/CC13-BUILD-SPEC.md. Plan: docs/specs/ASSISTANT-HANDOFF.md.

## RESUME

### Josh's words (handoff section 0, verbatim, Eastern time)

- 2026-12-24 06:41: "i want this to run for free besides the claude tokens and i want to minimize the token consumption
  by making as much as possible run with algorithms."
- 2026-12-24 06:59: "the plan is stop claude duet so the tasks in there will not be duplicates. also, this console will
  be my main interface because countless tasks and schedules in the claude interface are missed"
- 2026-12-24 06:59: "token meter should be a weekly cap and it should monitor the usage of the command center and the
  overall usage, displaying them separate"
- 2026-12-24 06:59, on the run times: "ok to cut for now. build an easy way to change this. maybe there is a settings
  page that i can do so"
- 2026-12-24 06:59, on texts: "can we build a custom python script or something that run locally? i prefer not giving
  access to my personal info and texts to yet another system"
- 2026-12-24 06:59: "only job specific receipts go to ez binder. if there is no PO listed, claude will have to ask me"
- 2026-12-24 07:25: "even when there is a PO we need to be sure its billed to the correct line item. claude should
  suggest the top 3 at first until things get more accurate over time. but even then i would like to confirm. i will
  also add a monthly audit of bank/credit card statements to make sure all project expenses are included. this needs to
  be flagged so it keeps a reminder that starts at the beginning of the month and doesn't clear until the accounts are
  reconciled"
- 2026-12-24 07:25: "drive time should factor traffic/time of day"
- 2026-12-24 07:25, on the PO: "we try to use something that matches the job name or address"
- 2026-12-24 07:25, on the weekly cap: "1 month with no cap"
- 2026-12-24 07:25, approving the pre-authorization in section 1: "ues" (yes)
- 2026-12-24 07:36: "small ez binder change so claude can set directly. i do not want this to change anything for how
  crew enters expense." and "plan is final."
- 2026-12-24 08:13 (spec section 3a): "also need to plan how the mac can run the command center without conflicting with
  ez draft build. i briefly ran both in the current state and there was an issue. it was awhile ago so i dont remember
  what the issue was"

### The run prompt (verbatim)

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC13.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc13-assistant-foundation exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC13-status.md and continue from PICK UP HERE. Otherwise create cc13-assistant-foundation from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC13-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever. 
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (ASSISTANT-HANDOFF.md section 1); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC13 (", state the commit tested and the
   counts, and contain [skip ci]. The updater installs it later. Record the landing in chain.md and the status file.
6. Then STOP. Do not start the next build. If a hard stop or a question for Josh blocks landing, write it in the status
   file's Questions section (plain text, full question, options, recommendation), push, and end. If the status file
   already holds questions with NO recorded answer, change nothing and end at once, saying so: Josh answers through the
   chat session or the Command Center dashboard, which record the answers in the status file.

### Grant and hard stops

- Grant: merge to main when every check passes (handoff section 1). No production grant.
- Hard stops: process.md section 4 item 3. Also stop and ask before spending money, sending a real text or email,
  deleting data, changing EZ Binder records, or granting new access.

## Decided without asking

- D-1. "With every switch off, the app behaves exactly as CC12" is taken literally. Needs you, the meters on the Sync popup
  and touch screen 2, the outage alert, the EZ Binder connection and the sweep times each have a switch, off. Settings
  always shows the Assistant section and its meters.
- D-2. Features of CC14 to CC18 are listed now with the build that brings them. Their switches cannot be turned on until
  that build, so each is still off when it lands.
- D-3. The Scheduled sweep switch covers the timer and Run now. CC15's text and email sweep has its own switch. Until a
  later build adds a step, a sweep says "Nothing to do".
- D-4. Command Center's week and cap reset Monday at 2:00 AM Eastern, the same as the build budget.
- D-5. "Weekly caps" is one cap for the whole app, in tokens, counting all four kinds a run reports.
- D-6. If a run leaves out any of the four counts, its total is "not read", and the meter says how many runs were like that.
- D-7. A tool EZ Binder changed holds its features off without changing Josh's switches. They come back when it matches.
- D-8. The installer sets CC_INSTALLED=1. Only then can the app call EZ Binder or the outage monitor, pause itself or start
  its updater. Every other copy uses stand-ins, and Settings says "Practice only" beside the EZ Binder connection.
- D-9. check-all.sh does not take /Users/Shared/heavy-work.lock, because the run prompt limits a build to this clone and
  temporary folders. The installed updater and the installer do take it.
- D-10. Quiet days are days of the week, none by default.
- D-11. Changing the sweep times, or turning the sweep on, does not count times already past that day as missed. Several
  missed times run once. A time more than 7 days old is dropped.
- D-12. Check for updates now starts the updater's own service instead of running inside the app, so it returns at once.
- D-13. Pause lasts through a restart of the Mac, and is refused while an update is being installed.
- D-14. A lock folder with no owner file is never cleared, because nobody can tell whether it is live.
- D-15. While Needs you is on, the menu refreshes on every move and once a minute, so its count is current.

Faults found and fixed on the way:

- Sync never took the lock the updater looks for, so an update could start during a Sync. It does now, one Sync at a time.
- Check for updates now never did a real check on the Mac mini, because the installer never set its live flag.
- The background services could not find `claude`, and their path to Node could be a folder that is gone when the Terminal
  window closes. The installer now writes the real folders.
- The after-update check asked the app once, right after the restart. It now keeps asking for up to a minute.

Not proven here, to check at go-live (no real Claude or EZ Binder call was made):

- That a normal Claude run reports the plan's weekly percentage, and that it is a fraction from 0 to 1. If not, the meter
  says "not read".
- That the installed Claude version accepts every option in src/lib/claude/run.ts together.
- That EZ Binder accepts a sign-in from Command Center.

## Questions

None.

## Progress

- Start, 2026-12-24: on main b8f5b78 with today's clock, unit 244/247. The 3 failures are the date tests the spec names.
- Step 1 (912aff4): rules, chain, ci.yml by hand only.
- Step 2 (0130e38): check-all.sh, date tests. check-all passed: unit 257/257 at each clock, browser 79/79.
- Step 3: database, Claude module, Sync, EZ Binder client.
- Step 4: screens, timer, section 3a, installer, tests.
- Step 5: guide, docs. The first full check found that two Syncs started in the same second got the same run id. That
  fault was there before this build. Fixed, with a test.
- Landed 2026-12-24.

## Checks (spec section 5)

All on commit 5740532, with `sh scripts/check-all.sh` run twice, exit 0 both times: unit 337/337 at each clock, browser 92/92.

| # | Check | Result |
| --- | --- | --- |
| 1 | check-all.sh passes, and fails when any step fails | Passed. 10/10 in check-all.test.ts, plus the two full runs |
| 2 | Unit suite at the three clocks | Passed. 337/337 today, 337/337 at 2027-01-01, 337/337 at 2027-03-15 |
| 3 | Needs you and settings from the menu, as Josh and as Christine | Passed. Browser 13/13 (cc13-assistant), unit 7/7 |
| 4 | Sweep times without a restart, a missed time runs once | Passed. 8/8, and seen on a running app |
| 5 | Meters to the token, "not read", cap, two numbers apart | Passed. 5/5 meters, 3/3 cap |
| 6 | EZ Binder stub cases | Passed. 18/18 |
| 7 | One module starts Claude | Passed. 3/3, with a control that must fail; how it is started 8/8 |
| 8 | Installer dry run | Passed. 3/3 |
| 9 | Side by side with a stand-in program | Passed. Port 2/2, lock 3/3, updater and lock 6/6, static test 2/2 with a control |

The 24-hour test with the real other build (spec 3a) is Josh's to run after the installer.

Also seen running, on port 3195 with a temporary database: the app listened on 127.0.0.1 only; a sweep time set one
minute ahead ran by itself 15 seconds into that minute; the smoke check passed, also when started 4 seconds before the
app.

## Waits on Josh

- Run the installer once on the Mac mini (docs/guides/beside_another_build.md, "Moving from port 3000 to 3100").
- Have the other build use the shared lock, then do the 24-hour test in the same guide.
- Turn on nothing yet. The go-live guide comes in CC18.

## PICK UP HERE

Nothing left to build. CC13 landed on main 2026-12-24 with the merge commit "[Merge] CC13 (". Tested commit 5740532; only
docs/ changed after it. Next in the chain is CC14, in its own session.
