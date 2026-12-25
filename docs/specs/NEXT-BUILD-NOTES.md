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

(add here as they come)
