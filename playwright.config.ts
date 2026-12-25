import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

// Browser tests (handoff 7.5: sign in as each login, reach every screen from the app's own menus).
// A fresh seeded test database is created in globalSetup; the app is started with `next start`.
// Tests use 3190 to 3199. 3100 is the installed app and 3000 belongs to the other build on this Mac
// (CC13 spec section 3a).
const PORT = Number(process.env.CC_E2E_PORT || 3190);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.e2e.ts",
  globalSetup: "./tests/e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `npm run start -- -p ${PORT}`,
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: "pipe",
    stderr: "pipe",
    env: {
      CC_DB_PATH: process.env.CC_DB_PATH || ".e2e/cc.db",
      CC_KANBAN_DIR: process.env.CC_KANBAN_DIR || ".e2e/kanban",
      // Keep the updater state file under .e2e so the "Check for updates now" button in Settings
      // writes there, not into the repo's data/ dir (CC12).
      CC_UPDATER_STATE: process.env.CC_UPDATER_STATE || ".e2e/updater-state.json",
      CC_SECRET_KEY:
        process.env.CC_SECRET_KEY ||
        "0000000000000000000000000000000000000000000000000000000000000000",
      // CC14: invented Messages and call history files, and a stand-in for osascript. Never the Mac's own.
      CC_MESSAGES_DB: path.resolve(".e2e/messages/chat.db"),
      CC_CALLS_DB: path.resolve(".e2e/messages/calls.db"),
      CC_OSASCRIPT: path.resolve("tests/fixtures/fake_osascript.py"),
      CC_TEXT_WAIT_MS: "3000",
      CC_VOICEMAIL_DB: path.resolve(".e2e/messages/voicemail.db"), // CC19
      CC_REPORT_WAIT_MS: "2000",
      // CC15: invented Gmail, calendars and Claude answers, shared with the tests through these files.
      CC_STUB_GOOGLE: path.resolve(".e2e/google.json"),
      CC_STUB_SWEEP: path.resolve(".e2e/sweep.json"),
      CC_STUB_EZB: path.resolve(".e2e/ezb.json"), // CC16: EZ Binder's money side
      // CC17: invented city pages, and a stand-in for the Mac's maps helper.
      CC_STUB_CITY: path.resolve(".e2e/city.json"),
      CC_DRIVE_HELPER: path.resolve("tests/fixtures/fake_drive.py"),
      NODE_ENV: "production",
    },
  },
});
