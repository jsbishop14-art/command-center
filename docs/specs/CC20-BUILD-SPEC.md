# CC20 build spec: new look, Settings by category, phone Home, one combined week

Read first: NEXT-BUILD-NOTES.md section 4 (Josh's words and choices), then the mockups in docs/mockup/: HomeNew, HomePanels,
HomePhone, SettingsNew. They hold made-up data. For Home and Settings they replace Main.dc.html. Bring all of these with the
first commit.

## 0. Josh's words

- 2026-12-25: "settings should be broken into categories and all items that have a corresponding piece should be close to
  each other." and "i dont like the look overall look or layout."
- 2026-12-25, on the week: "it should be everything, not just jobs this week. this should combine ez binder, personal
  schedule, work schedule, and christines schedule. There will be repeated items between my work schedule and ez binder.
  there needs to be a safeguard that filters to make sure there are no duplicates."
- 2026-12-25 about 19:45: "A. the schedule change applies to desktop as well. both should show the same combined calendars
  with a duplicate protection. make that correction and proceed to build."
- The rest are quoted in NEXT-BUILD-NOTES.md section 4.

## 1. What Josh and Christine get

1. **Home on the desktop** as in HomeNew: indigo menu, greeting with the number of things that need you, six pills, one item
   opened up, four tiles, the side column (Today, Money, Claude this week), then This week.
2. **Pills** open a panel over Home (HomePanels) with the item's own working buttons and a link to its full screen. X, Escape
   or the dimmed page closes it and Home is where it was. A pill whose feature is off is left out.
3. **Home on a phone** as in HomePhone: Today, Permits, four pills, the week by day, a menu button. Nothing else.
4. **One combined week**, the same on both: EZ Binder, Josh work, Josh personal and Christine, 7 days from today. The phone
   shows today in its own card and the other six days in the strip. The desktop shows jobs as rows, then Work, Personal and
   Christine. Two weeks still opens the longer view. Every entry says where it came from.
5. **No repeats** (section 2).
6. **Settings** as in SettingsNew: eleven categories, search across all, every key, time, number and address on the card of the
   feature that uses it, a count of what is left to finish, Save on a card once something in it changes.
7. **The menu** groups screens as drawn. A joined entry opens one screen with tabs. Kanban in progress, projects, trips and
   handed-over items leave Home and are reached from the menu; handed-over items get a tab under Lists and reminders and keep
   Take back and OK.
8. **Every other desktop screen** takes the new colors, type, menu and card style without moving its content. The touch
   screen keeps its layout and look.

## 2. The no-repeats rule

One function decides, used by the desktop, the phone and nothing else. All code, never Claude. It changes what is shown,
never a calendar or an EZ Binder record.

| Case | What shows |
| --- | --- |
| The app made both for the same item | One entry |
| Google calendars: same title, start and end | One entry |
| EZ Binder and a calendar: same day, same job, starts within 15 minutes, a shared word for the work | One entry |
| Same day and job, but the times or words do not match, or one has no time | Both, under Same thing? with Same and Different |
| Different days, or two different jobs | Both, never asked |

- A joined entry opens to each calendar's own wording, with "Not the same, show both".
- An answer is kept until one of the two moves to another day or time or changes its title. If a joined pair stops matching,
  both show.
- A calendar that is not connected, or was last read over 2 hours ago, is named beside the week. EZ Binder refuses the app's
  sign-in today (NEXT-BUILD-NOTES.md section 3), so the week must work and say so without it.
- The stored EZ Binder tasks have no times. Read times through get_schedule, already an allowed tool, against the stub. Its real
  answer has not been seen: read it leniently, and an entry with no time is an all-day one. Add no new tool name.

## 3. What must stay true

- Who may see and do what stays exactly as in CLAUDE.md section 7. For Christine: no Last summary or Missed calls pill, and no
  top item, tile or panel made from Josh's messages, on any board. On Bishops the same holds for Josh.
- `/settings#assistant`, `#texts`, `#jobs-day` and `#audit-accounts` open the right category. Words such as "below" and
  "under Keys above" in setup hints name the new place instead.
- All 40 switches and 11 keys are still reachable. No switch changes its on or off state, and no saved value is lost.
- The Outfit font is kept in the app. No page asks Google or anyone else for a font.
- New screens and panels work by keyboard, and at 390 pixels wide nothing scrolls sideways.
- No new outside call and no new Claude call.

## 4. Decided without asking (can be changed)

- The one opened item: pinned or urgent first, then due today or past due, then the oldest. The four tiles follow in that order.
- The phone layout shows below 768 pixels wide. Other screens at phone width stay usable, not redesigned.

## 5. Checks, each with its number stated

1. Every row of the table in section 2, plus: two visits to one job on one day, an all-day EZ Binder task beside a timed work
   event, a moved event after an answer, Not the same, and an event at midnight on the daylight saving days.
2. A control that must fail: with the rule turned off in the test, the repeats show.
3. The desktop and the phone show the same entries for the same 7 days, compared by code.
4. Every pill, as each login, opened by clicking, used, and closed each of the three ways.
5. Every switch and key found in the code is found on the Settings screen, and a made-up name is not. The four old links land.
6. Permission tests state the answer for both logins on every new panel, tab and week entry.
7. Every screen reached from the new menu as each login. Tests of the old layout are changed to the new one, not deleted.
8. Screenshots of Home, Settings, the phone Home and one joined screen, compared by eye with the mockups. Say what differs.
9. No request leaves for a font, seen in the browser test's own network list.
10. check-all.sh green.

## 6. Landing: NOT approved

Josh's merge approval covers CC13 to CC18 only. Do not merge CC20 to main. When every check passes, write CC20-ASK-1 in the
status file (may it land, and that the updater then installs it at 3:00 AM), push, and end.
