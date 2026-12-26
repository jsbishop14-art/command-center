# Setting up the jobs and the day (CC17)

Do this on the Mac mini at go-live, after EZ Binder, Gmail and the calendars are connected. Everything here is off until
you turn it on in Settings.

## 1. The times and where your day starts

Settings, **Jobs and permits** has the crew schedule and daily log times. **Calendar and day** has the briefs and where the
day starts, and **Software builds** the quiet hours. The times are already filled in:

- Tomorrow's crew schedule: 3:30 PM, and one text to you at 4:30 PM if it is still empty (Sunday to Thursday).
- Missing daily logs: 7:00 AM. Morning brief: 6:30 AM, with the weekly preview on Mondays.
- A prep brief is ready 60 minutes before a meeting. 10 minutes are added before Leave by.
- A software build counts as quiet after 6 hours with nothing pushed.

Enter the **address where the day starts**. Without it, the first stop of the day has no drive time.

## 2. Drive times

They come from Apple's maps on the Mac mini. There is no account and no key. The first time, the app builds a small helper,
which needs Apple's Command Line Tools. If they are missing, the Problems screen says so. To install them, open Terminal
and run: `xcode-select --install`

An appointment gets a drive time only when its place is a street address, or its title names a job that has an address in
EZ Binder.

## 3. The permit tracker

1. In the Google Cloud project you made for the calendars, open **APIs & Services, Library**, search **Google Sheets API**
   and press **Enable**.
2. In Settings, Jobs and permits, on the **Permits** card, press **Connect** and sign in with your work account. Google calls the
   permission "See all your Google Sheets spreadsheets". Google has no smaller one that fits. The app itself reads
   only the one tab you choose, and a test proves it refuses any other. It cannot change a sheet.
3. Open the tracker in the browser, copy its address into **Link of the tracker**, type the name of the **Tab** exactly as it
   is written at the bottom, and press Save.
4. Turn on **Permits**, open **Permits** in the menu and press **Read the tracker now**.

The tab needs a heading for the client or the address, one for the permit number, and one for the stage or the next action,
in its first 10 rows. It also uses hold, waiting on, due, expires and a link to the city's page. A column whose heading says
password, login or PIN is never read. The checklists of single jobs are never opened.

**City says** is a test. If a city's site turns the app away, asks for a sign-in or checks for robots, it says "Not available"
and is left alone until you press Try again. Keep your existing Claude permit check running until you are satisfied.

## 4. Punch items

Turn on **Punch items**. In Texts, open a client's conversation and press **Add punch item** under their message. Check the
form and press Add to EZ Binder. A photo cannot be sent along; add it in EZ Binder.

## 5. Software builds

Settings, **Software builds**: give a project a branch if its finished work goes somewhere other than main, and choose
"Never tell me" for one you do not want to hear about. "Paused" shows when the project's STATE.md has a line saying
`Status: Paused`. This needs the GitHub token (docs/guides/github_token.md).

## 6. Look at it once

- Compare tomorrow's Day screen with your calendar, and one drive time with Maps on your phone.
- Compare Permits with the tracker.
- The next morning, check that the brief is on Home and in your email.
