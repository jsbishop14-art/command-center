# CC21 status: installable app, public pages, fixes from testing

Branch: cc21-installable-app, from main edc03dd. Spec: docs/specs/CC21-BUILD-SPEC.md.

## RESUME

### Josh's words (spec section 0, verbatim)

- 2026-12-25: "i wanted this to be a software the run locally and can be added to the bar at the bottom of the mac. then the
  windows pc and iphone remotely connect and also act like a native software"
- 2026-12-25: "ill go with a now but might switch to partially b later." (A: an installable app, no store, no cost.)
- 2026-12-25, on the public pages: "B / keep family name out of it"
- 2026-12-25 about 19:45: "proceed to build."

### The run prompt (verbatim)

Unattended run in a FRESH session, started by scripts/run_chain.py. Your job is ONLY build CC21.
1. Read CLAUDE.md, docs/claude/chain.md, docs/specs/ASSISTANT-HANDOFF.md and the files your spec names. Any of them that
   is not on main yet is on origin/docs/next-builds: bring your spec, ASSISTANT-HANDOFF.md, EZ-BINDER-CONNECTOR.md and
   docs/guides/build_on_mac.md with your first commit. ASSISTANT-HANDOFF.md section 2 replaces older rules, including
   any in CLAUDE.md that still say GitHub Actions, Codespaces or CI.
2. git fetch origin. If origin/cc21-installable-app exists: check it out, report git status (never discard uncommitted work), read
   docs/sessions/CC21-status.md and continue from PICK UP HERE. Otherwise create cc21-installable-app from origin/main and the
   status file with a RESUME block quoting the spec's section 0 and this prompt verbatim.
3. Build docs/specs/CC21-BUILD-SPEC.md per docs/process.md section 4 (decide and log; hard stops only). Commit and push the feature branch
   after every step, every push with [skip ci]. Never start a GitHub Actions run. Keep a tool call printing output at
   least every 20 minutes. You are on Josh's own Mac: work only in this clone and temporary folders, use ports 3190 to
   3199 only, and stop every process you start.
4. No production grant. Production is Josh's Mac mini, which build sessions never touch (handoff section 7.5). Migrations land with the code and the Mac mini updater applies them. No real outside calls: use the stubs. No real email, ever. Unattended beside EZ Draft: follow section 6 of CC20-BUILD-SPEC.md. Table what only Josh can settle; build the rest.
5. Land when scripts/check-all.sh passes on the branch rebased onto current main and every check in the spec passed with
   its number stated. Josh pre-authorized this merge (CC20-BUILD-SPEC.md section 6); do not ask again. Merge to main
   with --no-ff and push. The merge commit message MUST start with "[Merge] CC21 (", state the commit tested and the
   counts, and contain [skip ci]. The updater installs it later. Record the landing in chain.md and the status file.
6. Then STOP. Do not start the next build. If a hard stop or a question for Josh blocks landing, write it in the status
   file's Questions section (plain text, full question, options, recommendation), push, and end. If the status file
   already holds questions with NO recorded answer, change nothing and end at once, saying so: Josh answers through the
   chat session or the Command Center dashboard, which record the answers in the status file.

### Grant and hard stops

- Grant, spec section 6 (verbatim):

  > Josh, 2026-12-25 about 19:50, answering "may CC20 (and CC21 once it passes) merge and install at 3:00 AM" and how to run beside
  > EZ Draft: "1. B 2. im stepping away. this will be unattended. please push this through to completion. this session is to act as
  > overwatch to ensure everything runs smoothly. if the processing power becomes a problem, slow the throttle on the command center
  > build and/or use more computing in the cloud. try to resolve any questions or issues based on the information at hand and previous
  > decisions made. if something absolutely cannot be resolved, table it until i can answer. that item is not to hold up the build.
  > everything else is to be built"
  >
  > Josh, a few minutes later, to the merge question: "2. a" (yes for CC20, and also CC21 once it passes).
  >
  > Meaning: run beside EZ Draft, and CC20 and CC21 may each merge once every check passes. The hard stops
  > are unchanged: spending money, a real text or email, deleting data, changing EZ Binder records, new access.
  >
  > While running beside EZ Draft:
  > - Take /Users/Shared/heavy-work.lock for builds and long tests, but EZ Draft does not use it yet, so expect a busy Mac.
  > - One heavy command at a time. Never stop, signal or read anything of EZ Draft's.
  > - A browser test that times out is run again on its own. It counts as passed only when a full check-all.sh run is green; never
  >   raise a limit or skip a test to get there. Record each one.
  > - An item only Josh can settle goes under "Tabled for Josh" in the status file with the question in full, not under Questions.
  >   Build everything else, leave that item out or switched off, and land without it.
  >
  > Record these words in chain.md with the landing.

- Hard stops: process.md section 4 item 3. Also spending money, a real text or email, deleting data, changing EZ Binder
  records, new access.

## Decided without asking

- D-1 The self-test asks the app's own service file which settings file the app starts with, and that file where the database is.
  Then it tries the two usual folders. Naming a database alone (CC_DB_PATH) is no longer test mode; naming any of the Mac's own
  places (Messages, calls, voicemail, osascript) is. When no data is found it says so, instead of asking for the number.
- D-2 Found while testing: the self-test could not read the app's database while the app was stopped, and then asked for a number
  already saved. Fixed. It still writes nothing there except a self-test's result.
- D-3 Google's reasons: only its one-word reason code is ever shown, never its sentences (src/lib/feeds/google-why.ts). A line
  is kept for reading and for changing apart, and leaves when that works again or the connection is made again. Also said now:
  a wrong client ID or secret (was called an expired sign-in), a sign-in that fails at Connect, and a nudge draft Google refused.
- D-4 The public pages are /about and /privacy. Each is one whole answer with no font, picture or script of its own, so only those
  two addresses have to be let past the Cloudflare login. They say Claude and Apple Maps by name, because Google wants a privacy
  page to say who gets information. No contact address: they point to the support address on Google's own sign-in screen.
- D-5 The health check used to give the two logins' names to anyone. Now it answers on this Mac (the updater's check) or to someone
  signed in, and nobody else. The practice Google sign-in page now wants a sign-in too.
- D-6 The app's name, colors, icons and helper file are plain files with nothing private, like the font: the app gives them without
  a Command Center sign-in, and on the tunnel they are behind the Cloudflare login. The install details are asked for with the
  login cookie. An iPhone asks for icons without it (read in WebKit's source), so its icon is inside the page.
- D-7 The helper file (public/sw.js) stores nothing at all, so nothing is kept offline and an update shows at once. It only gives a
  "No connection" page. An open window also says when the connection goes, when the sign-in ends and when a newer version runs.
  It never reloads by itself.

## Tabled for Josh

None.

## Questions

None.

## Progress

- Start, 2026-12-25: branch from main edc03dd, spec brought from docs/next-builds. The other named files were already on main.

- Step 1, the installer's port move and the self-test's folder. tests/unit/cc21-scripts.test.ts 10/10; cc13-beside, cc14-selftest
  and install-dryrun 27/27. The rest NOT RUN.

- Step 2, Google's reasons. tests/unit/cc21-google.test.ts 11/11. Full unit run 1153/1155: two old scans of where the draft and
  sheet addresses are, changed to the new place and passing alone. Browser NOT RUN.

- Steps 3 and 4, the public pages and the app. tests/e2e/cc21-app.e2e.ts 12/12 (11 in one run, the last one after its own wait was
  fixed). The other tests NOT RUN since.

- Step 5, the guides (docs/guides/install_app.md is new), CLAUDE.md and chain.md.

- Step 6, the notice at the top fixed after looking at it, the full check, and the landing.

## Checks (spec section 3), on 7ad73eb

1. Passed. 53 pages and routes, listed from the route files, asked signed out as they arrive through the tunnel: 49 refused, the 2
   public pages open, and 2 for signing in (its page, and its route, which wants a username and password). Control: a signed-in
   answer counts as open.
2. Passed. Both pages searched for the logins' names, every deal, contact, calendar and job name in the test data, the family name,
   the tunnel's domain, email addresses and phone numbers: 0 found. Control: a planted name, address and number are all 3 found.
3. Passed, 6 browser tests behind a stand-in for the Cloudflare login. The browser finds 0 faults in the install details and
   nothing that stops an install; they are asked for with the login cookie, and without it the login page answers. After 8
   screens as each login the offline store, databases and local storage hold 0 things (control: a planted page is found). No
   connection and a tunnel error both give the "No connection" page. A newer version shows without installing again.
4. Passed, 11 unit tests and 1 browser test as both logins: service turned off (3 services), permission missing, expired sign-in (2
   ways), an unknown reason, plus too many requests, a sheet not shared, and a wrong client ID or secret. Control: a server error
   is not called a refusal.
5. Passed, 10 unit tests: the installer on one line, two lines, and two lines with tabs and Windows line ends; the self-test on the
   default folder, the real folder from a one-line and a two-line service file, and the short folder. Controls: no port in the
   file moves nothing, the old way finds nothing on two lines, and with no app data the self-test fails and says so.
6. Passed. `sh scripts/check-all.sh` on 7ad73eb, exit 0: lint, types, generated types, build, unit 1155/1155 at each of three clocks
   (today, 2027-01-01, 2027-03-15), browser 173/173, 1537 seconds.

One run before the green one, on ed77c85 with the Mac at load 36, failed 5 of 1155 unit tests, all in cc19-spam and cc19-voicemail: 4 hit
the 5 second limit and 1 followed from them. Run alone at load 30 the two files failed 5 of 70, then 1 of 70, and the same 1 of
70 on main without this build, so the cause is the busy Mac. No limit was raised and no test was skipped. The green run waited for a
quieter Mac and used one test file at a time (VITEST_MIN_FORKS and VITEST_MAX_FORKS 1).

Not checked here, because it needs Josh's own devices and accounts: installing on a real iPhone, Windows PC and Dock; the real
Cloudflare login; Google accepting the two pages. The names of menu items in the guides are from memory and can differ by version.

## PICK UP HERE

Nothing. CC21 is done and lands with this commit's merge. It is the last build that has a spec.

## After landing: the 3:00 AM update of 2026-12-26 failed (branch cc21-update-fix)

- What happened: the updater rolled back to CC18 at 3:04 AM. The live app kept running. The staged build failed at its type check.
- Why: CC20 removed the screen "soon". The build being served still listed it in .next/types, and tsconfig.json has a build read that
  folder even when it builds into .next-staging. The full check builds into .next itself, which clears the old list, so it passed.
- Fix: a staged build uses tsconfig.staging.json (next.config.mjs), which lists its own folder instead. It is in the new version's own
  files because the updater that runs is the installed, older one.
- Proof: in a scratch copy, CC18 built and then ae2c09f staged fails with the same error; with the fix it builds, and a planted type
  error still stops it. tests/unit/cc21-update-build.test.ts 2/2, with a control.
