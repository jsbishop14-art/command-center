# CC16 status: receipts, statement audit and money follow-up

Branch: cc16-receipts-audit. Spec: docs/specs/CC16-BUILD-SPEC.md. Plan: docs/specs/ASSISTANT-HANDOFF.md.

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

(The CC16 spec has no section 0 of its own. These are section 0 of ASSISTANT-HANDOFF.md, which it tells the build to read.)

### The run prompt (verbatim)

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC16.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc16-receipts-audit exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC16-status.md and continue from PICK UP HERE. Otherwise create cc16-receipts-audit from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC16-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever. 
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (ASSISTANT-HANDOFF.md section 1); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC16 (", state the commit tested and the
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

Receipts

- D-1. A dropped file is kept on this Mac beside the database. Receipts in Gmail are read
  again from Gmail. If a file shows a whole card or account number, a copy with only the last four digits takes its place.
- D-2. The receipt goes to EZ Binder inside create_expense. Photos are shrunk, and a PDF too big for that becomes a text copy.
  start_file_upload is not used, because its shape is not in the contract.
- D-3. The first look starts at the 1st of the current month. Looking happens with the sweep, with Sync and from Look now.
- D-4. What code cannot read goes to Claude once, at most 20 in one batch. A value is kept only if it is in the receipt's own
  words. With Claude off or over the cap, the blanks are Josh's to fill in.
- D-5. No card ending counts as "Not on a business card", with File it anyway. A split payment needs every card on the list.
  Changing the list looks at those again.
- D-6. "Looks already entered" allows 3 days between the dates. It needs a second press.
- D-7. If EZ Binder or Gmail never answers, the receipt waits as not certain: it is looked up or asked about, never tried again
  by itself.
- D-8. A refund is entered as a minus amount. How often the first suggestion was right counts only receipts with a choice.
- D-9. Christine may press Look now and drop files. Only Josh confirms, forwards or files.

Statement audit

- D-10. It starts with the month the switch is turned on, so the first one opens on the next 1st. Months missed while the Mac
  was off open at the next look.
- D-11. The same file twice is refused. Two files that overlap count a charge once. A file for another month is refused.
- D-12. "No activity this month" stands in for a statement. A PDF is taken only when it adds up to the cent.
- D-13. Money coming into the bank account needs no decision. Expenses with no charge must be decided before the last account.
- D-14. A charge marked Job goes through Receipts, with the same confirm, and settles the charge once it is entered.
- D-15. The statement file itself is never kept. Only Josh changes the accounts.

Payments and follow-up

- D-16. Prepare it is only in the app. Recording is by the button, with words he can change, or by number in his own thread,
  and only with words said after it was prepared.
- D-17. An amount Claude read must be in the client's own words, or it is left blank for Josh.
- D-18. A payment that is only found was made from Josh's messages, so Christine sees it once it is prepared.
- D-19. Someone left out later: what was found goes, but a payment EZ Binder has prepared stays until he records or skips it.
- D-20. Overdue invoices and estimates are read once a day, after alert hours start. A closed item stays away until Monday.
- D-21. Draft reply uses fixed words, no Claude call. With no email address in EZ Binder the words are on the item to copy.

Not proven here, to check at go-live (no real email, receipt, statement or EZ Binder record was touched):

- The real shape of EZ Binder's answers for expenses, receivables, estimates and payments. The reader takes several names for
  each field. An answer it cannot read is shown as such or gives an empty list, never a guess.
- Whether create_expense has a line item field yet, and takes a minus amount. Both are checked by reading back.
- Real bank CSV and PDF layouts, and real receipt photos. Only invented ones were used.

## Questions

None.

## Progress

- Start, 2026-12-24: branch from main 7dbb58f. Checked first: this Mac reads PDFs and photos with macOS's own frameworks
  (PDFKit and Vision, through osascript), so receipts are read here, free, with nothing to install.

- Step 1 (70eb4c8, 04444ef): storage 0014, receipts found, matched, confirmed and filed.
- Step 2 (a948817): statement audit, its matching and its screen.
- Step 3: payments in two steps, overdue invoices, estimates, menu, settings, touch screen.
- Step 4: browser tests, guide, docs. Faults found and fixed: the app did not start on a database not yet updated; a full card
  number typed with spaces was accepted in the accounts list; taking away "No activity" left the account reconciled.
- Full check on f89b90b passed the first time. The shared heavy-work lock was held for it. The shorter builds and test runs
  before it in this session did not take the lock, which the rule asks for. Nobody else held it when looked at.
- Landed 2026-12-24.

## Checks (spec section 4)

All on commit f89b90b with `sh scripts/check-all.sh`, exit 0: unit 764/764 at each of three clocks, browser 118/118. No real
Claude, Google, EZ Binder or Messages call. Every receipt, statement, name and amount is invented.

| # | Check | Result |
| --- | --- | --- |
| 1 | At least 30 invented receipts, every kind in the spec | Passed. 38 receipts, 42/42 tests. When Claude is asked, 3/3 |
| 2 | A job receipt makes one expense and no email, overhead one email and no expense, never both | Passed. 11/11 |
| 3 | Line item set and read back, fallback without the field, wrong read-back flagged | Passed. 7/7 |
| 4 | Suggestions improve on a replay of 24 choices; nothing entered without a confirm | Passed. 3/3 |
| 5 | Audit item on the 1st, no snooze, survives a restart, stays through the next month | Passed. 5/5 |
| 6 | Reconciling, every case in the spec | Passed. 16/16, and reading the files 5/5 |
| 7 | Payments: a separate later approval, discard, no refund, award or send tool | Passed. 28/28 |
| 8 | No number longer than four digits in storage, logs or on screen | Passed. 5/5 |
| 9 | Josh does all of it from the menu; Christine sees it and cannot approve | Passed. Browser 9/9, each role and token 6/6 |

Also: overdue invoices 7/7, estimates 2/2.

## Waits on Josh

- At go-live, not before: docs/guides/receipts_and_audit_setup.md. Card endings, the accounting address, the audit's
  accounts, and the switches.

## PICK UP HERE

Nothing left to build. CC16 landed on main 2026-12-24 with the merge commit "[Merge] CC16 (". Tested commit f89b90b; only
docs/ changed after it. Next in the chain is CC17, in its own session.
