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

## Questions

None.

## Progress

- Start, 2026-12-24: branch from main a545682.
- c16790b: job checks, permits, day plan, briefs, build status (code).
- Screens (Day, Permits, prep brief, Home and touch brief, punch form, settings) and unit tests: unit 1017/1017, types and
  lint pass. Browser tests NOT RUN yet.

## PICK UP HERE

Browser tests (tests/e2e/cc17-jobs-day.e2e.ts), then the guide, CLAUDE.md, chain.md, check-all and the landing.
