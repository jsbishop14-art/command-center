# Connecting Google (calendars, Gmail, intake)

This connects Command Center to Google so the Today panel shows your real calendars, Awaiting reply
and nudge drafts use your real Gmail, and notes emailed or texted to the intake address become
pending notes. You do this once on the Mac mini. It takes about fifteen minutes, mostly waiting on
Google's screens.

Command Center **reads** your mail and calendars and **creates drafts**. The only email it can send
is your own summary, and later receipts, to the two addresses you set in Settings. On your work
calendar it can add a time both sides agreed on, and take off only what it added. It never invites
anyone, and never changes an event that has other guests (CLAUDE §8, docs/guides/sweep_setup.md).

## What you are setting up

Google requires an "OAuth client" — an app identity it recognises — before it will let Command
Center sign you in. You create one free Google Cloud project, turn on the Calendar and Gmail APIs,
add the Google accounts that will connect, and copy a client ID and secret into Command Center.

You will connect, each to whichever Google account owns it:

- the three calendars (Josh work, Josh personal, Christine),
- Gmail (Josh's mailbox) — for Awaiting reply and nudge drafts,
- the intake mailbox **evanmbishop23@gmail.com** — notes emailed or texted here become pending
  notes. Connect this one while signed in to that account.

## Step 1 — Create the Google Cloud project

1. Go to https://console.cloud.google.com/ and sign in with your Google account.
2. Top bar → the project dropdown → **New project**. Name it `Command Center`. Create it, then make
   sure it is the selected project.

## Step 2 — Turn on the Calendar and Gmail APIs

1. **APIs & Services → Library**.
2. Search **Google Calendar API** → open it → **Enable**.
3. Search **Gmail API** → open it → **Enable**.

## Step 3 — Set up the consent screen

1. **APIs & Services → OAuth consent screen**.
2. User type: **External** → Create. (Internal is only for Google Workspace organisations; your
   accounts are personal Gmail, so choose External.)
3. Fill the required fields: app name `Command Center`, your email for the support and developer
   contact. You do not need a logo. The home page and privacy page come later, under "Publish it". Save and continue.
4. **Scopes**: you can leave this empty here — Command Center asks for exactly the scopes it needs
   when you connect (read Calendar, change events on the Josh work calendar only, read Gmail, create Gmail drafts, and
   send the summary). Save and continue.
5. **Test users**: add every Google account that will connect — your main account, Christine's
   account, and **evanmbishop23@gmail.com**. Save and continue.

### Leaving the consent screen in "Testing" (read this)

If you leave the consent screen in **Testing** (not Published), Google treats the connection as a
test: **refresh tokens expire after 7 days**. In plain terms, about once a week each connection
stops working and Command Center shows it on the **Problems** screen with a **Reconnect** button —
you click Reconnect and sign in again, which takes a few seconds per account.

### Publish it, so sign-ins stop ending every 7 days

1. Do "Let Google's two pages through" in docs/guides/assistant_go_live.md, step 3, so Google can open them.
2. In Command Center, open **Settings, Accounts**, and find **Home page for Google's consent screen**. Press **Copy**. The address must
   start with `https://`. If it starts with `http://localhost`, the app does not know its tunnel address yet: see step 4
   below.
3. In Google Cloud, open the consent screen's **Branding** page. Paste it under **Application home page**.
4. Copy **Privacy policy for Google's consent screen** the same way. Paste it under **Application privacy policy link**.
5. Under **Authorised domains**, add the last two parts of the address, for example `yourhome.example`.
6. Press **Save**.
7. Open the **Audience** page and press **Publish app**.
8. In Command Center, press Connect again on each connection. The old sign-ins still end after 7 days.

If Google asks you to prove you own the domain or to send the app for review, stop there and tell Claude.

Because you are the only users, publishing to "In production" for your own accounts is fine and stops the
7-day expiry. Google may show an
"unverified app" warning on the sign-in screen; click **Advanced → go to Command Center** to
continue — verification is only needed for apps shared with the public, which this is not (spec §5
keeps the consent screen unpublished for outside users; publishing for your own accounts is your
choice).

## Step 4 — Create the OAuth client

1. **APIs & Services → Credentials → Create credentials → OAuth client ID**.
2. Application type: **Web application**. Name: `Command Center`.
3. **Authorised redirect URIs** → Add URI. Enter the redirect URI exactly as Command Center shows
   it in **Settings, Accounts** (the line that reads
   `http://localhost:3100/api/auth/google/callback`). If you also reach the app through the tunnel
   hostname, add that one too, e.g.
   `https://command.yourhome.example/api/auth/google/callback`. Set `CC_PUBLIC_URL` (or the
   `public_base_url` app setting) to the tunnel address so the URI Command Center shows matches what
   you register here.
4. Create. Google shows a **client ID** and a **client secret** — keep this dialog open for the next
   step.

## Step 5 — Enter the client ID and secret, turn the live switch on

1. In Command Center: **Settings, Accounts**. Enter the **Google OAuth client ID** and **Google OAuth
   client secret**. They are stored encrypted in the secret store and never shown back in full.
2. On the Mac mini, add `CC_LIVE_FEEDS=1` to
   `~/Library/Application Support/CommandCenter/env`, then restart the app:

   ```
   launchctl kickstart -k gui/$(id -u)/com.bishop.commandcenter.app
   ```

   Until `CC_LIVE_FEEDS=1` is set, Command Center uses its built-in sample calendars and mail so the
   screens are never empty; it does not call Google.

## Step 6 — Connect each account

1. **Settings, Calendar and day**: click **Connect** on each calendar. Google's own sign-in opens; sign
   in to the account that owns that calendar and allow the access it asks for: read only, except Josh
   work, which also asks to change events. Christine connects her calendar from her own login.
2. **Settings, Accounts**: click **Connect** on **Gmail** (sign in as Josh), and in **Settings, Inbox and Kanban** on **Intake
   mailbox** (sign in to evanmbishop23@gmail.com). Gmail asks to read mail, manage
   drafts and send. If you connected Gmail or Josh work before the sweep was built, connect both again.
3. Click **Refresh** (top bar). The Today panel fills with real events; Awaiting reply and the Inbox
   fill from real mail.

## If a connection stops working

An expired or revoked sign-in shows on the **Problems** screen (reached from the kanban) with the
feed name and a **Reconnect** button. When Google refuses for another reason, that screen says which, for example a service that is turned
off or a permission left unticked, and has a button to the place that fixes it. Click it and sign in again; the feed resumes. This is the
weekly event described in Step 3 if you left the consent screen in Testing.

## The permit tracker

It has its own sign-in and needs the Google Sheets API turned on: docs/guides/jobs_and_day_setup.md section 3.

## Disconnecting

**Disconnect** on any calendar, Gmail or the intake mailbox removes its stored token from the Mac
mini. The feed stops updating until you connect it again.
