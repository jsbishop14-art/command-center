import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CallsDb, MessagesDb, VoicemailDb } from "../fixtures/messages-db";
import { useTempDb } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import { setMyNumber } from "../../src/lib/texts/settings";

// CC21 spec check 5: the installer's port move and the self-test's app data folder, on invented files in an
// invented home folder. Nothing here reads the real Messages, the installed copy or its settings.

const REPO = path.resolve(__dirname, "../..");
const APP_PLIST = "Library/LaunchAgents/com.bishop.commandcenter.app.plist";
let home: string;
const put = (file: string, text: string) => {
  const to = path.join(home, file);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.writeFileSync(to, text);
};
beforeEach(() => {
  home = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cc21-")), "home with space");
  fs.mkdirSync(home);
});
afterEach(() => fs.rmSync(path.dirname(home), { recursive: true, force: true }));

const plist = (port: string, env = "") =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>\n  <key>EnvironmentVariables</key><dict>\n    <key>NODE_ENV</key><string>production</string>\n${port}  </dict>\n  <key>ProgramArguments</key><array>\n    <string>/bin/sh</string><string>-c</string>\n    <string>set -a; . "${env}"; exec node scripts/serve.mjs -p 3000</string>\n  </array>\n</dict></plist>\n`;

describe("the installer's move to another port", () => {
  const ONE = "    <key>PORT</key><string>3000</string>\n";
  const TWO = "    <key>PORT</key>\n    <string>3000</string>\n";
  function dryRun(port: string) {
    put(APP_PLIST, plist(port, path.join(home, "cfg/env")));
    put(".cloudflared/config.yml", "tunnel: cc\ningress:\n  - service: http://localhost:3000\n");
    const r = spawnSync("sh", [path.join(REPO, "scripts/install-mac.sh"), "--dry-run"], { encoding: "utf8", env: { ...process.env, HOME: home, CC_CONFIG_DIR: path.join(home, "cfg"), CC_PORT: "3194", CC_KIOSK_FILE: path.join(home, "none") } });
    expect(r.status, r.stderr).toBe(0);
    return { moved: r.stdout.includes("4b. Moving from port 3000 to 3194"), tunnel: r.stdout.includes("service: http://localhost:3194"), summary: /What changed:[\s\S]*The tunnel's local address: port 3000 to 3194/.test(r.stdout) };
  }

  it.each([["one line", ONE], ["two lines", TWO], ["two lines with tabs and Windows line ends", TWO.replace(/ {4}/g, "\t").replace(/\n/g, "\r\n")]])("reads the port on %s", (_, port) => {
    expect(dryRun(port)).toEqual({ moved: true, tunnel: true, summary: true });
  });

  it("control: a service file with no port moves nothing, and the old way misses two lines", () => {
    expect(dryRun("")).toEqual({ moved: false, tunnel: false, summary: false });
    const old = (text: string) => spawnSync("sed", ["-n", "s/.*<key>PORT<\\/key><string>\\([0-9]*\\)<\\/string>.*/\\1/p"], { input: text, encoding: "utf8" }).stdout.trim();
    expect([old(ONE), old(TWO)]).toEqual(["3000", ""]);
  });
});

describe("the self-test's app data folder", () => {
  // Loads the self-test as it is in an invented home, says where it would look, and can then run it with a
  // stand-in for osascript. With no CC_ place named it is not in test mode, so this is what Josh's Mac does.
  const LOAD = `
import importlib.util, json, os, sys
from importlib.machinery import SourceFileLoader
sys.dont_write_bytecode = True
loader = SourceFileLoader("selftest", sys.argv[1])
m = importlib.util.module_from_spec(importlib.util.spec_from_loader("selftest", loader))
loader.exec_module(m)
m.OSASCRIPT = sys.argv[2]
os.environ["CC_MESSAGES_DB"] = m.DB  # for the stand-in, after the self-test has chosen its places
if len(sys.argv) > 3:
    sys.exit(m.main(sys.argv[3:]))
print(json.dumps({"testing": m.TESTING, "app": m.APP_DB, "messages": m.DB}))
`;
  const FAKE = path.join(REPO, "tests/fixtures/fake_osascript.py");
  function load(env: Record<string, string> = {}, ...args: string[]) {
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("CC_")));
    return spawnSync("/usr/bin/python3", ["-c", LOAD, path.join(REPO, "scripts/messages/selftest"), FAKE, ...args], { encoding: "utf8", env: { ...clean, HOME: home, CC_TEXT_WAIT_MS: "1500", ...env } as unknown as NodeJS.ProcessEnv });
  }
  const where = (env: Record<string, string> = {}) => {
    const r = load(env);
    expect(r.stderr).toBe("");
    return JSON.parse(r.stdout) as { testing: boolean; app: string; messages: string };
  };
  const DEFAULT = "Library/Application Support/CommandCenter";

  it("the default folder", () => {
    expect(where().app).toBe(path.join(home, ".commandcenter/cc.db")); // nothing installed: the first usual folder
    put(`${DEFAULT}/cc.db`, "");
    expect(where()).toEqual({ testing: false, app: path.join(home, DEFAULT, "cc.db"), messages: path.join(home, "Library/Messages/chat.db") });
  });

  it.each([["one line", "    <key>PORT</key><string>3100</string>\n"], ["two lines", "    <key>PORT</key>\n    <string>3100</string>\n"]])("the folder the installed app really uses, from a service file on %s", (_, port) => {
    put(`${DEFAULT}/cc.db`, ""); // left over from an older install
    put("my data/cc.db", "");
    put("my data/env", `CC_SECRET_KEY="invented"\nCC_DB_PATH="${path.join(home, "my data/cc.db")}"\n`);
    put(APP_PLIST, plist(port, path.join(home, "my data/env")));
    expect(where().app).toBe(path.join(home, "my data/cc.db"));
    // The settings file may name a database somewhere else.
    put("elsewhere/other.db", "");
    put("my data/env", `CC_SECRET_KEY="invented"\nCC_DB_PATH="${path.join(home, "elsewhere/other.db")}"\n`);
    expect(where().app).toBe(path.join(home, "elsewhere/other.db"));
  });

  it("the short folder without a readable service file, and a folder named by CC_CONFIG_DIR", () => {
    put(APP_PLIST, "not a service file");
    put(".commandcenter/cc.db", "");
    expect(where().app).toBe(path.join(home, ".commandcenter/cc.db"));
    put("named/cc.db", "");
    expect(where({ CC_CONFIG_DIR: path.join(home, "named") }).app).toBe(path.join(home, "named/cc.db"));
  });

  it("CC_DB_PATH alone is not test mode; any of the Mac's own places is, and then nothing real is used", () => {
    put(".commandcenter/cc.db", "");
    expect(where({ CC_DB_PATH: "/invented/cc.db" })).toEqual({ testing: false, app: "/invented/cc.db", messages: path.join(home, "Library/Messages/chat.db") });
    for (const k of ["CC_MESSAGES_DB", "CC_CALLS_DB", "CC_VOICEMAIL_DB", "CC_OSASCRIPT"]) {
      const w = where({ [k]: "/invented/file" });
      expect(w, k).toMatchObject({ testing: true, app: "/nonexistent/CC_DB_PATH", messages: k === "CC_MESSAGES_DB" ? "/invented/file" : "/nonexistent/CC_MESSAGES_DB" });
    }
  });

  it("--send-to-me finds the number saved in the real folder, and says so when there is no app data (control)", () => {
    const dir = path.join(home, "Library/Messages");
    fs.mkdirSync(dir, { recursive: true });
    const m = new MessagesDb(path.join(dir, "chat.db"));
    m.say(m.chat("+15615550121", "iMessage"), { text: "invented", at: Date.now() });
    fs.mkdirSync(path.join(home, "Library/Application Support/CallHistoryDB"), { recursive: true });
    new CallsDb(path.join(home, "Library/Application Support/CallHistoryDB/CallHistory.storedata"));
    const vm = path.join(home, "Library/Group Containers/group.com.apple.FaceTime/com.apple.facetimemessagestored/Data Store");
    fs.mkdirSync(vm, { recursive: true });
    new VoicemailDb(path.join(vm, "FaceTimeMessageStore-local.sqlitedb"));

    const none = load({}, "--send-to-me");
    expect(none.status).toBe(1);
    expect(none.stdout).toContain("Command Center's data was not found at ~/.commandcenter/cc.db");

    const file = useTempDb();
    runMigrations(getDb());
    setMyNumber("561-555-0100");
    getDb().pragma("wal_checkpoint(TRUNCATE)");
    put("my data/env", `CC_DB_PATH="${path.join(home, "my data/cc.db")}"\n`);
    fs.copyFileSync(file, path.join(home, "my data/cc.db"));
    put(APP_PLIST, plist("", path.join(home, "my data/env")));
    const r = load({}, "--send-to-me");
    expect(r.stdout).not.toContain("enter your mobile number");
    expect(r.stdout).toContain("Sending one text to your own number");
    const asked = fs.readFileSync(path.join(dir, "calls.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { script: string; args: string[] });
    expect(asked.filter((c) => c.script === "send.applescript").map((c) => c.args[1])).toEqual(["+15615550100"]);
  });
});
