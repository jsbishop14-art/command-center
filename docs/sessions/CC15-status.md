# CC15 status: the sweep, summaries and approvals

Branch: cc15-sweep. Spec: docs/specs/CC15-BUILD-SPEC.md. Plan: docs/specs/ASSISTANT-HANDOFF.md.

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

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC15.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc15-sweep exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC15-status.md and continue from PICK UP HERE. Otherwise create cc15-sweep from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC15-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever. 
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (ASSISTANT-HANDOFF.md section 1); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC15 (", state the commit tested and the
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

- D-1. Command Center does not press Messages' Delete and Report Junk. It could not be proved reliable here without
  touching Josh's real Messages. As the spec allows, the hidden list landed and the app says to report it on the iPhone.
- D-2. The work calendar connection now also asks to change events, because the table needs it. Nothing is granted until
  Josh connects it again himself. The other two calendars stay read only.
- D-3. Everything the sweep finds is Josh's alone, texts and email. A lead's card is on his board, which Christine can
  see, so it holds the name or number and none of the message.
- D-4. The sweep reads new messages from unknown numbers, which is how a new lead or spam is found. People left out,
  marked personal or marked spam are dropped before their words are looked at.
- D-5. "ok" after a message with a day or time still goes to Claude: it may be the agreement. New messages from Josh alone go
  only when they hold a promise or a time.
- D-6. A time only Josh offered makes no item. "Agreed" is checked by code: both wrote, and the hour is in their words.
  Without a time, or if it does not hold up, it is a Not sure item.
- D-7. One Claude call holds up to 60 conversations. The rest wait for the next sweep. The first run may use several calls.
- D-8. Numbers and J numbers share one pool, so 3 and J3 are never both in use. "1 2 5 skip" could mean two things, so it
  does nothing. Other notes Josh texts himself are left alone.
- D-9. A command counts only when Messages records it as sent by him, after the first summary, and less than a day old.
- D-10. The summary text waits for alert hours. The email goes at once. A text Messages never confirmed counts as sent, so
  his answers still work, and it is not repeated.
- D-11. Only Josh sets the two email addresses, his own number, which replies send by themselves, and spam that confirms
  itself. Christine can still change the sweep's times, switches and the delivery person.
- D-12. Only three reply kinds can ever send by themselves: confirming a time, acknowledging a delivery, saying it was
  received. A day or time in one must already have been said by Josh. It also needs the summary and Send approved replies
  on, so it is always listed.
- D-13. Spam may confirm itself after 30 days with no wrong calls and at least 5 confirmed, so a quiet month is not enough.
- D-14. Reverting a delivery takes it off the calendar. EZ Binder's connector has no delete, so the app says where to
  delete the appointment there.
- D-15. A stored Phone lookup is used. The sweep never starts a lookup, because each one costs money.
- D-16. The accounting receipt address can be entered now. Receipts are sent from CC16 on.
- D-17. After the first run, somebody newly marked work brings only messages from the day before that run onward, not 60
  days.

Not proven here, to check at go-live (no real text, email, calendar or EZ Binder record was touched):

- Real Gmail and Google Calendar answers. The stand-in follows Google's documented shapes.
- How Messages records a text Josh sends to himself.
- The real shape of EZ Binder's get_project_team answer. If the person is not found, it becomes an item.
- How well Claude sorts real messages. Only invented answers were used.

Found on the way, not changed (outside this spec):

- F-1. Awaiting reply and note intake do not read real Gmail yet: realListSentThreads and realListIntakeMessages in
  src/lib/feeds/google.ts return nothing.
- F-2. The Home calendars ask Google for a calendar named like "josh_work" and use a fixed winter offset, so live they will
  probably fail. The sweep does not use that code: it asks for each account's main calendar.

## Questions

None.

## Progress

- Start, 2026-12-24: branch from main 69cbd86.
- Step 1 (27593fc): storage 0013, sweep, approvals, learning, spam list, Summary screen, settings.
- Step 2 (fd8799f): tests for checks 1 to 8. Two faults found and fixed: the line above a quoted email was sent to Claude
  with an address in it, and two answers with the same words in one look collided.
- Step 3: browser tests, guide, docs. One more fault found and fixed: a message that reached the Mac late, stamped before the
  first run ended, was never read.
- First full check (4805460): browser 101 passed, 1 failed, 7 not run. An earlier test had connected Gmail already, so the new
  test's starting point was wrong. Fixed in the test. The app did not change.
- Landed 2026-12-24.

## Checks (spec section 6)

All on commit 8b05a85 with `sh scripts/check-all.sh`, exit 0: unit 624/624 at each of three clocks, browser 109/109. The
stand-in for the Claude command line answers in the real shape. No real Claude, Google, EZ Binder or Messages call.

| # | Check | Result |
| --- | --- | --- |
| 1 | Nothing new: no Claude call, no summary; the batch holds none of the filtered kinds | Passed. 31/31, with kept messages as controls |
| 2 | Each table row; invalid, partial and hostile replies change nothing | Passed. Table rows 17/17, bad replies 13/13, deliveries 5/5 |
| 3 | At least 15 messages that give orders, in texts and email | Passed. 18 messages, each as a text and an email, 3/3 tests |
| 4 | Approval commands | Passed. 35/35 |
| 5 | Mail to any other address refused, each path that could send | Passed. 16/16, with the two set addresses as the control |
| 6 | Auto-send off by default, needs his switch, refuses each never-auto kind | Passed. 14/14 |
| 7 | 60-day run lands nothing before approval, twice makes no duplicates | Passed. 6/6 |
| 8 | Calendar: guests, cancellations, conflicts | Passed. 11/11, and deliveries 5/5 |
| 9 | Josh reaches every button from the menu; Christine sees none of his message items | Passed. Browser 8/8, the buttons for each role and token 7/7 |

Also: the summary 4/4, before any summary 2/2, spam that confirms itself 2/2, switches 2/2.

## Waits on Josh

- At go-live, not before: docs/guides/sweep_setup.md. He connects his work Gmail and work calendar again, enters his work
  address and the delivery person, and turns the switches on.

## PICK UP HERE

Nothing left to build. CC15 landed on main 2026-12-24 with the merge commit "[Merge] CC15 (". Tested commit 8b05a85; only
docs/ changed after it. Next in the chain is CC16, in its own session.
