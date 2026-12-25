# CC19 status: spam and voicemail reporting, hand-step links, real Gmail and Home calendars

Branch: cc19-spam-voicemail-links. Spec: docs/specs/CC19-BUILD-SPEC.md. Plan: docs/specs/ASSISTANT-HANDOFF.md.

## RESUME

### Josh's words (spec section 0, verbatim, Eastern time, 2026-12-24)

About 20:57, after reading CC15's report:

> spam. this needs a test. then if possible, it is to be added. same with voicemail.
> assistant should give me link.
>
> both older problems need to be resolved

About 21:05, answering the Mac session's numbered questions:

> 1. A. i will tell claude what message to test with
> 2. b
> 3. a
> 4. link is ok for now. can items be edited via connector? delivery dates change all the time. claude should be able to change that
> 5. a

The questions he answered, so the answers can be read on their own:

1. Spam test. A: build Messages' Delete and Report Junk behind a switch that stays off, plus a self-test Josh runs once
   at go-live on a test message. It turns on only if the test passes.
2. Voicemail. B: show each voicemail with its transcript beside its missed call, have the sweep read it like a text, and
   report spam voicemails as junk. (His first message, "same with voicemail", puts it under the same test-first rule.)
3. Link. A: whenever the app leaves Josh something to do by hand, its Needs you item and summary line carry a link that
   opens that exact text thread, voicemail or EZ Binder appointment.
4. EZ Binder deliveries: a link is enough for now. See section 4 for the edit question.
5. Build this right after CC16, before CC17.

### The run prompt (verbatim)

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC19.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc19-spam-voicemail-links exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC19-status.md and continue from PICK UP HERE. Otherwise create cc19-spam-voicemail-links from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC19-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever. Josh, 2026-12-24 about 21:05: "5. a" (build it right after CC16, before CC17).
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (ASSISTANT-HANDOFF.md section 1); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC19 (", state the commit tested and the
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

- D-1 Awaiting reply and note intake look back 30 days. Automated mail and newsletters in the intake mailbox do not
  become notes; a phone company's text-to-email does.
- D-2 A link inside the app is a page, /go/<kind>/<id>, that checks who is asking and then opens the real place. Items
  keep their rule that a button only opens a page in the app, so a message can never put an address behind a button.
- D-3 In a text or an email, EZ Binder, Gmail and Google Calendar links are the real address. A link to a text thread or
  a voicemail goes through the app's own public address, because phones only make web addresses tappable. With no public
  address set, a thread is given as an sms: link and pages of the app are left out.
- D-4 Web addresses inside other people's words show as [link] in the summary, so the only addresses there are the
  app's. The words are unchanged on the item itself, and a draft reply is always shown exactly.
- D-5 A delivery counts as the same one when it is in the same conversation and the words do not name another thing, or in
  another conversation on the same job naming the same thing. The item says what to do if it is really a second one.
- D-6 A changed date also puts the new time on the work calendar, as CC15 does, and names the old event that is still
  there, with a link to that day. The app still never removes a calendar event by itself.
- D-7 Revert on a delivery makes a new numbered item, "Delete the delivery in EZ Binder", with the link.
- D-8 With a report switch off, confirming spam closes the item and the answer carries the link. With it on and a report
  that fails, the item stays, titled "Report it on your iPhone", with why, the link and Try the report again.
- D-9 Three reports in a row that do not work turn a switch off, as a changed window does at once. Either way the last pass
  no longer counts, so the self-test has to pass again.
- D-10 Before a window is opened, code refuses anyone Josh works with, left out, marked himself or has written to. Two
  voicemails from one number cannot be told apart in the window, so neither is reported: the item goes to him.
- D-11 A sender already deleted on his devices counts as done, and the app says there was nothing to report.
- D-12 A voicemail with no caller ID shows on Missed calls and is not read by the sweep: there is nobody to match it to.
- D-13 The app keeps who, when and how long a voicemail is. What was said and the sound stay on the Mac and are read again
  each time. The one exception is the words quoted on a Needs you item, as for texts, deleted 30 days after it closes.
- D-14 A voicemail with no transcript waits up to a day for one. After that it only shows on Missed calls.
- D-15 A phone company's recording cannot play in a browser, so macOS's own afconvert makes a playable copy in a private
  temporary folder, which is deleted at once.
- D-16 If the call history cannot be read, voicemail still works. Only "called back" is not seen.
- D-17 When the text summary would be over 4,000 characters it holds fewer items. Before, it was cut off mid-line.
- D-18 The web address that plays a voicemail is the first under /api that reaches the texts code. It looks at the login
  only and answers Josh only. The old test that said "none" now says "only this one".

## Hand steps found in the code, and where each link goes

| Hand step | Link |
| --- | --- |
| Changed, moved back, reverted or unconfirmed delivery in EZ Binder | The appointment, or its job when EZ Binder gave no link to the appointment |
| Delivery to add in EZ Binder by hand (no job, no person, not on the team, no answer) | The job, or EZ Binder |
| Cancelled time to take off the calendar, and out of EZ Binder | The day in Google Calendar, and the appointment |
| Agreed time not on the calendar, a clash, a shared event, an old time still there | The day in Google Calendar |
| Text to read or answer without a ready draft | The thread |
| Email to read, and a draft reply waiting in Gmail | That email thread in Gmail |
| Prepared change order or bid to copy | The job in EZ Binder |
| Payment that may or may not have been recorded | The job in EZ Binder |
| Payment still missing its job, amount or method | The Money screen |
| Invoice or estimate reminder drafted, or no email address for the client | Gmail drafts, and EZ Binder |
| Receipt to check or to look up in EZ Binder | The job in EZ Binder |
| Receipt email that may not have gone | Gmail's Sent folder |
| Sub or vendor to add by hand | EZ Binder |
| Schedule proposal to confirm | The job in EZ Binder |
| Expense entered twice, on the audit | EZ Binder |
| Nudge drafted from Awaiting reply | Gmail drafts, for Josh only |
| Confirmed spam text or voicemail not reported by the app | The thread, or the voicemail |

## Questions

None.

## Checks (spec section 7)

All on commit 5faafa2 with `sh scripts/check-all.sh`, exit 0: lint, types, generated types, build, unit 896/896 at each of three
clocks (today, 2027-01-01, 2027-03-15), browser 125/125. The run before it, on 63b2856, had 2 browser tests fail: one used
a number that another suite adds to the EZ Binder stand-in, the other expected the old words without the new link. Only the
two tests changed. Everything in the tests is invented; the one exception is described in the next section.

| # | Check | Result |
| --- | --- | --- |
| 1 | Report junk: unknown sender reported and proved, known refused, a failure stays hidden with the iPhone link | Passed. 9/9, who is never reported 5/5 |
| 2 | The switch needs a passing self-test and turns off when the window changes | Passed. 4/4, and three failures in a row 1/1 |
| 3 | The self-test acts only on the number given, only after a typed yes, and never picks | Passed. 9/9 |
| 4 | Voicemail beside its call with transcript and link; left out, personal and spam dropped before words are read; orders do nothing | Passed. 8/8 and 6/6, with 13 transcripts that give orders |
| 5 | Spam voicemail follows 1 to 3 with its own switch and self-test | Passed. 9/9, 4/4, 9/9 |
| 6 | Every hand step has its link in the item, the text and the email, made only from ids | Passed. Links 15/15, summaries 12/12. Receipts, payments, reminders and people to add are never in the summary, so their link is checked on the item, in the CC14 and CC16 tests |
| 7 | A changed delivery is one item with both times and the link, no new appointment | Passed. 12/12, and one place that adds appointments 1/1 |
| 8 | Awaiting reply and note intake across pages | Passed. 6/6 |
| 9 | Home calendars by id, both sides of a clock change | Passed. 10/10 |
| 10 | Christine: no voicemail, message link or caller name | Passed. 5/5, opening links by login 5/5, browser 7/7 with every login and token |

## Something that went wrong while building

About 21:40 the unit tests ran once with the self-test's voicemail location not set, in tests/unit/cc14-selftest.test.ts.
The self-test then used its normal location, Josh's real voicemail list on this Mac, and tried to open it, read only. Its
answer was not "Ready", so the file was missing, not allowed, or in a form the app does not know. That check looks only at
whether the file opens and at its column names. No voicemail was read, shown or kept, and nothing was changed. I did not
look further into which of the three it was, because that would mean touching it again. Fixed at once: when a test names any
invented place, the self-test gets no real one for the others, and a test proves it.

## What only the real accounts can show, at go-live

- Messages: the names of the menu item and buttons are Apple's own for macOS 27, but the window's layout was only a
  stand-in here. The self-test decides. A conversation titled "Maybe: a name" is refused, because the number does not show.
- Phone: the same for its voicemail list and Report Spam.
- Voicemail: where macOS 27 keeps it and in what form comes from Apple's own framework and public notes, not from a real
  file. If it differs, Settings says so and nothing else is affected.
- Reporting needs the Accessibility permission for Terminal (the test) and for Command Center's node (the switch), and the
  Mac logged in with the screen unlocked.
- Real Gmail and calendars: Awaiting reply, note intake and Home's calendars were tested on Google's documented answers.
  How each phone company writes a text sent to an email address may differ.
- EZ Binder's link to an appointment: used when its answer has one. Otherwise the link opens the job.
- Whether the iPhone makes each link in the text tappable, and that the links open once he is signed in on the phone.

**For CC18:** the go-live guide has to include docs/guides/texts_setup.md steps 6 and 7: a first look at voicemail, the
Accessibility permission, and the two self-tests on a text and a voicemail Josh names ("i will tell claude what message to
test with"). Turn each report switch on only after its pass.

## What waits on Josh

- EZ Binder needs a tool to edit an appointment before Command Center can change a delivery date there itself. Until then
  the item has a link.
- The go-live steps above.

## Progress

- Start, 2026-12-24: branch from main ebdd97d.
- Step 1, Home's Gmail and calendars (section 5): done. cc19-google 16/16.
- Step 2, links and changed deliveries (sections 3 and 4): done.
- Steps 3 and 4, reporting spam and voicemail (sections 1 and 2): done. Unit 886/886.
- Step 5, browser tests 7/7 in tests/e2e/cc19-voicemail.e2e.ts, a test for every hand step's link, guides, CLAUDE.md, chain.
- Landed on main 2026-12-24 with the merge commit "[Merge] CC19 (". Only docs/ changed after the tested commit 5faafa2.

## PICK UP HERE

Nothing left to build. Next in the chain is CC17, in its own session.
