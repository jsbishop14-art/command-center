# CC14 status: texts and missed calls

Branch: cc14-texts. Spec: docs/specs/CC14-BUILD-SPEC.md. Plan: docs/specs/ASSISTANT-HANDOFF.md.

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

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC14.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc14-texts exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC14-status.md and continue from PICK UP HERE. Otherwise create cc14-texts from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC14-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever. 
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (ASSISTANT-HANDOFF.md section 1); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC14 (", state the commit tested and the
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

- D-1. Texts, Missed calls and every Needs you item made from them are Josh's alone. Christine sees no menu item, count,
  history or button. The touch screen names a waiting client only when signed in as Josh. Otherwise it says how many.
- D-2. An unknown number is listed for 30 days with its number and time only. Its words are read when Josh opens it, and
  it is never counted as waiting. Short codes (banks, sign-in codes) are never shown.
- D-3. Waiting looks back 60 days. "Handled" lists the last 7 days with the reason.
- D-4. The urgent 2 hours count only time inside alert hours, so a text at 9:00 PM is not urgent at 7:00 AM. The hours can
  be changed in Settings. Any open project of the client counts as an active job.
- D-5. EZ Binder is asked about a number only when it is not marked personal or spam or left out, 10 at a time. A match is
  kept 7 days, no match 1 day.
- D-6. Marking a number Spam also marks it in Phone lookup. Marking someone personal deletes what was kept about them.
- D-7. For an unknown missed caller the screen shows a stored lookup or a Look up button. It never looks up by itself,
  because Twilio charges for each one.
- D-8. Missed calls look back 14 days. A "No call back needed" button was added.
- D-9. An SMS thread is answered by SMS. Any other goes by iMessage, then SMS only after a definite failure, never after a
  timeout. "Not sent" after a timeout says to check the phone first.
- D-10. The words of a reply that did not go out are kept in memory only, so Open on iPhone works until a restart.
- D-11. Alerts to himself count toward the 30 texts an hour.
- D-12. A line under People to leave out that matches nobody is pointed out in Settings, because it would do nothing.
- D-13. On a phone the menu is now one row that scrolls sideways, on every screen. Before, each screen sat below the whole
  menu, and Open on iPhone is used on the phone.
- D-14. The browser tests keep their invented Messages files in .e2e/, which is not committed.

Not proven here, to check at go-live (no real text, message, call or EZ Binder record was touched):

- That Messages sends through the AppleScript on this macOS, and marks the row the way the script expects.
- The macOS permission questions, and that a Node update asks for them again.
- The real call history and its answered and missed marks.
- The real shape of EZ Binder's answers, and the first_name and last_name fields of add_contact.
- The Open on iPhone link on a real iPhone, above all for a group.

## Questions

None.

## Progress

- Start, 2026-12-24: branch from main e0bf4f5.
- Step 1 (a1d8dc1): the local script, waiting rules, storage 0012, screens, settings.
- Step 2: tests, self-test, setup guide, phone layout. Two faults found by the browser test and fixed: a person just
  matched to EZ Binder left the screen for up to 30 seconds, and the count on the selected menu item could not be read.
- Step 3 (1e16c39): the first full check failed 2 of 456 at the 2027-01-01 clock, because the stand-in for osascript wrote
  today's real date. Fixed in the stand-in. The app did not change.
- Landed 2026-12-24.

## Checks (spec section 5)

All on commit 1e16c39 with `sh scripts/check-all.sh`, exit 0: unit 456/456 at each of three clocks, browser 101/101.

| # | Check | Result |
| --- | --- | --- |
| 1 | Invented chat.db files, including a changed table | Passed. Reading 8/8, following threads 5/5, missed calls 3/3 |
| 2 | Opened read only, a write fails | Passed. 2/2. Refused with one guard and with both; as the control, an ordinary connection writes |
| 3 | Sending with a fake osascript | Passed. 18/18 |
| 4 | Waiting rules on at least 40 conversations | Passed. 45 conversations, 47/47 tests |
| 5 | Personal, left-out and unpicked group messages stay out | Passed. 5/5, with a work text as the control |
| 6 | Josh reaches and uses both screens, Christine is refused | Passed. Browser 9/9, the buttons for each role and token 4/4 |
| 7 | Switch off, neither database is opened | Passed. 3/3 |

Also: urgent alert 5/5, EZ Binder matching 3/3, the self-test on invented files 3/3. Its real `--send-to-me` was NOT RUN,
as the spec says.

## Waits on Josh

- At go-live, not before: the steps in docs/guides/texts_setup.md on the Mac mini and the iPhone, then
  `scripts/messages/selftest --send-to-me` once.

## PICK UP HERE

Nothing left to build. CC14 landed on main 2026-12-24 with the merge commit "[Merge] CC14 (". Tested commit 1e16c39; only
docs/ changed after it. Next in the chain is CC15, in its own session.
