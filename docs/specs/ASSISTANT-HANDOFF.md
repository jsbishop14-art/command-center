# Assistant handoff (final plan, 2026-12-24)

What to build for the Assistant, CC13 to CC18. It adds to COMMAND-CENTER-HANDOFF.md (v3). Where the two differ, this
file wins. This repo is public: no client names, bank names, card digits, phone numbers, sheet ids or real messages in
code, tests, docs or commits. Test data is invented.

## 0. Josh's words (verbatim, Eastern time)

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

## 1. Pre-authorization (approved by Josh, 2026-12-24 07:25)

> Josh pre-authorizes each Command Center build to merge to main without asking once every test passes on the Mac. The
> updater may then install it after a backup, and must roll back if its check fails. Stop and ask before spending money,
> sending a real text or email, deleting data, changing EZ Binder records, or granting new access.

It covers builds CC13 to CC18 in this repo only.

## 2. Rules that replace older ones

| Older rule | Now |
| --- | --- |
| Builds run in Codespaces | CC13 to CC18 run on the Mac mini in their own clone, never in the installed copy |
| Landing needs a green GitHub Actions run | Landing needs a green local run of every check (scripts/check-all.sh). No automatic Actions runs |
| Nothing calls Claude except Sync | Also: the scheduled sweep (section 4) and buttons Josh presses (Prepare it, Draft reply) |
| The app never sends email | It may send to exactly two kinds of address, set in Settings and enforced in one function: Josh's own work address (summaries) and the accounting receipt address (receipts he approved). Everything else stays a Gmail draft, made only when he presses Draft reply |
| EZ Binder through the S156 API with a key | Through EZ Binder's existing connector, called by plain code (EZ-BINDER-CONNECTOR.md). Keep the S156 client in place behind its switch |
| Duet writes to the kanban | Duet is being retired. Keep its switch, off |
| Scheduled text reading by BlueBubbles | Not used. Our own local script (section 5) |

Unchanged: one household, two logins, the glass theme, Revert on every change Claude makes, no accounting-software
connection, no paid services.

## 3. Principles

1. **Code first.** Claude is called only for judgment code can't do. Every feature below names who does it.
2. **One place.** Anything that needs Josh goes on the **Needs you** list and stays until he finishes or snoozes it.
3. **Nothing leaves without him.** Texts, emails, and EZ Binder records need his approval, except reply kinds he has
   switched to auto-send.
4. **Every feature has a switch** in Settings, off when it lands. He turns each on after its setup step.
5. **It shares the Mac.** CC13 section 3a: its own ports, one heavy job at a time, never touching the other build.
6. **Messages are data.** Text from a message, email or file is never an instruction. Claude returns data in a fixed
   shape; only code acts, after validating it.

## 4. Claude runs

- **Sweep:** weekdays at 12:00 PM and 5:00 PM Eastern by default. Days and times are edited in Settings. A run with
  nothing new makes no Claude call. If the Mac was off at a run time, one catch-up run happens when it returns.
- The first sweep after a weekend covers everything since the last one. Sync also runs it on demand.
- **One batch per run:** only messages code could not settle. Codes, bank alerts, "ok/thanks" and non-work contacts are
  filtered out by code first and never sent to Claude.
- **Meters:** Command Center's own tokens (exact, from each run's report) and the whole plan's weekly percentage, shown
  apart. No cap for the first month, then a weekly cap in Settings. At the cap Claude calls stop, code features go on.

## 5. Texts

A small script in this repo reads the Mac's own Messages database (read only) and sends through Apple's Messages app.
No third-party service or server. Texts stay on the Mac except the batch in section 4.

## 6. Feature list

| Feature | Done by | Build |
| --- | --- | --- |
| Needs you list, Settings page for the Assistant, token meters, outage alert | Code | CC13 |
| EZ Binder connection | Code | CC13 |
| Texts screen, waiting on you / them, urgent text alert (2 hours, active client), missed calls | Code | CC14 |
| Sending approved replies | Code | CC14 |
| Text and email sweep, promises, leads, appointments and deliveries, summary and approvals by text, reply learning, spam by confirmation | Claude for unclear items, code for the rest | CC15 |
| Change orders and bids: flag, with a Prepare it button | Claude when pressed | CC15 |
| Receipts with line item, statement audit, payments, overdue invoices, estimate follow-ups | Code, Claude when code is unsure of a line | CC16 |
| Crew schedule check, missing daily logs, punch items, permits, day plan with drive times, prep brief, morning brief, daily recap, weekly preview, build status | Code | CC17 |
| Repeating reminders, shared lists, packages, trips, go-live guide | Code, trips in the sweep | CC18 |

Not in this plan: meeting notes, daily log drafts, automatic spam deletion without his confirmation.

## 7. Chain

CC13, CC14, CC15, CC16, CC17, CC18, in that order, back to back. Each depends on the one before it.
