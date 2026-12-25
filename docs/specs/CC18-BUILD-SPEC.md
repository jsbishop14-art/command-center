# CC18 build spec: personal items and go-live

Read first: ASSISTANT-HANDOFF.md. Claude is used only for trips, inside the sweep.

## 1. What Josh and Christine get

- **Repeating reminders.** One feature for bills and renewals, birthdays and gifts, home and vehicle maintenance, and
  appointments that come around. Each has a title, area, board, who does it, a repeat (every n days, weeks, months or
  years; a weekday; last day of the month; or n after it was last done), lead time, notes, link and optional amount.
  When due it is a Needs you item on that board. Done sets the next date. Starter templates to pick from, none added alone.
  Never ask for or store account numbers.
- **Shared lists.** Groceries, household, errands, and any he adds. Both can add, check, reorder and clear. Changes show
  for the other person within 5 seconds. Usable at phone width through the tunnel: large rows, one hand. Items can be
  added from touch screen 1.
- **Packages.** By code from shipping emails in the connected Gmail accounts: store, carrier, tracking link, expected day,
  status from the newest email. Says "as of" that email. Leaves the list 3 days after delivery. Late by 2 days: an item.
- **Trips.** Confirmation emails are grouped into a trip: dates, flights, hotel, car, confirmation codes, addresses. A new
  trip is a suggestion he confirms, with **Not mine**, because flights on his calendar are not always his. A packing list
  can be added from a template. Confirmed trips show on both boards.
- **Hand to Christine.** Any reminder, list or card can be given to the other person. The giver sees when it is done.

## 2. Go-live guide

docs/guides/assistant_go_live.md, written for a contractor, one action per step, each with what he should see. In order:

1. Move to port 3100, then the 24-hour side-by-side test in beside_another_build.md. Nothing else is turned on until it
   passes.
2. Heartbeat monitor.
3. Reconnect Google (new permissions, and why each is needed).
4. Connect EZ Binder and press Test.
5. Mac permissions and Text Message Forwarding, then the self-test, then the one text to himself.
6. Settings: contacts, group chats, card endings, accounts, receipt address, permit tracker.
7. Turn features on one at a time, in a stated order, with the 60-day review last.
8. **Retire the old scheduled checks one by one**, each only after its replacement has been right for 5 working days. A
   checklist screen in Settings names each old check, its replacement, and the days it has run clean:

| Old check | Replacement |
| --- | --- |
| Receipts to accounting | Receipts (CC16) |
| Calendar sync from email | Sweep (CC15) |
| Nobody left waiting | Waiting on you (CC14, CC15) |
| Morning brief | Morning brief (CC17) |
| Monday weekly preview | Weekly preview (CC17) |
| Next day schedule check, and its email | Crew schedule check (CC17) |
| Build watch | Build status (CC17) |
| Permit check | Keep it. Stop only if the city test (CC17) proves complete |

The app cannot stop those checks. The screen tells him when to.

9. Make the repo private: the Mac needs a GitHub sign-in first, or updates stop. Give the steps and the test.

## 3. Whole-system checks

1. Repeats: month ends, leap day, daylight saving changes, "after last done", skipped, done late.
2. Lists: both logins at once, no lost change. Usable at 390 pixels wide and on the touch screen.
3. Packages and trips on invented emails, including changed and cancelled ones. Not mine never returns.
4. A fake day end to end with every feature on: texts, mail, a receipt, a delivery, a late invoice, a missing schedule.
   State the number of Claude calls: at most 2 sweeps plus button presses.
5. Every switch off: no outside call, no Claude call, no Messages access.
6. Search the whole repo, its history since CC13, logs and test output for personal data, keys and card numbers: none.
7. check-all.sh green, with the final counts recorded in chain.md.
