# CC17 build spec: jobs and the day

Read first: ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md. No Claude in this build. All text is assembled by code.

## 1. Checks on the jobs

- **Tomorrow's crew schedule.** Sunday to Thursday at 3:30 PM (editable): if tomorrow has no crew entries in EZ Binder and
  is not a company holiday, an item says so with a link. At 4:30 PM, still nothing: one text to himself. Setting the
  schedule clears it. Dated tasks alone do not count as a schedule.
- **Missing daily logs.** Each morning, days in the last 14 with clocked time and no log, by job. Clears when filed.
- **Punch items.** From a client text or photo, **Add punch item** opens a short form filled in by code (job, title,
  location). Confirming adds it to EZ Binder. Open counts show on the job.
- **Permits.** Read only the main permit tracker, a Google Sheet chosen in Settings, through his work Google account with
  read-only access: client, address, permit number, stage, hold, waiting on, next action, due and expiry dates. **Never
  open the per-job checklists: they hold portal passwords.** Items for anything due in 7 days, a hold, or an expiry in 60
  days. A Permits screen lists every open permit with its city link.
- **City records, as a test.** The public record page can be read without signing in. For permits with a public link, try
  reading status by code twice a day and show it beside the tracker's as "City says", with the time. No sign-in, no form,
  no check meant to stop robots is ever attempted; if a city blocks it, mark that city "not available". It never writes to
  the tracker. The existing Claude permit check keeps running until Josh stops it.

## 2. The day

- **Drive times with traffic.** A small Swift helper uses the Mac's own MapKit to ask for a driving time between two
  addresses for a given departure time. No key, no account. Ask once when an appointment is set, again that morning, and
  90 minutes before. Keep requests few, and wait and retry when limited. Show "about 35 min at 8:15 AM" and **Leave by**
  with a 10 minute cushion (editable). If MapKit gives no answer, show a map link and no guess. Leave a place for a second
  provider, not built.
- **Day plan.** Today's stops in order with drive times, leave-by times, tight or impossible gaps flagged, and an order
  that drives less when times are flexible. It suggests; it never moves an appointment.
- **Prep brief** for each meeting or site visit, ready an hour before: who, address, job, last messages, open punch items,
  money owed, last daily log, permit stage, and promises still open.
- **Morning brief** at 6:30 AM on Home, touch screen 1, and by email to himself: the day plan, tomorrow's first stop, what
  is due, Needs you by age, overdue money, permits, weather.
- **Daily recap** in the last sweep summary of the day: handled, still open, tomorrow's first items.
- **Weekly preview** Monday 6:30 AM in the morning brief: the week by day, overlaps, and the oldest open items.
- Each has its own switch and time. An empty section is left out.

## 3. Build status, small

The Builds screen already exists. Add: a project's main working branch can be set (some merge to a branch other than
main); "Paused" shown when a project's state file says so; and an item when a project that is not paused has pushed
nothing for 6 hours (editable, off per project). No Claude. Reading GitHub needs the token already described in the guide.

## 4. Checks

1. Schedule check: entries, none, holiday, tasks only, set after the first item, EZ Binder unreachable (says so once).
2. Permits: only the one sheet and tab can be read, proved by a test that a checklist id is refused. Dates trigger items
   once each. City page: read, changed layout, blocked.
3. Drive times with a stub helper: normal, slow, limited, no route, bad address. The time asked for is the departure time.
   The helper compiles on this Mac and gives a time between two public landmarks (allowed: it is not personal data).
4. Day plan: tight gap, impossible gap, no address, two calendars, flexible stops.
5. Briefs build with every source missing in turn. No Claude call anywhere (static test).
6. Stalled, paused and active builds each show correctly.
7. As both logins, from the menu. Christine's briefs hold her items and the shared ones, not his messages or money.
