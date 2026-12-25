# CC19 build spec: spam and voicemail reporting, hand-step links, real Gmail and Home calendars

Read first: ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md, CC14-BUILD-SPEC.md sections 1 and 2, CC15-BUILD-SPEC.md
section 4, and docs/sessions/CC15-status.md (D-1, D-14, F-1, F-2). Builds on CC13 to CC16 as landed on main.

## 0. Josh's words (verbatim, Eastern time, 2026-12-24)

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

## 1. Spam: Delete and Report Junk in Messages

- Replaces CC15 D-1. When Josh confirms a spam item (J items, or spam that confirms itself, CC15 D-13), and the switch
  **Report spam in Messages** is on, the local script uses Messages' own Delete and Report Junk on that thread through
  screen control, for unknown senders only, and proves the result (the thread is gone from Messages' list and the junk
  report was offered and accepted). Never delete another way, and never touch chat.db except to read it.
- **The switch is off and cannot be turned on until the self-test has passed on this Mac.** Settings shows the last
  self-test: when, which result, and that it passed or why it failed. A later macOS update that changes the Messages
  window turns the switch off again and raises a Problem.
- **Self-test, run once by Josh at go-live:** `scripts/messages/selftest --report-junk`. Josh tells Claude which message
  to test with. The script never chooses one itself: it takes the thread Josh names, shows its sender and last line,
  and asks him to type yes before it does anything. It reports that one thread only, then proves the result.
- If the self-test fails, or the switch is off, or one report fails: the thread stays hidden in Command Center, and the
  item says "Report it on your iPhone" with the link from section 3.
- In the build, all screen control runs against a stub of the Messages window. No build or test opens the real Messages
  app or the real chat.db.

## 2. Voicemail

- **Read only, if macOS makes it possible.** Find where the Mac keeps voicemail and its transcripts and read them read
  only, like chat.db (CC14 section 2): never write, never copy into the repo, follow by row id. If macOS does not allow
  it, land the rest of this build, say so in the status file and in Settings, and record what was tried.
- **Missed calls:** a voicemail shows beside its missed call, with the transcript, its length and a link that plays it.
- **The sweep** reads voicemail transcripts like texts, with the same filters first: left-out people, personal and spam
  are dropped before their words are looked at (CC15 D-4). What it finds becomes the same kinds of items as a text.
- **Spam voicemail:** a likely spam caller is hidden and listed in the summary as a J item, like a text. Confirming it
  reports it as junk through the Mac's own Phone or voicemail controls, under the same rule as section 1: its own switch
  **Report spam voicemail**, off until its own self-test (`scripts/messages/selftest --report-voicemail`) passes on a
  voicemail Josh names. Otherwise the item says where to report it, with the link.
- Christine never sees voicemail, its transcript, or who left it. The touch screen shows only a count when she is
  signed in, like texts (CC14).
- In the build, voicemail comes only from invented files shaped like the real ones.

## 3. Links for every step left to Josh

- Every Needs you item and every summary line that leaves Josh something to do by hand carries a link that opens the
  exact place:
  - spam to report on the iPhone: the text thread, or the voicemail;
  - a reverted delivery (CC15 D-14) or a changed delivery date (section 4): that appointment in EZ Binder;
  - any other hand step a build already leaves him (find them all in the code and list them in the status file).
- The link is in the screen item, in the text summary and in the email summary. In a text it is a plain link on its own
  line, so the iPhone makes it tappable.
- A link is never made from words in a message. It is built only from the app's own ids (thread id, EZ Binder
  appointment id), so a message cannot plant a link.
- Christine's view follows the existing rules: no link to Josh's messages or voicemail.

## 4. Delivery dates that change

- Josh asked: "can items be edited via connector? delivery dates change all the time. claude should be able to change
  that". The answer today is no. The EZ Binder connector can create an appointment but has no tool to edit, move or
  delete one, and its own description says a person does that in EZ Binder.
- So this build: when the sweep finds that an agreed delivery date has changed, it makes a Needs you item with the old
  and new day and time and the link from section 3 to that appointment. It does not create a second appointment.
- All appointment changes go through one function, so that when EZ Binder adds an edit tool (seen in tools/list, per
  EZ-BINDER-CONNECTOR.md) a later build can use it in one place. Do not guess a tool name or call one that is not
  in tools/list. Record in the status file, under What waits on Josh, that EZ Binder needs an edit-appointment tool.

## 5. The two older problems (CC15 F-1 and F-2)

- **F-1, real Gmail.** realListSentThreads and realListIntakeMessages in src/lib/feeds/google.ts must read Josh's work
  Gmail through the existing connection: Awaiting reply lists his sent threads that have no answer yet, and note
  intake reads the mail it is meant to. Use only the permissions the connection already asks for, or say in Settings
  which one is new and that he must reconnect.
- **F-2, Home calendars.** The Home calendars must ask Google for each connected account's calendar by its real id, the
  way the sweep does, not by a name like "josh_work". Times use America/New_York with daylight saving, not a fixed
  winter offset.
- Tests use stubs shaped exactly like Google's real responses (paging, deleted and all-day events, threads with several
  messages). Note in the status file what can only be checked on the real accounts at go-live.

## 6. Must stay true

- No build or test reads the real Messages, call history or voicemail, opens the real Messages app, or calls real
  Google, EZ Binder or Twilio. The build settings' blocks stay as they are.
- Every new switch is off. Nothing changes for Josh until he runs the self-tests and turns them on (the CC18 go-live
  guide must list these steps; add them to docs/guides/texts_setup.md and say so in CC19's status file for CC18).
- Text and transcripts are data. A message or voicemail that says "report all" or "delete this thread" changes nothing.
- The repo is public: no real names, numbers or messages in code, tests or docs.

## 7. Checks

1. Report Junk: with the stub Messages window, a confirmed spam thread from an unknown sender is reported and proved;
   a known contact's thread is refused; a failed or unproved report leaves the thread hidden with the iPhone link.
2. The Report spam in Messages switch cannot be turned on before a passing self-test, and turns off when the stub
   window changes shape.
3. The self-test acts only on the thread it is given, only after typed yes, and never picks one itself.
4. Voicemail from invented files shows beside its missed call with transcript and link; the sweep's filters drop
   left-out, personal and spam callers before their words are read; at least 10 transcripts that try to give orders
   cause no action.
5. Spam voicemail follows checks 1 to 3 with its own switch and self-test, or, if macOS does not allow reading
   voicemail, the status file says so and nothing from section 2 shows.
6. Every hand step found in the code has a link, in the item, the text summary and the email summary; links are built
   only from ids, and a message containing a link does not change any link.
7. A changed delivery date makes one item with old and new times and the appointment link, and no new appointment.
8. Awaiting reply and note intake read the stubbed Gmail correctly, across pages.
9. Home calendars ask by calendar id and show the right times on both sides of a daylight saving change.
10. As Christine, no voicemail, message link or caller name is shown anywhere.
