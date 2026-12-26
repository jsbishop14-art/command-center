# CC21 build spec: installable app, public pages, fixes from testing

Read first: NEXT-BUILD-NOTES.md sections 1 to 3. Runs after CC20 lands.

## 0. Josh's words

- 2026-12-25: "i wanted this to be a software the run locally and can be added to the bar at the bottom of the mac. then the
  windows pc and iphone remotely connect and also act like a native software"
- 2026-12-25: "ill go with a now but might switch to partially b later." (A: an installable app, no store, no cost.)
- 2026-12-25, on the public pages: "B / keep family name out of it"
- 2026-12-25 about 19:45: "proceed to build."

## 1. What Josh gets

1. **An app of its own** on the Mac's Dock, the Windows taskbar and the iPhone Home Screen, each opening in its own window with
   its own icon and name. It must still install and open through the Cloudflare login on the tunnel address. A short guide
   gives the steps for each device, one action per step. No store, no cost, no native code.
2. **A public home page and a privacy page** that open with no Command Center sign-in, for Google's consent screen. No family
   name, no private data, nothing else becomes public. The go-live guide says how to let those two addresses past the
   Cloudflare login; Josh does that step.
3. **Google's reason shown.** When Google refuses, Problems says why in plain words and what to do, instead of only "403".
4. **The self-test finds the real app data folder** (scripts/messages/selftest), with test mode kept separate from CC_DB_PATH.
5. **The installer's port move** reads a two-line service file as well as a one-line one.

## 2. What must stay true

- Every other address still needs a sign-in. The two pages reveal nothing about jobs, people or what is connected.
- Nothing private is stored for offline use. With no connection the app says so.
- An installed app shows the new version after an update without being reinstalled.
- The real Messages, installed copy, tunnel and Google are never touched. Items 4 and 5 are tested on invented files.

## 3. Checks, each with its number stated

1. Signed out: the two pages open; every other page and API route in the app is refused, listed by code from the route files.
2. A search of both pages for the family name, email addresses and job names finds none.
3. The app's install details are valid and are fetched with the login cookie, and nothing private is in the offline store.
4. Google refusals: service turned off, permission missing, expired sign-in, and one unknown reason.
5. The self-test and installer each on the one-line and two-line or default and real-folder cases, and a control that fails.
6. check-all.sh green.

## 4. Landing: approved, unattended

As CC20-BUILD-SPEC.md section 6: the same words and the same rules.
