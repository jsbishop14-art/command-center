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

None yet.

## Questions

None.

## Progress

- Start, 2026-12-24: branch from main 846a4e3.

## PICK UP HERE

Read the spec. Nothing is built yet.
