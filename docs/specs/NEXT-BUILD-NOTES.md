# Notes for the next Command Center build

Collected while Josh tests CC18 (live since 2026-12-25). Nothing here is built yet. When testing ends, the chat session
turns these into one build spec under docs/process.md. Section numbers below are not spec sections.

## 1. Josh's decisions, verbatim

- Josh, 2026-12-25 (Mac chat session): "i wanted this to be a software the run locally and can be added to the bar at the
  bottom of the mac. then the windows pc and iphone remotely connect and also act like a native software"
- Josh, 2026-12-25, choosing option A (installable app: Dock and Applications on the Mac, taskbar and Start menu on the
  Windows PC, Home Screen on the iPhone, each in its own window, no store, no cost) over B (separate native apps): "ill go
  with a now but might switch to partially b later. i like the idea of a native software for the mac and windows
  machines. im not doing anything with the native iphone app for now. before we build these, lets finish testing so any
  updates can be built at the same time"

Background: COMMAND-CENTER-HANDOFF.md says "Locally hosted desktop software, not a hosted website. A desktop window on
the Mac mini and on Josh's Windows PC". CC1 chose a browser in app mode (CC1-status D-2) and no build added a Dock icon.
Mobile was "held until the build is complete". Leave room for native Mac and Windows apps later (option B, partly).

## 2. Found during setup

- **Installer port move misses a two-line plist.** scripts/install-mac.sh reads OLD_PORT with a one-line sed
  (`<key>PORT</key><string>N</string>`). The installed app plist had them on separate lines, so on 2026-12-25 the move
  from 3000 to 3100 skipped step 4b: the tunnel's `~/.cloudflared/config.yml` kept `localhost:3000`. The chat session
  changed that one line by hand before running the installer (old file kept as config.yml.before-port-3100). Fix the
  detection and add a test with a multi-line plist.
- **No touch-screen launcher file** (`~/start-touch.command`) was found on the Mac, so the port move had none to change.
- **EZ Draft does not take /Users/Shared/heavy-work.lock yet** (an EZ Draft ticket, not this repo). Needed before the
  24-hour test in assistant_go_live.md step 1. EZ Draft is paused until Josh resumes it.

## 3. Found during Josh's testing

- **Public home page and privacy policy, for publishing the Google consent screen.** Google's Audience page blocks
  "Publish app" (still Testing, so every Google sign-in expires after 7 days): "Valid app name, support email, homepage
  url, and privacy policy url are required for switching the app to external production mode." Both links must be on an
  authorized domain: worthpropops.com (registered at Cloudflare 2026-11-19, serves only the tunnel today). The Google
  Cloud project is under Josh's personal Google account; 4 accounts connect (Josh personal, Josh work, Christine, the
  intake mailbox). Josh, 2026-12-25, choosing "B" (add the pages to Command Center in the next build) over a Cloudflare
  Pages upload now or staying in Testing: "B / keep family name out of it". So: no family name on either page. The pages
  must open without the Cloudflare Access PIN (an Access bypass for those two paths; say so in the go-live guide) and
  without a Command Center sign-in. Terms of service are not required. Until this lands, Google feeds need Reconnect
  every 7 days.
- **EZ Binder refuses Command Center's sign-in** (go-live step 4, 2026-12-25). EZ Binder answered: "This sign-in request
  didn't come from Claude (claude.ai), so EZ Binder won't connect it." The connector contract (EZ-BINDER-CONNECTOR.md)
  marked this "Not proven". The account used does not matter; EZ Binder checks the client. Josh: EZ Binder "is my
  software". The fix is on the EZ Binder side: allow Command Center as a client (its registration with redirect
  `https://command.worthpropops.com/api/auth/ezbinder/callback`), or give it its own key. EZ Binder's code is not on this
  Mac or under jsbishop14-art on GitHub. Until then the EZ Binder connection switch stays off. The older CC6 API-key
  client (ez_binder_api_key is set) is untested.
- **scripts/messages/selftest looks for the wrong database.** It defaults APP_DB to
  `~/Library/Application Support/CommandCenter/cc.db`; this Mac's install uses `~/.commandcenter/cc.db`
  (CC_CONFIG_DIR). So `--send-to-me` said "enter your mobile number" although `texts_my_number` is saved, and
  `--report-junk` / `--report-voicemail` would have the same problem. Setting CC_DB_PATH alone does not help: any one
  CC_* place variable switches the script into test mode and points every other place at /nonexistent. Fix: read the
  app's real config folder (as the installer does) and keep test mode separate from CC_DB_PATH. Workaround used
  2026-12-25: set all five variables (CC_MESSAGES_DB, CC_CALLS_DB, CC_VOICEMAIL_DB, CC_OSASCRIPT, CC_DB_PATH).
- **Token meter is hard to find (Josh, 2026-12-25: "i dont see the meter anywhere convienent").** It shows only in
  Settings → Assistant → Token meters and in the Sync button's panel. It read 0 correctly: `claude_calls` had no rows,
  because no Claude-using feature had run yet. Next build: put it somewhere Josh sees every day (Home or the top bar),
  wording and place to be settled with the interface work in section 1.
- **Sweep's Google error hides the reason.** The sweep stopped twice on 2026-12-25 (12:00 scheduled, 16:37 Run now) with
  "Google answered with an error (403)". `src/lib/mail/api.ts` throws away Google's answer, so the app cannot say why
  (Gmail API not turned on in the Cloud project, or a permission left unticked at Connect). Fix: keep Google's reason and
  show it on Problems with what to do.
- **Josh's Google Cloud to-do, tabled until after the fix build (Josh, 2026-12-25: "table this until after the fix
  build and ill do all cloud.google things at the same time").** (1) Check the Gmail API is turned on, then Run now on
  the sweep. (2) Publish the consent screen with the new home and privacy pages, so sign-ins stop expiring every 7 days.
