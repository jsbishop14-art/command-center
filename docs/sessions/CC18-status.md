# CC18 status: personal items and go-live

Branch: cc18-personal-go-live. Spec: docs/specs/CC18-BUILD-SPEC.md. Plan: docs/specs/ASSISTANT-HANDOFF.md.

## RESUME

### Josh's words

The spec has no section 0 of its own. The words behind it are in ASSISTANT-HANDOFF.md section 0. The ones that decide this
build (verbatim, Eastern time, 2026-12-24):

- 06:41: "i want this to run for free besides the claude tokens and i want to minimize the token consumption by making as
  much as possible run with algorithms."
- 06:59: "the plan is stop claude duet so the tasks in there will not be duplicates. also, this console will be my main
  interface because countless tasks and schedules in the claude interface are missed"

### The run prompt (verbatim)

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC18.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc18-personal-go-live exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC18-status.md and continue from PICK UP HERE. Otherwise create cc18-personal-go-live from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC18-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever. 
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (ASSISTANT-HANDOFF.md section 1); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC18 (", state the commit tested and the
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

Each can be undone, writes no real data and widens no access.

- D-1. A reminder done late moves to the first date that is on or after today and after the one just done, so one that
  falls today still counts. How early it shows must be shorter than its repeat.
- D-2. A card, account or similar long number is refused in a reminder and in a list, with a message to use the last four.
- D-3. Handing over has its own switch. A list or card given makes a Needs you item for the other person. A reminder
  changes who does it. The giver's board is swapped for the taker's. Either of the two can take it back.
- D-4. Packages: code looks every 15 minutes. The first look covers 14 days. One already late at the first look is listed
  with no item. One item for each expected day that passes by two days. Gone from the list 3 days after it came or was
  cancelled, or after 45 days with no email. Tracking links are built by code from the number.
- D-5. Trips are read inside the sweep's one Claude call, never in a call of their own. The first look covers 180 days, at
  most 15 travel emails a sweep. Code drops anything that is not in the email's own words. Only Josh is asked whether a
  trip is his, because the emails are from his mailbox. A booking that does not plainly belong to a confirmed trip is asked
  about. "Not mine" is remembered by its code, its thread, and its traveler and dates.
- D-6. Card numbers are now also masked in ordinary sweep messages before Claude sees them. CC15 did not do that.
- D-7. The touch screen shows a confirmed trip by place and day only, and has a Lists button with its own keys. It was
  display only before.
- D-8. Old scheduled checks are judged each evening at 9:00 PM, by whether the replacement ran with no open problem. An
  evening when the Mac was off counts neither way. "It was wrong" starts the count again. The weekly preview also needs one
  preview day. The crew check counts Sunday to Thursday.
- D-9. A packing list is a normal shared list.
- D-10. The city test in the go-live guide is 10 working days with every open permit read and right. The spec gives no number.
- D-11. The guide says to pause an old check in Claude, not delete it, for the first month.

## Questions

Q1. [CC18-ASK-1] The last safety check searches the whole repo, its history since CC13, and the logs for personal data, and
the spec wants the result to be none. It found no keys, no real card numbers, no phone numbers and no real messages. It
did find two email addresses of yours in this public repo: the intake mailbox (a Gmail address you gave on 2026-11-19) and
your work address. The files have held both since CC4 and CC11. Since CC13, the intake address was in one guide that was
edited again, and your work address is the author on every saved version. CC18 adds neither. The approved mockup also has
two names that may be a real customer and a real job, which I cannot tell. Taking them out of the files is easy. Taking
them out of the history means rewriting the public history, which I may not do without you. Anyone who already copied the
repo would still have them. Everything else in CC18 is done and tested. May it land?
Options: A) Land CC18 as it is, and make the repo private as step 9 of the go-live guide. B) The same, and make the repo
private today instead of at the end (the steps are in step 9 of docs/guides/assistant_go_live.md). C) Take the addresses out
of the files first, then land. The history still has them until the repo is private. D) Do not land; rewrite the history
first.
My recommendation: B, because making it private hides the files and the history at once, and landing CC18 shows nothing new.
Josh, 2026-12-25 00:56 Eastern (verbatim, through the Mac chat session): "land now and after testing turn the repo private. i dont want to pay for hours when testing and revising"

## Spec checks

| # | Check | Result |
| --- | --- | --- |
| 1 | Repeats: month ends, leap day, clock changes, after last done, skipped, done late | Pass. 21/21 in cc18-reminders.test.ts |
| 2 | Lists: both logins at once, 390 pixels, touch screen | Pass. 14/14 in cc18-lists-hand.test.ts. In the browser, 20 items added by both at once: 0 lost. A change showed for the other in 2.9 seconds (limit 5). At 390 pixels nothing runs off the side and the add box stays under the thumb. Both logins add on the touch screen |
| 3 | Packages and trips, changed and cancelled, Not mine never returns | Pass. 15/15 in cc18-packages.test.ts, 18/18 in cc18-trips.test.ts |
| 4 | A fake day with every feature on | Pass. 40 of 40 features on, 5 AM to 10 PM. **2 Claude calls**, both sweeps, and 1 more when Prepare it was pressed. 0 real outside calls, 0 texts to clients, 0 EZ Binder money records. An invoice reminder costs no Claude call |
| 5 | Every switch off | Pass. The same day: 0 outside calls, 0 Claude calls, 0 opens of Messages, calls or voicemail, 0 Google, 0 EZ Binder, 0 maps. Nothing written but the date of the daily clean-up that deletes old message words. The control with the switches on counts every one of them |
| 6 | Search for personal data, keys and card numbers | **Not none.** Every tracked file, every saved version since CC13, and the logs: 0 keys, 0 real card numbers, 0 phone numbers, 2 email addresses of Josh's. See Q1. The control finds a planted card, key, phone and email |
| 7 | check-all.sh | Pass. On 0b9df6b, exit 0: lint, types, generated types, build, unit 1102/1102 at each of three clocks (today, 2027-01-01, 2027-03-15), browser 144/144 |

The three card numbers the search shows are invented: two are the public test numbers for cards, and one is a date.

## Progress

- Start, 2026-12-24: branch from main 846a4e3.
- Built: migration 0017_personal, reminders, lists, handing over, packages, trips, the old checks list, the screens, the
  touch screen's Lists button, the go-live guide.
- Found by looking at the screens and fixed: on a phone, a long list pushed the add box off the bottom.
- Full run 1 on 8beb119, 23:53 to 00:03: unit 1102/1102 at each clock, browser 137 passed, 2 failed, 5 not run. Both failed
  tests (cc17-jobs-day, cc3-today) look for something dated today, and the run crossed midnight. Both passed in run 2.
- Full run 2 on 8beb119, from 00:03: unit 1102/1102 at each clock, browser 142 passed, 2 failed. Both are one CC13 test that
  set a sweep for 12:01 AM and expected it next; it was 12:06 AM. It also failed at any hour before 5 PM. The test now sets
  one late time only.
- Full run 3 on 6e95fe0: unit 1102/1102 at each clock, browser 117 passed, 10 failed, 17 not run. One cause: the clean-up
  of a CC15 test deletes the test kanban folder while the app may be writing a card, and it stopped halfway, so every later
  test had no cards. The four tests with that clean-up now try again. Shown apart from the app: with another program
  writing all the time, 49 of 150 deletes failed without the retry and 1 with it.
- Full run 4 on 0b9df6b, 0 behind main (846a4e3): all passed, exit 0. Unit 1102/1102 at each clock, browser 144/144.

## PICK UP HERE

Everything in the spec is built. CC18 waits on Q1 and is not merged. When Q1 has an answer:

1. `git fetch origin`. If main moved, rebase onto it.
2. If the answer is C, take the addresses out of the files (`git grep` for them; the intake one is also a default in
   src/lib/feeds/gmail.ts, so first make sure the installed copy has it saved in Settings).
3. If anything but docs changed since the commit tested (0b9df6b), run `sh scripts/check-all.sh` again.
4. Merge with --no-ff, "[Merge] CC18 (", the commit tested, the counts, [skip ci]. Record it in chain.md and here. Stop.
