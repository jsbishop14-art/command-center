import type Database from "better-sqlite3";

// Explicit migrations (handoff 7.5, process.md section 6). Each migration lists the database
// objects it should produce, so the Mac mini updater can read them back after applying it
// (handoff 7.4 step 5). Soft delete where data matters; no tenant id or row security.

export type ObjectSpec = { type: "table" | "index"; name: string };

export type Migration = {
  id: string;
  expects: ObjectSpec[];
  up: (db: Database.Database) => void;
};

export const MIGRATIONS: Migration[] = [
  {
    id: "0001_foundation",
    expects: [
      { type: "table", name: "users" },
      { type: "table", name: "sessions" },
      { type: "table", name: "user_prefs" },
      { type: "table", name: "secrets" },
      { type: "index", name: "idx_sessions_user" },
      { type: "index", name: "idx_sessions_expires" },
    ],
    up: (db) => {
      db.exec(`
        CREATE TABLE users (
          id             INTEGER PRIMARY KEY,
          username       TEXT NOT NULL UNIQUE,
          display_name   TEXT NOT NULL,
          role           TEXT NOT NULL CHECK (role IN ('josh', 'christine')),
          password_hash  TEXT NOT NULL,
          password_salt  TEXT NOT NULL,
          created_at     TEXT NOT NULL,
          deleted_at     TEXT
        );

        CREATE TABLE sessions (
          id          TEXT PRIMARY KEY,      -- sha256 of the opaque cookie token
          user_id     INTEGER NOT NULL REFERENCES users(id),
          created_at  TEXT NOT NULL,
          expires_at  TEXT NOT NULL
        );
        CREATE INDEX idx_sessions_user ON sessions(user_id);
        CREATE INDEX idx_sessions_expires ON sessions(expires_at);

        CREATE TABLE user_prefs (
          user_id  INTEGER NOT NULL REFERENCES users(id),
          key      TEXT NOT NULL,
          value    TEXT NOT NULL,
          PRIMARY KEY (user_id, key)
        );

        -- Secret store (handoff 1.1). Values are AES-256-GCM ciphertext only; the plaintext is
        -- never stored, logged or returned in full.
        CREATE TABLE secrets (
          name        TEXT PRIMARY KEY,
          iv          TEXT NOT NULL,
          ciphertext  TEXT NOT NULL,
          tag         TEXT NOT NULL,
          updated_at  TEXT NOT NULL,
          updated_by  TEXT
        );
      `);
    },
  },
  {
    id: "0002_kanban",
    expects: [
      { type: "table", name: "kanban_snapshots" },
      { type: "table", name: "app_settings" },
      { type: "table", name: "action_tokens" },
      { type: "table", name: "kanban_problems" },
      { type: "table", name: "card_seq" },
    ],
    up: (db) => {
      db.exec(`
        -- The app's snapshot of the last version of every card file it has seen (handoff §4.6).
        -- A cache for computing before/after when a file changes directly, not the source of truth.
        CREATE TABLE kanban_snapshots (
          card_id    TEXT PRIMARY KEY,
          fields     TEXT NOT NULL,   -- JSON of the snapshot fields (card.ts cardSnapshotFields)
          updated    TEXT NOT NULL,   -- the card's updated timestamp when last snapshotted
          seen_at    TEXT NOT NULL
        );

        -- Global app settings for a single household (handoff §4.8 Duet switch, and others later).
        CREATE TABLE app_settings (
          key    TEXT PRIMARY KEY,
          value  TEXT NOT NULL
        );

        -- Action-layer tokens, one row per writer (handoff §4.8). Only the sha256 of the token is
        -- stored; the plaintext is shown once at issue and never again. Revocable in Settings.
        CREATE TABLE action_tokens (
          writer      TEXT PRIMARY KEY CHECK (writer IN ('claude', 'duet')),
          token_hash  TEXT NOT NULL,
          created_at  TEXT NOT NULL,
          revoked_at  TEXT
        );

        -- Files that failed frontmatter validation on load (handoff §4.9 Problems view). A failing
        -- file is never dropped; it is listed here with the reason until it validates or is removed.
        CREATE TABLE kanban_problems (
          file     TEXT PRIMARY KEY,   -- path relative to the kanban folder, e.g. cards/CC-0007.md
          reason   TEXT NOT NULL,
          at       TEXT NOT NULL
        );

        -- Monotonic card id counter. Only the app assigns ids, in sequence (handoff §4.3). A single
        -- row holds the last number used; it never goes backwards even if a card is discarded.
        CREATE TABLE card_seq (
          id    INTEGER PRIMARY KEY CHECK (id = 1),
          last  INTEGER NOT NULL
        );
        INSERT INTO card_seq (id, last) VALUES (1, 0);
      `);
    },
  },
  {
    id: "0003_home",
    expects: [
      { type: "table", name: "calendar_feeds" },
      { type: "table", name: "calendar_events" },
      { type: "table", name: "weather_readings" },
      { type: "table", name: "feed_state" },
      { type: "index", name: "idx_calendar_events_feed" },
    ],
    up: (db) => {
      db.exec(`
        -- The three fixed Google calendars shown on Home (handoff §2 Today, §7.3). A feed is
        -- "connected" when Josh signs it in from Settings; the OAuth token lives in the secret
        -- store (spec §3), never here. color is the per-person colour from the mockup legend.
        CREATE TABLE calendar_feeds (
          slug          TEXT PRIMARY KEY,
          label         TEXT NOT NULL,
          owner         TEXT NOT NULL CHECK (owner IN ('josh', 'christine')),
          color         TEXT NOT NULL,
          sort          INTEGER NOT NULL,
          connected_at  TEXT          -- NULL until Josh connects it in Settings
        );
        INSERT INTO calendar_feeds (slug, label, owner, color, sort) VALUES
          ('josh_work',     'Josh work',          'josh',      '#16181D', 1),
          ('josh_personal', 'Josh personal',      'josh',      '#8A8F99', 2),
          ('christine',     'Christine personal', 'christine', '#2F5BD3', 3);

        -- Cached calendar events, replaced per feed on each Refresh (handoff §5.2, §7.3). No AI.
        CREATE TABLE calendar_events (
          id         TEXT PRIMARY KEY,   -- feed slug + external event id
          feed       TEXT NOT NULL REFERENCES calendar_feeds(slug),
          title      TEXT NOT NULL,
          starts_at  TEXT NOT NULL,      -- ISO-8601; all-day events use the date at 00:00
          ends_at    TEXT,
          all_day    INTEGER NOT NULL DEFAULT 0,
          location   TEXT,
          fetched_at TEXT NOT NULL
        );
        CREATE INDEX idx_calendar_events_feed ON calendar_events(feed);

        -- The last weather reading for the saved zip (handoff §2 top bar, §7.3). request_url is the
        -- request built from the saved zip, kept so a zip change is visible in the request (spec
        -- check 3). Weather comes from a free source with no paid key (spec §2).
        CREATE TABLE weather_readings (
          zip         TEXT PRIMARY KEY,
          temp_f      INTEGER NOT NULL,
          conditions  TEXT NOT NULL,
          rain_pct    INTEGER NOT NULL,
          hi_f        INTEGER NOT NULL,
          lo_f        INTEGER NOT NULL,
          request_url TEXT NOT NULL,
          fetched_at  TEXT NOT NULL
        );

        -- Health of each live feed, shown in the left-menu feed list (handoff §2, mockup Main).
        -- Updated on each Refresh. status is 'ok' or 'error'; detail is a short human note.
        CREATE TABLE feed_state (
          feed    TEXT PRIMARY KEY,
          status  TEXT NOT NULL,
          detail  TEXT NOT NULL,
          at      TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: "0004_inbox_email",
    expects: [
      { type: "table", name: "awaiting_dismissed" },
      { type: "table", name: "intake_seen" },
    ],
    up: (db) => {
      db.exec(`
        -- Awaiting reply threads Josh has marked "No reply needed" (handoff §2, spec §1). Hiding is
        -- per thread only, not future emails in it; a thread id stays here until it reappears with
        -- new activity. Rule-based, no AI. Gmail threads themselves are never stored in the app.
        CREATE TABLE awaiting_dismissed (
          thread_id  TEXT PRIMARY KEY,
          at         TEXT NOT NULL
        );

        -- Intake messages already turned into a pending note (handoff §4.4, §7.3). The intake poll
        -- (email and text-to-email) is "on arrival"; this keeps a second poll over the same message
        -- from creating a duplicate note. source_ref is the Gmail message id; note_id is the N-id.
        CREATE TABLE intake_seen (
          source_ref  TEXT PRIMARY KEY,
          note_id     TEXT NOT NULL,
          at          TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: "0005_deals_contacts",
    expects: [
      { type: "table", name: "deals" },
      { type: "table", name: "deal_estimates" },
      { type: "table", name: "deal_changes" },
      { type: "table", name: "contacts" },
      { type: "table", name: "contact_emails" },
      { type: "table", name: "contact_deals" },
      { type: "index", name: "idx_deal_estimates_deal" },
      { type: "index", name: "idx_deal_changes_deal" },
      { type: "index", name: "idx_contact_emails_email" },
      { type: "index", name: "idx_contact_deals_deal" },
    ],
    up: (db) => {
      db.exec(`
        -- Deals (handoff §3.3). EZ Binder does not hold deals; Command Center stores them here.
        -- Changed only through the action layer (handoff §4.8, spec §3), which writes these rows and
        -- a deal_changes line. Soft delete via deleted_at (handoff §6). Archive is a separate marker:
        -- an archived deal is hidden from Projects but still found by search (spec §3), so it is not
        -- a delete. boards is a JSON array ('["josh"]'); a deal shows on every board it lists
        -- (handoff §1.3), filtered in code like kanban cards. value is whole US dollars.
        CREATE TABLE deals (
          id                INTEGER PRIMARY KEY,
          name              TEXT NOT NULL,
          type              TEXT NOT NULL CHECK (type IN ('sale', 'development')),
          stage             TEXT NOT NULL,
          value             INTEGER,
          probability       INTEGER,
          current_task      TEXT NOT NULL DEFAULT '',
          next_action       TEXT NOT NULL DEFAULT '',
          next_action_date  TEXT,
          notes             TEXT NOT NULL DEFAULT '',
          boards            TEXT NOT NULL DEFAULT '["josh"]',
          customer_id       TEXT,
          job_id            TEXT,
          created_at        TEXT NOT NULL,
          updated_at        TEXT NOT NULL,
          archived_at       TEXT,
          last_actor        TEXT,
          last_run          TEXT,
          deleted_at        TEXT
        );

        -- Estimates Josh links to a deal (handoff §3.3). Several allowed. Status and total are read
        -- live from EZ Binder GET /estimates/{id} (a stub until CC6); only the link is stored here.
        CREATE TABLE deal_estimates (
          deal_id      INTEGER NOT NULL REFERENCES deals(id),
          estimate_id  TEXT NOT NULL,
          linked_at    TEXT NOT NULL,
          PRIMARY KEY (deal_id, estimate_id)
        );
        CREATE INDEX idx_deal_estimates_deal ON deal_estimates(deal_id);

        -- Deal history for the detail panel and Revert (handoff §3.3 history, §5.4). One row per
        -- change, holding the before/after of the changed fields so a Claude or Duet change can be
        -- reverted to its earlier values (spec check 2). undoes points at the row a revert undoes.
        CREATE TABLE deal_changes (
          id       INTEGER PRIMARY KEY,
          deal_id  INTEGER NOT NULL REFERENCES deals(id),
          at       TEXT NOT NULL,
          actor    TEXT NOT NULL,
          action   TEXT NOT NULL,
          before   TEXT,
          after    TEXT,
          run      TEXT,
          undoes   INTEGER
        );
        CREATE INDEX idx_deal_changes_deal ON deal_changes(deal_id);

        -- Contacts: lenders, partners and others who are not EZ Binder customers (handoff §3.4). EZ
        -- Binder customers are never copied here; they are looked up live.
        CREATE TABLE contacts (
          id          INTEGER PRIMARY KEY,
          name        TEXT NOT NULL,
          company     TEXT NOT NULL DEFAULT '',
          role        TEXT NOT NULL CHECK (role IN ('lender', 'partner', 'other')),
          phone       TEXT NOT NULL DEFAULT '',
          notes       TEXT NOT NULL DEFAULT '',
          created_at  TEXT NOT NULL,
          updated_at  TEXT NOT NULL,
          deleted_at  TEXT
        );

        -- Several email addresses per contact (handoff §3.4). Stored lowercased so Awaiting reply
        -- and Inbox suggestions can match a recipient by any of a contact's addresses (spec check 3).
        CREATE TABLE contact_emails (
          contact_id  INTEGER NOT NULL REFERENCES contacts(id),
          email       TEXT NOT NULL,
          sort        INTEGER NOT NULL DEFAULT 0,
          PRIMARY KEY (contact_id, email)
        );
        CREATE INDEX idx_contact_emails_email ON contact_emails(email);

        -- Contact ↔ deal links (handoff §3.4 linked deals; §3.3 deal's linked contacts). The one
        -- join serves both directions.
        CREATE TABLE contact_deals (
          contact_id  INTEGER NOT NULL REFERENCES contacts(id),
          deal_id     INTEGER NOT NULL REFERENCES deals(id),
          PRIMARY KEY (contact_id, deal_id)
        );
        CREATE INDEX idx_contact_deals_deal ON contact_deals(deal_id);
      `);
    },
  },
  {
    id: "0006_ez_binder",
    expects: [
      { type: "table", name: "ezb_money" },
      { type: "table", name: "ezb_jobs" },
      { type: "table", name: "ezb_tasks" },
      { type: "table", name: "ezb_proposals" },
      { type: "table", name: "ezb_events" },
      { type: "table", name: "ezb_sync" },
      { type: "index", name: "idx_ezb_tasks_job" },
      { type: "index", name: "idx_ezb_proposals_task" },
    ],
    up: (db) => {
      db.exec(`
        -- The money summary from EZ Binder GET /summary/ar (handoff §2 money tiles, spec §1). One
        -- row, replaced on each sync or webhook. Amounts are stored in whole cents so the tiles
        -- match EZ Binder "to the cent" (spec check 1). Open invoices is a count, not an amount.
        -- as_of is EZ Binder's reported timestamp; a stale update (older as_of) never overwrites a
        -- newer one (handoff §7.2 "keep the newest updated_at", spec §3).
        CREATE TABLE ezb_money (
          id                   INTEGER PRIMARY KEY CHECK (id = 1),
          open_ar_cents        INTEGER NOT NULL,
          received_week_cents  INTEGER NOT NULL,
          open_invoice_count   INTEGER NOT NULL,
          over_30_cents        INTEGER NOT NULL,
          as_of                TEXT NOT NULL,
          fetched_at           TEXT NOT NULL
        );

        -- GC jobs cache for the Projects grid (handoff §2: "GC jobs: from EZ Binder, grouped by
        -- computed phase"). Filled by sync and webhooks from EZ Binder (a stub until S156 is live).
        -- phase is EZ Binder's computed phase. billed/paid are whole cents. boards is a JSON array
        -- so a job shows on the boards it belongs to, filtered in code like deals (handoff §1.3).
        CREATE TABLE ezb_jobs (
          job_id       TEXT PRIMARY KEY,
          name         TEXT NOT NULL,
          phase        TEXT NOT NULL CHECK (phase IN ('sold_not_started', 'active', 'punch')),
          now_task     TEXT NOT NULL DEFAULT '',
          next_task    TEXT NOT NULL DEFAULT '',
          due          TEXT,
          billed_cents INTEGER NOT NULL DEFAULT 0,
          paid_cents   INTEGER NOT NULL DEFAULT 0,
          boards       TEXT NOT NULL DEFAULT '["josh"]',
          updated_at   TEXT NOT NULL,
          fetched_at   TEXT NOT NULL
        );

        -- Schedule tasks cache for the GC schedule grid (handoff §2 item 4). One row per task on an
        -- active or sold-not-started job. starts_on/ends_on are Eastern calendar dates (YYYY-MM-DD).
        -- kind drives the bar colour (task/inspection/mobilize). completed is set once a task is
        -- done, so the slip rule can tell a past-due task from a finished one (handoff §2.2).
        CREATE TABLE ezb_tasks (
          task_id     TEXT PRIMARY KEY,
          job_id      TEXT NOT NULL,
          name        TEXT NOT NULL,
          starts_on   TEXT NOT NULL,
          ends_on     TEXT NOT NULL,
          kind        TEXT NOT NULL DEFAULT 'task',
          completed   INTEGER NOT NULL DEFAULT 0,
          updated_at  TEXT NOT NULL,
          fetched_at  TEXT NOT NULL
        );
        CREATE INDEX idx_ezb_tasks_job ON ezb_tasks(job_id);

        -- Schedule-move proposals (handoff §2.2, spec §1). A proposal changes nothing in EZ Binder
        -- until Josh confirms the move there; each shows its source (josh, rule or claude). source
        -- is the proposer; actor is the X-EZB-Actor value sent on the proposal call. ezb_ref is the
        -- reference EZ Binder returns on the 202. status moves proposed → confirmed | rejected; a
        -- rule proposal is not repeated for the same task once it is confirmed or rejected (spec
        -- check 3). task_id is null for a whole-job move.
        CREATE TABLE ezb_proposals (
          id           INTEGER PRIMARY KEY,
          job_id       TEXT NOT NULL,
          task_id      TEXT,
          source       TEXT NOT NULL CHECK (source IN ('josh', 'rule', 'claude')),
          actor        TEXT NOT NULL,
          from_start   TEXT,
          from_end     TEXT,
          to_start     TEXT NOT NULL,
          to_end       TEXT NOT NULL,
          note         TEXT NOT NULL DEFAULT '',
          status       TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed', 'confirmed', 'rejected')),
          ezb_ref      TEXT,
          created_at   TEXT NOT NULL,
          resolved_at  TEXT
        );
        CREATE INDEX idx_ezb_proposals_task ON ezb_proposals(task_id);

        -- Every EZ Binder delivery the app has seen: webhooks and /changes entries (handoff §7.2
        -- "process each event id once"; spec checks 1 and 2). The event id is the primary key, so a
        -- second delivery of the same id is recognised as a duplicate and changes nothing. A
        -- bad-signature webhook is recorded here with outcome 'bad_signature' and refused (check 1).
        CREATE TABLE ezb_events (
          event_id     TEXT PRIMARY KEY,
          kind         TEXT NOT NULL,
          entity       TEXT,
          updated_at   TEXT,
          received_at  TEXT NOT NULL,
          outcome      TEXT NOT NULL CHECK (outcome IN ('processed', 'duplicate', 'stale', 'bad_signature'))
        );

        -- Sync bookkeeping (handoff §7.3): the /changes cursor and the last sync / last webhook
        -- times, shown as the EZ Binder feed state in the left menu. One row.
        CREATE TABLE ezb_sync (
          id            INTEGER PRIMARY KEY CHECK (id = 1),
          cursor        TEXT,
          last_sync     TEXT,
          last_webhook  TEXT
        );
        INSERT INTO ezb_sync (id, cursor, last_sync, last_webhook) VALUES (1, NULL, NULL, NULL);
      `);
    },
  },
  {
    id: "0007_sync",
    expects: [
      { type: "table", name: "sync_runs" },
      { type: "table", name: "sync_run_items" },
      { type: "table", name: "sync_changes" },
      { type: "index", name: "idx_sync_run_items_at" },
      { type: "index", name: "idx_sync_changes_run" },
    ],
    up: (db) => {
      db.exec(`
        -- One row per Sync-with-Claude run (handoff §5.1, §5.5). Claude runs only when Josh presses
        -- Run sync; there is no timer (handoff §8). items is the JSON list of item keys the run
        -- actually ran (an item with nothing new is skipped and left out). total_tokens is the sum
        -- of the per-item usage, so a run's usage line matches its own report (spec check 2). by is
        -- the login who pressed the button; the changes themselves are attributed to actor claude.
        CREATE TABLE sync_runs (
          id            TEXT PRIMARY KEY,   -- sync-YYYYMMDD-HHMMSS
          items         TEXT NOT NULL,      -- JSON array of item keys run
          skipped       TEXT NOT NULL,      -- JSON array of item keys skipped (nothing new)
          by            TEXT NOT NULL,      -- 'josh' | 'christine'
          total_tokens  INTEGER NOT NULL DEFAULT 0,
          started_at    TEXT NOT NULL,
          finished_at   TEXT
        );

        -- Per-item usage for a run (handoff §5.5: "type, items run, tokens and time"; the 30-day
        -- chart "split by Sync item"). One row per item that actually ran. model records which model
        -- the item used (§5.6 "the smallest that does the job well"). Skipped items get no row.
        CREATE TABLE sync_run_items (
          run_id  TEXT NOT NULL REFERENCES sync_runs(id),
          item    TEXT NOT NULL CHECK (item IN ('inbox', 'kanban', 'schedule')),
          model   TEXT NOT NULL,
          tokens  INTEGER NOT NULL DEFAULT 0,
          count   INTEGER NOT NULL DEFAULT 0,   -- number of changes this item made
          at      TEXT NOT NULL,
          PRIMARY KEY (run_id, item)
        );
        CREATE INDEX idx_sync_run_items_at ON sync_run_items(at);

        -- Every change a run made, for the results list and Revert / Revert all (handoff §5.1,
        -- §5.4). kind picks the revert path: an inbox suggestion is un-suggested, a kanban change is
        -- reverted by its log id, a schedule proposal is withdrawn in EZ Binder if still pending.
        -- target is the id that path needs (note id / log id / proposal id). payload is JSON the
        -- revert needs (e.g. an inbox note's pre-suggestion state). reverted_at is set once undone.
        CREATE TABLE sync_changes (
          run_id      TEXT NOT NULL REFERENCES sync_runs(id),
          seq         INTEGER NOT NULL,
          kind        TEXT NOT NULL CHECK (kind IN ('inbox', 'kanban', 'schedule')),
          target      TEXT NOT NULL,
          label       TEXT NOT NULL,
          sub         TEXT NOT NULL DEFAULT '',
          action      TEXT NOT NULL,          -- button label: 'Revert' or 'Withdraw'
          payload     TEXT,
          reverted_at TEXT,
          PRIMARY KEY (run_id, seq)
        );
        CREATE INDEX idx_sync_changes_run ON sync_changes(run_id);
      `);
    },
  },
  {
    id: "0008_builds",
    expects: [
      { type: "table", name: "builds_files" },
      { type: "table", name: "builds_commits" },
      { type: "index", name: "idx_builds_commits_repo" },
    ],
    up: (db) => {
      db.exec(`
        -- The Builds screen reads everything from GitHub (handoff §7.1); GitHub is stubbed like every
        -- other outside source (handoff §7.5, spec §6: no real GitHub reads/writes from CI). In the
        -- stub the modelled GitHub lives in these two tables so the UI reflects the app's own writes
        -- across requests and the checks can verify them; CC_LIVE_GITHUB=1 on the Mac mini uses the
        -- real GitHub API instead (never exercised by tests). The current content of each file on each
        -- repo/branch. The app reads status files, chain.md, budget.json and usage.jsonl from here and
        -- writes only status files + chain.md on build branches and budget.json (spec §3, check 4).
        CREATE TABLE builds_files (
          repo        TEXT NOT NULL,
          branch      TEXT NOT NULL,
          path        TEXT NOT NULL,
          content     TEXT NOT NULL,
          updated_at  TEXT NOT NULL,
          PRIMARY KEY (repo, branch, path)
        );

        -- One row per commit the modelled GitHub holds: the seeded history (merge commits on main for
        -- landed builds, the newest commit on each build branch for "last activity") and every commit
        -- the app makes (an answer commit on a build branch, a budget commit on build-control). A
        -- Landed build is a commit on main whose message starts "[Merge] <NAME> (" (handoff §7.1);
        -- an answer commit carries [skip ci] (check 3); paths is the JSON list of files it touched,
        -- so check 4 can audit that the app only ever writes the three allowed kinds of file.
        CREATE TABLE builds_commits (
          id            INTEGER PRIMARY KEY,
          repo          TEXT NOT NULL,
          branch        TEXT NOT NULL,
          sha           TEXT NOT NULL,
          message       TEXT NOT NULL,
          author        TEXT NOT NULL,
          committed_at  TEXT NOT NULL,
          paths         TEXT NOT NULL DEFAULT '[]'
        );
        CREATE INDEX idx_builds_commits_repo ON builds_commits(repo, branch);
      `);
    },
  },
  {
    id: "0009_phone_lookup",
    expects: [
      { type: "table", name: "ftc_counts" },
      { type: "table", name: "ftc_sync_state" },
      { type: "table", name: "twilio_cache" },
      { type: "table", name: "phone_lookups" },
      { type: "table", name: "phone_marks" },
      { type: "index", name: "idx_ftc_counts_phone" },
      { type: "index", name: "idx_phone_lookups_phone" },
      { type: "index", name: "idx_phone_lookups_created" },
    ],
    up: (db) => {
      db.exec(`
        -- Phone lookup (handoff §8). No AI anywhere in this feature. Every outside source — Twilio
        -- Lookup v2, the FTC Do Not Call API and the FCC open-data API — is stubbed in CI, build
        -- sessions and local dev (spec §6, CLAUDE §3); the live path runs only on the Mac mini with
        -- CC_LIVE_PHONE=1 and the three keys set, and is never exercised by tests.

        -- FTC Do Not Call complaints, stored as aggregates, never raw (handoff §8.3, §8.5): one row
        -- per number per month. The FTC API cannot filter by number, so complaints are ingested into
        -- here and queried locally. phone is the bare 10 digits; month is the first of the month
        -- (YYYY-MM-01). complaints and robocalls are the monthly totals; last_seen is the most recent
        -- complaint date that month; top_subject is the most common subject that month.
        CREATE TABLE ftc_counts (
          phone        TEXT NOT NULL,        -- 10 digits
          month        TEXT NOT NULL,        -- YYYY-MM-01
          complaints   INTEGER NOT NULL DEFAULT 0,
          robocalls    INTEGER NOT NULL DEFAULT 0,
          last_seen    TEXT,                 -- YYYY-MM-DD
          top_subject  TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (phone, month)
        );
        CREATE INDEX idx_ftc_counts_phone ON ftc_counts(phone);

        -- A single row (id = 1) tracking the FTC ingest (handoff §8.3). synced_through is the last
        -- day the daily ingest has fully pulled. The 12-month backfill walks backwards from
        -- backfill_cursor (the next day to pull, newest-first) down to backfill_target (today minus
        -- 12 months); it saves the cursor after every page, so a restart resumes where it stopped.
        -- backfill_done flips to 1 once the cursor passes the target.
        CREATE TABLE ftc_sync_state (
          id               INTEGER PRIMARY KEY CHECK (id = 1),
          synced_through   TEXT,             -- YYYY-MM-DD, last fully-synced day (daily ingest)
          backfill_cursor  TEXT,             -- YYYY-MM-DD, next day to backfill (newest-first)
          backfill_target  TEXT,             -- YYYY-MM-DD, earliest day the backfill will reach
          backfill_done    INTEGER NOT NULL DEFAULT 0,
          updated_at       TEXT
        );

        -- Twilio Lookup v2 cache (handoff §8.3): one row per number, kept 30 days. A lookup within 30
        -- days reads here and makes no paid Twilio call (spec §3); Refresh forces a new call and
        -- overwrites the row. caller_type is BUSINESS / CONSUMER (or empty); line_type is Twilio's
        -- raw value (mobile, landline, fixedVoip, nonFixedVoip, tollFree, …).
        CREATE TABLE twilio_cache (
          phone        TEXT PRIMARY KEY,     -- 10 digits
          caller_name  TEXT NOT NULL DEFAULT '',
          caller_type  TEXT NOT NULL DEFAULT '',
          line_type    TEXT NOT NULL DEFAULT '',
          carrier      TEXT NOT NULL DEFAULT '',
          fetched_at   TEXT NOT NULL
        );

        -- Lookup history (handoff §8.5, §8.6): 90 days, then the daily job deletes older rows. source
        -- is 'desktop' or 'shortcut'; user is the login it is attributed to ('josh' / 'christine').
        -- reasons is the JSON list of plain-words reasons; detail is a JSON snapshot of the Twilio,
        -- FTC and FCC data as shown, so re-opening a row from history re-renders the card without a
        -- new lookup. verdict/score are as scored at lookup time; a later mark overrides the verdict
        -- on display (handoff §8.4).
        CREATE TABLE phone_lookups (
          id          INTEGER PRIMARY KEY,
          phone       TEXT NOT NULL,         -- 10 digits
          verdict     TEXT NOT NULL,         -- 'telemarketer' | 'unclear' | 'real'
          score       INTEGER NOT NULL,
          reasons     TEXT NOT NULL DEFAULT '[]',
          detail      TEXT NOT NULL DEFAULT '{}',
          source      TEXT NOT NULL CHECK (source IN ('desktop', 'shortcut')),
          user        TEXT NOT NULL,         -- 'josh' | 'christine'
          created_at  TEXT NOT NULL
        );
        CREATE INDEX idx_phone_lookups_phone ON phone_lookups(phone);
        CREATE INDEX idx_phone_lookups_created ON phone_lookups(created_at);

        -- Shared spam/real marks (handoff §8.4, §8.6): one active mark per number, visible to both
        -- Josh and Christine. A mark sets the verdict on every future lookup until removed (the row
        -- is deleted). user is who set it; it shows as "Marked spam by Josh".
        CREATE TABLE phone_marks (
          phone       TEXT PRIMARY KEY,      -- 10 digits
          label       TEXT NOT NULL CHECK (label IN ('spam', 'real')),
          note        TEXT NOT NULL DEFAULT '',
          user        TEXT NOT NULL,         -- 'josh' | 'christine'
          created_at  TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: "0010_google_oauth",
    expects: [
      { type: "table", name: "google_oauth_pending" },
      { type: "table", name: "feed_problems" },
    ],
    up: (db) => {
      db.exec(`
        -- Real Google sign-in (CC11 spec §1, §3, handoff §7.3). The OAuth flow, token refresh and
        -- the Calendar/Gmail API calls run only on the live path (CC_LIVE_FEEDS=1 with the Google
        -- client id and secret set). In CI, build sessions and local dev the transport is a stub
        -- Google that issues tokens, refreshes them and returns events, threads and messages — no
        -- real Google call is ever made there (spec §3, CLAUDE §3). Tokens and the client secret
        -- live only in the secret store, never here.

        -- In-flight OAuth state (CSRF): one row per "Connect" click, deleted when the callback
        -- consumes it. state is the opaque value sent to Google and echoed back; target is what is
        -- being connected (cal:<slug> | gmail | intake); by is the login that started it; a stale
        -- row (never completed) is harmless and cleaned up on the next consume for the same target.
        CREATE TABLE google_oauth_pending (
          state       TEXT PRIMARY KEY,
          target      TEXT NOT NULL,
          by          TEXT NOT NULL,
          created_at  TEXT NOT NULL
        );

        -- A connection that expired or was revoked (spec §1, check 2). Instead of failing quietly,
        -- the feed that could not refresh its token raises a row here; the Problems screen shows it
        -- with a Reconnect button. Cleared when the connection is restored or disconnected. target
        -- matches google_oauth_pending.target; label is the human name shown ("Gmail", a calendar).
        CREATE TABLE feed_problems (
          target      TEXT PRIMARY KEY,
          label       TEXT NOT NULL,
          reason      TEXT NOT NULL,
          at          TEXT NOT NULL
        );
      `);
    },
  },
  {
    id: "0011_assistant",
    expects: [
      { type: "table", name: "needs_you" },
      { type: "index", name: "idx_needs_you_open_source" },
      { type: "index", name: "idx_needs_you_board" },
      { type: "table", name: "assistant_problems" },
      { type: "table", name: "assistant_runs" },
      { type: "table", name: "claude_calls" },
      { type: "index", name: "idx_claude_calls_at" },
      { type: "table", name: "claude_plan_usage" },
    ],
    up: (db) => {
      db.exec(`
        -- The Needs you list (ASSISTANT-HANDOFF section 3, CC13 spec section 2). One row per thing
        -- that needs Josh or Christine. A row stays open until it is finished or skipped; a snoozed
        -- row is still open, just hidden until snoozed_until. Closed rows are the history. source +
        -- source_ref name where it came from: the partial unique index means the same source can
        -- never have two open items. actions is a JSON list of the item's own buttons.
        CREATE TABLE needs_you (
          id             INTEGER PRIMARY KEY,
          source         TEXT NOT NULL,        -- the feature that added it, e.g. claude-cap
          source_label   TEXT NOT NULL,        -- what the screen shows, e.g. Claude use
          source_ref     TEXT NOT NULL,        -- the one thing it is about
          title          TEXT NOT NULL,
          detail         TEXT NOT NULL DEFAULT '',
          board          TEXT NOT NULL CHECK (board IN ('josh', 'christine', 'bishops')),
          job            TEXT,
          actions        TEXT NOT NULL DEFAULT '[]',
          pinned         INTEGER NOT NULL DEFAULT 0,   -- 1 = cannot be snoozed
          status         TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'finished', 'skipped')),
          arrived_at     TEXT NOT NULL,
          snoozed_until  TEXT,
          closed_at      TEXT,
          closed_by      TEXT
        );
        CREATE UNIQUE INDEX idx_needs_you_open_source ON needs_you(source, source_ref) WHERE status = 'open';
        CREATE INDEX idx_needs_you_board ON needs_you(board, status);

        -- Problems raised by the Assistant's code (a Claude reply that stayed invalid, an EZ Binder
        -- connection that needs signing in again, a changed EZ Binder tool). Shown on the Problems
        -- screen; removed when the cause clears. Never holds message text.
        CREATE TABLE assistant_problems (
          key         TEXT PRIMARY KEY,
          label       TEXT NOT NULL,
          reason      TEXT NOT NULL,
          link_href   TEXT,
          link_label  TEXT,
          at          TEXT NOT NULL
        );

        -- Sweep runs. slot is the scheduled Eastern wall time the run answers for (YYYY-MM-DDTHH:MM);
        -- unique, so one slot can never run twice. Run now has no slot.
        CREATE TABLE assistant_runs (
          id           INTEGER PRIMARY KEY,
          slot         TEXT UNIQUE,
          reason       TEXT NOT NULL CHECK (reason IN ('schedule', 'catch-up', 'button')),
          by           TEXT,
          started_at   TEXT NOT NULL,
          finished_at  TEXT,
          result       TEXT NOT NULL DEFAULT ''
        );

        -- One row per real run of the Claude command line, retries included, with the token counts
        -- the run itself reported. A count the run did not report is NULL and shows as "not read".
        -- Stubbed replies are never recorded here, so the meter holds real use only.
        CREATE TABLE claude_calls (
          id                     INTEGER PRIMARY KEY,
          at                     TEXT NOT NULL,       -- Eastern timestamp
          feature                TEXT NOT NULL,
          started_by             TEXT NOT NULL CHECK (started_by IN ('sync', 'sweep', 'button')),
          model                  TEXT NOT NULL,
          outcome                TEXT NOT NULL CHECK (outcome IN ('ok', 'invalid', 'failed', 'timeout')),
          input_tokens           INTEGER,
          output_tokens          INTEGER,
          cache_creation_tokens  INTEGER,
          cache_read_tokens      INTEGER,
          total_tokens           INTEGER,             -- NULL unless all four were read
          duration_ms            INTEGER NOT NULL
        );
        CREATE INDEX idx_claude_calls_at ON claude_calls(at);

        -- The whole plan's weekly use, as last reported by a run (a single row). Never mixed with
        -- claude_calls: this is every use of Claude on the plan, as a percentage.
        CREATE TABLE claude_plan_usage (
          id         INTEGER PRIMARY KEY CHECK (id = 1),
          pct        REAL,                            -- 0 to 100, NULL = not read
          resets_at  TEXT,
          read_at    TEXT NOT NULL
        );

        -- Sync runs: an item that could not run (Claude failed, or the weekly cap was reached), and
        -- whether the token count was really read (0 = show "not read", never zero).
        ALTER TABLE sync_runs ADD COLUMN failed TEXT NOT NULL DEFAULT '[]';
        ALTER TABLE sync_runs ADD COLUMN tokens_read INTEGER NOT NULL DEFAULT 1;
        ALTER TABLE sync_run_items ADD COLUMN tokens_read INTEGER NOT NULL DEFAULT 1;
      `);
    },
  },
  {
    id: "0012_texts",
    expects: [
      { type: "table", name: "texts_threads" },
      { type: "table", name: "texts_marks" },
      { type: "table", name: "texts_people" },
      { type: "table", name: "texts_jobs" },
      { type: "table", name: "texts_alerts" },
      { type: "table", name: "texts_sends" },
      { type: "index", name: "idx_texts_sends_at" },
      { type: "table", name: "texts_calls" },
      { type: "table", name: "texts_calls_done" },
    ],
    up: (db) => {
      db.exec(`
        -- Texts and missed calls (CC14 spec section 3). Message text is read live from this Mac's own
        -- Messages database and is never stored here. Times are Eastern timestamps.

        -- One row per conversation Josh may see: a work contact, an unknown number, or a group he
        -- picked. key is p:<number>, e:<email> or g:<chat id>. guids is a JSON list, because Messages
        -- keeps SMS and iMessage with the same person apart. wait_row is the message that started the
        -- wait; seen_row is the last one judged; dismissed_row is where he pressed No reply needed.
        CREATE TABLE texts_threads (
          key            TEXT PRIMARY KEY,
          kind           TEXT NOT NULL CHECK (kind IN ('work', 'unknown', 'group')),
          guids          TEXT NOT NULL,
          title          TEXT NOT NULL DEFAULT '',   -- a group's own name
          people         TEXT NOT NULL DEFAULT '[]', -- a group's members, as keys
          service        TEXT NOT NULL DEFAULT '',
          last_at        TEXT NOT NULL,
          last_mine_at   TEXT,
          unread         INTEGER NOT NULL DEFAULT 0,
          wait           TEXT NOT NULL DEFAULT 'none' CHECK (wait IN ('you', 'them', 'none')),
          wait_since     TEXT,
          wait_row       INTEGER,
          reason         TEXT NOT NULL DEFAULT '',
          seen_row       INTEGER NOT NULL DEFAULT 0,
          dismissed_row  INTEGER
        );

        -- What Josh said about a number or a group: work, personal, spam, or a group to include.
        CREATE TABLE texts_marks (
          key   TEXT PRIMARY KEY,
          mark  TEXT NOT NULL CHECK (mark IN ('work', 'personal', 'spam', 'group')),
          at    TEXT NOT NULL
        );

        -- What EZ Binder says about a number or email, so it is not asked again every time. found = 0
        -- means EZ Binder has nobody with it.
        CREATE TABLE texts_people (
          key         TEXT PRIMARY KEY,
          found       INTEGER NOT NULL,
          name        TEXT NOT NULL DEFAULT '',
          company     TEXT NOT NULL DEFAULT '',
          kind        TEXT NOT NULL DEFAULT '',   -- client, lead, sub
          contact_id  TEXT,
          checked_at  TEXT NOT NULL
        );

        -- EZ Binder's open jobs and whose they are, for "a client with an active job".
        CREATE TABLE texts_jobs (
          project_id   TEXT PRIMARY KEY,
          name         TEXT NOT NULL,
          client_id    TEXT,
          client_name  TEXT NOT NULL DEFAULT '',
          client_keys  TEXT NOT NULL DEFAULT '[]', -- the client's numbers and emails, as keys
          checked_at   TEXT NOT NULL
        );

        -- One urgent alert per wait, ever: the wait is the thread and the message that started it.
        CREATE TABLE texts_alerts (
          key       TEXT NOT NULL,
          wait_row  INTEGER NOT NULL,
          at        TEXT NOT NULL,
          PRIMARY KEY (key, wait_row)
        );

        -- Every attempt to send, written before Messages is asked, so a crash never sends twice. The
        -- text itself is not kept: digest only lets the app recognise it in Messages afterwards.
        -- form_id is the one press of Send it answers to.
        CREATE TABLE texts_sends (
          id           INTEGER PRIMARY KEY,
          form_id      TEXT NOT NULL UNIQUE,
          key          TEXT NOT NULL,
          purpose      TEXT NOT NULL CHECK (purpose IN ('reply', 'self')),
          approved_by  TEXT NOT NULL,
          digest       TEXT NOT NULL,
          state        TEXT NOT NULL CHECK (state IN ('sending', 'sent', 'failed', 'unsure')),
          reason       TEXT NOT NULL DEFAULT '',
          at           TEXT NOT NULL,
          finished_at  TEXT
        );
        CREATE INDEX idx_texts_sends_at ON texts_sends(at);

        -- Missed calls still waiting for a call or text back; rebuilt on every look at the call history.
        CREATE TABLE texts_calls (
          key      TEXT PRIMARY KEY,
          kind     TEXT NOT NULL CHECK (kind IN ('work', 'unknown')),
          call_id  INTEGER NOT NULL,
          at       TEXT NOT NULL,
          count    INTEGER NOT NULL
        );
        -- Josh pressed No call back needed, up to this call.
        CREATE TABLE texts_calls_done (
          key      TEXT PRIMARY KEY,
          call_id  INTEGER NOT NULL
        );

        -- Needs you items that only Josh sees (his texts), and the words of a text shown on one. The
        -- words are deleted 30 days after the item closes.
        ALTER TABLE needs_you ADD COLUMN only_josh INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE needs_you ADD COLUMN message_text TEXT;
      `);
    },
  },
  {
    id: "0013_sweep",
    expects: [
      { type: "table", name: "sweep_items" },
      { type: "index", name: "idx_sweep_items_number" },
      { type: "table", name: "sweep_seen" },
      { type: "table", name: "sweep_summaries" },
      { type: "table", name: "sweep_changes" },
      { type: "table", name: "sweep_examples" },
      { type: "table", name: "sweep_spam" },
      { type: "table", name: "sweep_commands" },
    ],
    up: (db) => {
      db.exec(`
        -- One row per thing the sweep found in new texts and email (CC15 spec section 1). ref names the
        -- message it came from, so running twice can never make it twice. While state is 'review' it is
        -- only on the first run's review list; 'landed' means it was carried out. If it needs Josh it has
        -- a Needs you item (needs_id), and that item alone says whether it is still open.
        CREATE TABLE sweep_items (
          id           INTEGER PRIMARY KEY,
          ref          TEXT NOT NULL UNIQUE,
          state        TEXT NOT NULL CHECK (state IN ('review', 'landed', 'dropped')),
          kind         TEXT NOT NULL,
          channel      TEXT NOT NULL CHECK (channel IN ('text', 'email')),
          thread       TEXT NOT NULL,            -- the texts thread key, or the Gmail thread id
          upto         TEXT NOT NULL DEFAULT '', -- the newest message it was made from
          title        TEXT NOT NULL,
          detail       TEXT NOT NULL DEFAULT '',
          job          TEXT,
          data         TEXT NOT NULL DEFAULT '{}',
          draft        TEXT,                     -- deleted 30 days after the item closes
          reply_kind   TEXT,
          number       INTEGER,                  -- what Josh types to answer it
          numbered_at  TEXT,
          needs_id     INTEGER REFERENCES needs_you(id),
          outcome      TEXT NOT NULL DEFAULT '', -- one line for the summary when nothing is left to do
          summary_id   INTEGER,
          at           TEXT NOT NULL
        );
        CREATE INDEX idx_sweep_items_number ON sweep_items(number);

        -- How far the sweep has read: a text thread's last message, or one row per email.
        CREATE TABLE sweep_seen (
          channel  TEXT NOT NULL,
          ref      TEXT NOT NULL,
          upto     INTEGER NOT NULL DEFAULT 0,
          at       TEXT NOT NULL,
          PRIMARY KEY (channel, ref)
        );

        -- One row per summary. The words are put together again when it goes out, so only counts are kept.
        CREATE TABLE sweep_summaries (
          id           INTEGER PRIMARY KEY,
          at           TEXT NOT NULL,
          counts       TEXT NOT NULL,
          text_state   TEXT NOT NULL CHECK (text_state IN ('off', 'waiting', 'sending', 'sent', 'failed')),
          text_at      TEXT,
          email_state  TEXT NOT NULL CHECK (email_state IN ('off', 'waiting', 'sending', 'sent', 'failed')),
          email_at     TEXT
        );

        -- What the sweep changed by itself, for Revert: a calendar event, a card or a reminder.
        CREATE TABLE sweep_changes (
          id           INTEGER PRIMARY KEY,
          item_id      INTEGER NOT NULL REFERENCES sweep_items(id),
          kind         TEXT NOT NULL CHECK (kind IN ('calendar', 'card', 'reminder')),
          target       TEXT NOT NULL,
          label        TEXT NOT NULL,
          note         TEXT NOT NULL DEFAULT '',
          at           TEXT NOT NULL,
          reverted_at  TEXT
        );

        -- What Josh did with each draft. The words go after 30 days; the kind and result stay.
        CREATE TABLE sweep_examples (
          id          INTEGER PRIMARY KEY,
          reply_kind  TEXT NOT NULL,
          result      TEXT NOT NULL CHECK (result IN ('kept', 'edited', 'skipped')),
          draft       TEXT,
          sent        TEXT,
          at          TEXT NOT NULL
        );

        -- Numbers the sweep or Phone lookup took for spam. 'likely' and 'confirmed' are hidden; 'wrong'
        -- means Josh said it is not spam, and it is never marked again.
        CREATE TABLE sweep_spam (
          key         TEXT PRIMARY KEY,
          state       TEXT NOT NULL CHECK (state IN ('likely', 'confirmed', 'wrong')),
          found_at    TEXT NOT NULL,
          decided_at  TEXT,
          decided_by  TEXT
        );

        -- Each command Josh texted himself, claimed before it is carried out so it can run only once.
        CREATE TABLE sweep_commands (
          guid    TEXT PRIMARY KEY,
          at      TEXT NOT NULL,
          result  TEXT NOT NULL DEFAULT ''
        );

        -- Words Josh can change before they are used: a draft reply, or a prepared change order. Deleted
        -- with message_text, 30 days after the item closes.
        ALTER TABLE needs_you ADD COLUMN draft TEXT;
      `);
    },
  },
  {
    id: "0014_receipts_audit",
    expects: [
      { type: "table", name: "receipts" },
      { type: "index", name: "idx_receipts_state" },
      { type: "table", name: "audit_accounts" },
      { type: "table", name: "audit_months" },
      { type: "table", name: "audit_done" },
      { type: "table", name: "audit_files" },
      { type: "table", name: "audit_rows" },
      { type: "index", name: "idx_audit_rows_file" },
      { type: "table", name: "audit_links" },
      { type: "table", name: "audit_expenses" },
      { type: "table", name: "payments" },
    ],
    up: (db) => {
      db.exec(`
        -- One row per receipt (CC16 spec section 1), from work Gmail, a dropped file, or a charge on a
        -- statement. No card or account number longer than its last four digits is ever stored. The three
        -- CHECKs at the end are the last guard that one receipt can never be both a job expense and an
        -- email to accounting.
        CREATE TABLE receipts (
          id            INTEGER PRIMARY KEY,
          ref           TEXT NOT NULL UNIQUE,      -- where it came from, so it is never read in twice
          source        TEXT NOT NULL CHECK (source IN ('email', 'drop', 'statement')),
          mail_id       TEXT,                      -- the file stays in Gmail and is read again when needed
          part_id       TEXT,                      -- which attachment; null = the email's own words
          file          TEXT,                      -- a dropped file, kept beside the database
          file_name     TEXT NOT NULL DEFAULT '',
          kind          TEXT NOT NULL CHECK (kind IN ('receipt', 'refund')),
          supplier      TEXT NOT NULL DEFAULT '',
          supplier_key  TEXT NOT NULL DEFAULT '',
          date          TEXT,
          cents         INTEGER,                   -- a refund is negative
          tax_cents     INTEGER,
          items         TEXT NOT NULL DEFAULT '[]',
          po            TEXT NOT NULL DEFAULT '',
          cards         TEXT NOT NULL DEFAULT '[]', -- [{last4, cents}], last four digits only
          business      INTEGER NOT NULL DEFAULT 0,
          state         TEXT NOT NULL CHECK (state IN ('open', 'entering', 'check', 'entered', 'sent', 'personal', 'aside', 'back')),
          filed_as      TEXT CHECK (filed_as IN ('job', 'overhead', 'personal')),
          project_id    TEXT,
          project_name  TEXT NOT NULL DEFAULT '',
          likely        TEXT NOT NULL DEFAULT '[]', -- likely jobs, best first
          line_id       TEXT,
          line_name     TEXT NOT NULL DEFAULT '',
          lines         TEXT NOT NULL DEFAULT '[]', -- the top 3 line items with their reasons
          line_count    INTEGER NOT NULL DEFAULT 0,
          first_line    TEXT,                      -- what was suggested first when he confirmed
          expense_id    TEXT,
          mailed_at     TEXT,
          needs_id      INTEGER REFERENCES needs_you(id),
          asked_line    INTEGER NOT NULL DEFAULT 0, -- Claude was asked about its line, once
          note          TEXT NOT NULL DEFAULT '',
          at            TEXT NOT NULL,
          filed_at      TEXT,
          filed_by      TEXT,
          CHECK (expense_id IS NULL OR mailed_at IS NULL),
          CHECK (expense_id IS NULL OR filed_as = 'job'),
          CHECK (mailed_at IS NULL OR filed_as = 'overhead')
        );
        CREATE INDEX idx_receipts_state ON receipts(state, date);

        -- Bank and card accounts (section 2). A card with sub-accounts has them as rows naming it.
        CREATE TABLE audit_accounts (
          id          INTEGER PRIMARY KEY,
          name        TEXT NOT NULL,
          kind        TEXT NOT NULL CHECK (kind IN ('bank', 'card')),
          parent_id   INTEGER REFERENCES audit_accounts(id),
          last4       TEXT NOT NULL DEFAULT '' CHECK (length(last4) IN (0, 4)),
          mapping     TEXT,                        -- which column is which in its CSV
          removed_at  TEXT
        );
        CREATE TABLE audit_months (
          month        TEXT PRIMARY KEY,           -- YYYY-MM
          opened_at    TEXT NOT NULL,
          expenses_at  TEXT,                       -- when EZ Binder's expenses were last compared
          done_at      TEXT,
          summary      TEXT
        );
        CREATE TABLE audit_done (
          month       TEXT NOT NULL,
          account_id  INTEGER NOT NULL REFERENCES audit_accounts(id),
          at          TEXT NOT NULL,
          by          TEXT NOT NULL,
          PRIMARY KEY (month, account_id)
        );
        -- A statement he added. The file itself is not kept, only its rows with numbers cut to four digits.
        CREATE TABLE audit_files (
          id          INTEGER PRIMARY KEY,
          month       TEXT NOT NULL,
          account_id  INTEGER NOT NULL REFERENCES audit_accounts(id),
          name        TEXT NOT NULL,
          hash        TEXT NOT NULL,               -- the same file is refused the second time
          opening     INTEGER,
          closing     INTEGER,
          at          TEXT NOT NULL,
          removed_at  TEXT
        );
        CREATE TABLE audit_rows (
          id           INTEGER PRIMARY KEY,
          file_id      INTEGER NOT NULL REFERENCES audit_files(id),
          account_id   INTEGER NOT NULL REFERENCES audit_accounts(id),
          date         TEXT NOT NULL,
          text         TEXT NOT NULL,
          key          TEXT NOT NULL,
          cents        INTEGER NOT NULL,           -- money out is positive, money in is negative
          state        TEXT NOT NULL CHECK (state IN ('open', 'matched', 'marked', 'waiting', 'repeat', 'money_in')),
          mark         TEXT CHECK (mark IN ('job', 'overhead', 'personal', 'transfer', 'recorded')),
          note         TEXT NOT NULL DEFAULT '',
          by           TEXT,
          receipt_id   INTEGER REFERENCES receipts(id)
        );
        CREATE INDEX idx_audit_rows_file ON audit_rows(file_id);
        CREATE TABLE audit_links (
          row_id  INTEGER NOT NULL REFERENCES audit_rows(id),
          kind    TEXT NOT NULL CHECK (kind IN ('expense', 'receipt', 'row')),
          ref     TEXT NOT NULL,
          PRIMARY KEY (row_id, kind, ref)
        );
        -- EZ Binder's expenses as last read, for the other direction of the audit.
        CREATE TABLE audit_expenses (
          id          TEXT PRIMARY KEY,
          date        TEXT NOT NULL,
          supplier    TEXT NOT NULL,
          cents       INTEGER NOT NULL,
          project_id  TEXT NOT NULL DEFAULT '',
          project     TEXT NOT NULL DEFAULT '',
          ok_by       TEXT,                        -- he looked at it and it is fine
          ok_note     TEXT NOT NULL DEFAULT ''
        );

        -- Client payments (section 3): prepared by one press, recorded by a later one.
        CREATE TABLE payments (
          id            INTEGER PRIMARY KEY,
          item_id       INTEGER UNIQUE REFERENCES sweep_items(id),
          client        TEXT NOT NULL,
          project_id    TEXT,
          project_name  TEXT NOT NULL DEFAULT '',
          cents         INTEGER,
          method        TEXT CHECK (method IN ('check', 'ach', 'cash', 'zelle', 'card_outside')),
          paid_on       TEXT,
          state         TEXT NOT NULL CHECK (state IN ('found', 'preparing', 'prepared', 'recording', 'recorded', 'skipped')),
          prepared_id   TEXT,
          prepared_at   TEXT,
          read_back     TEXT NOT NULL DEFAULT '',
          said          TEXT NOT NULL DEFAULT '',  -- his words when he approved it
          done_at       TEXT
        );

        -- An item that only its own buttons can close: no Done and no Skip.
        ALTER TABLE needs_you ADD COLUMN locked INTEGER NOT NULL DEFAULT 0;
        -- What a PO is matched against, and the job's line items. Read again at the next look.
        ALTER TABLE texts_jobs ADD COLUMN number TEXT NOT NULL DEFAULT '';
        ALTER TABLE texts_jobs ADD COLUMN address TEXT NOT NULL DEFAULT '';
        ALTER TABLE texts_jobs ADD COLUMN lines TEXT NOT NULL DEFAULT '[]';
        DELETE FROM app_settings WHERE key = 'texts_jobs_checked';
      `);
    },
  },
  {
    id: "0015_voicemail_links",
    expects: [
      { type: "table", name: "voicemails" },
      { type: "table", name: "spam_reports" },
    ],
    up: (db) => {
      db.exec(`
        -- EZ Binder's own link to the job (CC19 spec section 3). Read again at the next look.
        ALTER TABLE texts_jobs ADD COLUMN link TEXT NOT NULL DEFAULT '';
        DELETE FROM app_settings WHERE key = 'texts_jobs_checked';

        -- The voicemails on this Mac (CC19 spec section 2): who, when and how long. Never what was said and
        -- never the recording: those are read from the Mac again each time.
        CREATE TABLE voicemails (
          row_id   INTEGER PRIMARY KEY,           -- the Mac's own number for it
          key      TEXT NOT NULL,                 -- the person, as in texts/keys.ts; '' for a hidden number
          at       TEXT NOT NULL,
          seconds  INTEGER NOT NULL DEFAULT 0,
          words    INTEGER NOT NULL DEFAULT 0,    -- 1 = it has a transcript
          done_at  TEXT                           -- called back, or no call back needed
        );

        -- Spam reported to Apple from this Mac, or why it was not (CC19 spec sections 1 and 2).
        CREATE TABLE spam_reports (
          kind   TEXT NOT NULL CHECK (kind IN ('text', 'voicemail')),
          ref    TEXT NOT NULL,                   -- the person's key, or the voicemail's row_id
          state  TEXT NOT NULL CHECK (state IN ('trying', 'reported', 'failed')),
          why    TEXT NOT NULL DEFAULT '',
          at     TEXT NOT NULL,
          PRIMARY KEY (kind, ref)
        );
      `);
    },
  },
  {
    id: "0016_jobs_day",
    expects: [
      { type: "table", name: "punch_counts" },
      { type: "table", name: "permits" },
      { type: "table", name: "city_sites" },
      { type: "table", name: "day_events" },
      { type: "table", name: "day_flexible" },
      { type: "table", name: "drive_times" },
      { type: "table", name: "day_briefs" },
      { type: "table", name: "github_files" },
      { type: "table", name: "github_commits" },
    ],
    up: (db) => {
      db.exec(`
        -- Open punch items by EZ Binder job (CC17 spec section 1).
        CREATE TABLE punch_counts (
          project_id  TEXT PRIMARY KEY,
          open        INTEGER NOT NULL,
          at          TEXT NOT NULL
        );

        -- The open permits in the main tracker, as last read. Only these columns are ever read from it.
        CREATE TABLE permits (
          key          TEXT PRIMARY KEY,          -- made from the permit number, or the client and address
          client       TEXT NOT NULL,
          address      TEXT NOT NULL,
          number       TEXT NOT NULL,
          stage        TEXT NOT NULL,
          hold         TEXT NOT NULL,
          waiting_on   TEXT NOT NULL,
          next_action  TEXT NOT NULL,
          due          TEXT,
          expires      TEXT,
          link         TEXT NOT NULL,             -- the city's public page, '' when there is none
          city_status  TEXT NOT NULL DEFAULT '',  -- what that page said
          city_note    TEXT NOT NULL DEFAULT '',  -- why it could not be read
          city_at      TEXT,
          city_slot    TEXT NOT NULL DEFAULT '',  -- the last look, so there are two a day at most
          at           TEXT NOT NULL
        );

        -- City sites that do not let a program read them. They are not asked again until Josh says so.
        CREATE TABLE city_sites (
          host  TEXT PRIMARY KEY,
          why   TEXT NOT NULL,
          at    TEXT NOT NULL
        );

        -- The coming week from the connected calendars, replaced at each look (CC17 spec section 2).
        CREATE TABLE day_events (
          calendar  TEXT NOT NULL,
          id        TEXT NOT NULL,
          owner     TEXT NOT NULL CHECK (owner IN ('josh', 'christine')),
          label     TEXT NOT NULL,
          title     TEXT NOT NULL,
          place     TEXT NOT NULL,
          start_at  TEXT NOT NULL,
          end_at    TEXT NOT NULL,
          all_day   INTEGER NOT NULL,
          guests    INTEGER NOT NULL,
          PRIMARY KEY (calendar, id)
        );

        -- Appointments whose time he said can move.
        CREATE TABLE day_flexible (
          ref  TEXT PRIMARY KEY,
          at   TEXT NOT NULL
        );

        -- What the maps said for one drive. arrive is the time to be there; asked with the departure time.
        CREATE TABLE drive_times (
          from_addr  TEXT NOT NULL,
          to_addr    TEXT NOT NULL,
          arrive     TEXT NOT NULL,
          depart     TEXT,                        -- the departure time that was asked about
          minutes    INTEGER,
          why        TEXT NOT NULL DEFAULT '',    -- why there is no answer
          phase      TEXT NOT NULL DEFAULT '',    -- the last look that was answered: set, morning or soon
          tries      INTEGER NOT NULL DEFAULT 0,
          next_try   TEXT,
          asked_at   TEXT,
          PRIMARY KEY (from_addr, to_addr, arrive)
        );

        -- What a prep brief read from EZ Binder, so the screen does not ask again. Never message text.
        CREATE TABLE day_briefs (
          ref    TEXT PRIMARY KEY,
          facts  TEXT NOT NULL,
          at     TEXT NOT NULL
        );

        -- What was last read from the real GitHub, on the installed copy only. Kept apart from the
        -- stand-in rows in builds_files and builds_commits.
        CREATE TABLE github_files (
          repo        TEXT NOT NULL,
          branch      TEXT NOT NULL,
          path        TEXT NOT NULL,
          content     TEXT NOT NULL,
          updated_at  TEXT NOT NULL,
          PRIMARY KEY (repo, branch, path)
        );
        CREATE TABLE github_commits (
          id            INTEGER PRIMARY KEY,
          repo          TEXT NOT NULL,
          branch        TEXT NOT NULL,
          sha           TEXT NOT NULL,
          message       TEXT NOT NULL,
          author        TEXT NOT NULL,
          committed_at  TEXT NOT NULL,
          paths         TEXT NOT NULL DEFAULT '[]',
          UNIQUE (repo, branch, sha)
        );

        -- 1 = the last summary of the day, which carries the daily recap.
        ALTER TABLE sweep_summaries ADD COLUMN recap INTEGER NOT NULL DEFAULT 0;
      `);
    },
  },
  {
    id: "0017_personal",
    expects: [
      { type: "table", name: "reminders" },
      { type: "table", name: "reminder_log" },
      { type: "table", name: "lists" },
      { type: "table", name: "list_items" },
      { type: "index", name: "idx_list_items_list" },
      { type: "table", name: "hand_overs" },
      { type: "table", name: "personal_mail" },
      { type: "table", name: "packages" },
      { type: "table", name: "trips" },
      { type: "table", name: "trip_parts" },
      { type: "table", name: "old_check_days" },
    ],
    up: (db) => {
      db.exec(`
        -- Repeating reminders (CC18). Never an account number: those are refused when it is saved.
        CREATE TABLE reminders (
          id          INTEGER PRIMARY KEY,
          title       TEXT NOT NULL,
          area        TEXT NOT NULL CHECK (area IN ('business', 'personal', 'family')),
          board       TEXT NOT NULL CHECK (board IN ('josh', 'christine', 'bishops')),
          who         TEXT NOT NULL CHECK (who IN ('josh', 'christine', 'either')),
          repeats     TEXT NOT NULL,              -- JSON, as in personal/repeat.ts
          anchor      TEXT NOT NULL,              -- the date the repeats are counted from
          due         TEXT NOT NULL,
          lead        INTEGER NOT NULL DEFAULT 0, -- days before due that it shows
          notes       TEXT NOT NULL DEFAULT '',
          link        TEXT NOT NULL DEFAULT '',
          cents       INTEGER,
          last_done   TEXT,
          needs_id    INTEGER,                    -- its open Needs you item
          made_by     TEXT NOT NULL,
          at          TEXT NOT NULL,
          removed_at  TEXT
        );
        CREATE TABLE reminder_log (
          id           INTEGER PRIMARY KEY,
          reminder_id  INTEGER NOT NULL REFERENCES reminders(id),
          due          TEXT NOT NULL,
          what         TEXT NOT NULL CHECK (what IN ('done', 'skipped')),
          by           TEXT NOT NULL,
          at           TEXT NOT NULL
        );

        -- Shared lists. rev goes up with every change, so a screen knows which answer is newer.
        CREATE TABLE lists (
          id          INTEGER PRIMARY KEY,
          name        TEXT NOT NULL,
          rev         INTEGER NOT NULL DEFAULT 0,
          made_by     TEXT NOT NULL,
          at          TEXT NOT NULL,
          removed_at  TEXT
        );
        CREATE TABLE list_items (
          key         TEXT PRIMARY KEY,           -- made on the screen that added it, so sending twice adds once
          list_id     INTEGER NOT NULL REFERENCES lists(id),
          text        TEXT NOT NULL,
          pos         INTEGER NOT NULL,
          done_at     TEXT,
          done_by     TEXT,
          by          TEXT NOT NULL,
          at          TEXT NOT NULL,
          cleared_at  TEXT
        );
        CREATE INDEX idx_list_items_list ON list_items (list_id, cleared_at);
        INSERT INTO lists (name, made_by, at) VALUES ('Groceries', 'app', ''), ('Household', 'app', ''), ('Errands', 'app', '');

        -- A reminder, list or card given to the other person.
        CREATE TABLE hand_overs (
          id         INTEGER PRIMARY KEY,
          kind       TEXT NOT NULL CHECK (kind IN ('reminder', 'list', 'card')),
          ref        TEXT NOT NULL,
          title      TEXT NOT NULL,
          giver      TEXT NOT NULL CHECK (giver IN ('josh', 'christine')),
          taker      TEXT NOT NULL CHECK (taker IN ('josh', 'christine')),
          at         TEXT NOT NULL,
          closed_at  TEXT,
          result     TEXT CHECK (result IN ('done', 'skipped', 'back')),
          seen_at    TEXT                          -- the giver pressed OK
        );

        -- Emails already looked at for packages and trips. Only their ids.
        CREATE TABLE personal_mail (
          what  TEXT NOT NULL CHECK (what IN ('package', 'trip')),
          box   TEXT NOT NULL CHECK (box IN ('gmail', 'intake')),
          id    TEXT NOT NULL,
          at    TEXT NOT NULL,
          PRIMARY KEY (what, box, id)
        );

        CREATE TABLE packages (
          id            INTEGER PRIMARY KEY,
          store         TEXT NOT NULL,
          order_no      TEXT NOT NULL DEFAULT '',
          carrier       TEXT NOT NULL DEFAULT '',
          tracking      TEXT NOT NULL DEFAULT '',
          box           TEXT NOT NULL CHECK (box IN ('gmail', 'intake')),
          thread        TEXT NOT NULL,             -- the email thread, when there is no number to go by
          status        TEXT NOT NULL CHECK (status IN ('shipped', 'out', 'late', 'delivered', 'cancelled')),
          expected      TEXT,
          as_of         TEXT NOT NULL,             -- the time of the newest email about it
          delivered_on  TEXT,
          late_said     TEXT,                      -- the expected day an item was already made for
          hidden_at     TEXT
        );

        CREATE TABLE trips (
          id          INTEGER PRIMARY KEY,
          state       TEXT NOT NULL CHECK (state IN ('suggested', 'confirmed', 'not_mine', 'cancelled')),
          title       TEXT NOT NULL,
          starts      TEXT NOT NULL,
          ends        TEXT NOT NULL,
          list_id     INTEGER REFERENCES lists(id), -- its packing list
          at          TEXT NOT NULL,
          decided_at  TEXT
        );
        -- What each booking says. Never the words of the email.
        CREATE TABLE trip_parts (
          id          INTEGER PRIMARY KEY,
          trip_id     INTEGER NOT NULL REFERENCES trips(id),
          kind        TEXT NOT NULL CHECK (kind IN ('flight', 'hotel', 'car', 'other')),
          code        TEXT NOT NULL DEFAULT '',
          name        TEXT NOT NULL DEFAULT '',
          from_place  TEXT NOT NULL DEFAULT '',
          to_place    TEXT NOT NULL DEFAULT '',
          address     TEXT NOT NULL DEFAULT '',
          traveler    TEXT NOT NULL DEFAULT '',
          start_date  TEXT NOT NULL,
          start_time  TEXT,
          end_date    TEXT NOT NULL,
          end_time    TEXT,
          state       TEXT NOT NULL DEFAULT 'booked' CHECK (state IN ('booked', 'cancelled', 'removed')),
          box         TEXT NOT NULL CHECK (box IN ('gmail', 'intake')),
          thread      TEXT NOT NULL,
          mail_id     TEXT NOT NULL,
          mail_at     TEXT NOT NULL
        );

        -- The days each replacement of an old scheduled check has run clean (Settings, Old scheduled checks).
        CREATE TABLE old_check_days (
          key    TEXT NOT NULL,
          day    TEXT NOT NULL,
          clean  INTEGER NOT NULL,
          why    TEXT NOT NULL DEFAULT '',
          PRIMARY KEY (key, day)
        );
      `);
    },
  },
  {
    id: "0018_week",
    expects: [
      { type: "table", name: "week_ez" },
      { type: "table", name: "week_answers" },
    ],
    up: (db) => {
      db.exec(`
        -- EZ Binder's schedule for the coming days, replaced at each read (CC20 spec section 2).
        CREATE TABLE week_ez (
          id          TEXT PRIMARY KEY,
          kind        TEXT NOT NULL CHECK (kind IN ('crew', 'task', 'inspection', 'holiday')),
          job_id      TEXT,
          job_name    TEXT NOT NULL,
          title       TEXT NOT NULL,
          place       TEXT NOT NULL,
          who         TEXT NOT NULL,              -- names, one per line
          from_date   TEXT NOT NULL,
          to_date     TEXT NOT NULL,
          start_time  TEXT,                       -- null: all day
          end_time    TEXT
        );

        -- What he said about two entries that may be the same. It holds while both keep their day, time and title.
        CREATE TABLE week_answers (
          a       TEXT NOT NULL,
          b       TEXT NOT NULL,
          sig_a   TEXT NOT NULL,
          sig_b   TEXT NOT NULL,
          answer  TEXT NOT NULL CHECK (answer IN ('same', 'different')),
          by      TEXT NOT NULL,
          at      TEXT NOT NULL,
          PRIMARY KEY (a, b)
        );
      `);
    },
  },
];

// Other inbox/email settings (handoff §2, §2.1, §8.7) live in app_settings (migration 0002), a
// key/value table: the Shortcut token hash, the intake address, the Gmail connect time and the
// editable nudge template B. No new table is needed for them.

// Apply any migrations not yet recorded in schema_migrations. Returns the ids applied.
export function runMigrations(db: Database.Database): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      id          TEXT PRIMARY KEY,
      applied_at  TEXT NOT NULL
    );
  `);
  const done = new Set(
    db.prepare("SELECT id FROM schema_migrations").all().map((r) => (r as { id: string }).id),
  );
  const applied: string[] = [];
  const record = db.prepare("INSERT INTO schema_migrations (id, applied_at) VALUES (?, ?)");
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    const tx = db.transaction(() => {
      m.up(db);
      record.run(m.id, new Date().toISOString());
    });
    tx();
    applied.push(m.id);
  }
  return applied;
}

// Every object every migration says it should produce (handoff 7.4 step 5).
export function expectedObjects(): ObjectSpec[] {
  return MIGRATIONS.flatMap((m) => m.expects);
}
