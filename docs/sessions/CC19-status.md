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

None yet.

## Questions

None.

## Progress

- Start, 2026-12-24: branch from main ebdd97d.

## PICK UP HERE

Step 1: read the code the spec names, then build.
