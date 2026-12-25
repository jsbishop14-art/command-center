import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { CallsDb, MessagesDb, VoicemailDb } from "../fixtures/messages-db";
import { useTempDb } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";
import { setMyNumber } from "../../src/lib/texts/settings";

// CC14 spec section 4: the self-test Josh runs on the Mac, here on invented files and a stand-in for
// osascript. The build never sends a real text.

const REPO = path.resolve(__dirname, "../..");
let env: NodeJS.ProcessEnv;
let dir: string;
const run = (...args: string[]) => spawnSync(path.join(REPO, "scripts/messages/selftest"), args, { env, encoding: "utf8" });
const asked = () => (fs.existsSync(path.join(dir, "calls.jsonl")) ? fs.readFileSync(path.join(dir, "calls.jsonl"), "utf8") : "");

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc14-self-"));
  const dbFile = useTempDb();
  runMigrations(getDb());
  env = { ...process.env, CC_DB_PATH: dbFile, CC_MESSAGES_DB: path.join(dir, "chat.db"), CC_CALLS_DB: path.join(dir, "calls.db"), CC_VOICEMAIL_DB: path.join(dir, "voicemail.db"), CC_OSASCRIPT: path.join(REPO, "tests/fixtures/fake_osascript.py"), CC_TEXT_WAIT_MS: "1500" };
  const m = new MessagesDb(env.CC_MESSAGES_DB!);
  for (let i = 0; i < 7; i++) m.say(m.chat(`+1561555012${i}`, i ? "iMessage" : "SMS"), { text: "private words", at: Date.now() - i * 3_600_000 });
  new CallsDb(env.CC_CALLS_DB!);
  new VoicemailDb(env.CC_VOICEMAIL_DB!);
});

describe("selftest", () => {
  it("shows the checks and five thread times, prints nothing private and sends nothing", () => {
    const r = run();
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout.match(/Ready/g)!.length).toBe(6);
    expect(r.stdout.split("Newest threads:")[1].match(/\d\d:\d\d [AP]M/g)!.length).toBe(5);
    expect(r.stdout).not.toMatch(/private|555/);
    expect(asked()).not.toContain("send.applescript");
    expect(fs.existsSync(path.join(REPO, "scripts/messages/__pycache__"))).toBe(false);
  });

  it("--send-to-me sends one text to the number in Settings only, and proves it", () => {
    const none = run("--send-to-me");
    expect(none.status).toBe(1);
    expect(none.stdout).toContain("No text was sent");
    expect(asked()).not.toContain("send.applescript");
    setMyNumber("561-555-0100");
    const r = run("--send-to-me");
    expect(r.stdout).toContain("Sent, and Messages confirms it.");
    expect(r.status).toBe(0);
    const sent = asked().trim().split("\n").map((l) => JSON.parse(l)).filter((c) => c.script === "send.applescript");
    expect(sent.map((c) => c.args.slice(0, 2))).toEqual([["iMessage", "+15615550100"]]);
    fs.writeFileSync(path.join(dir, "mode"), "norow");
    const bad = run("--send-to-me");
    expect(bad.status).toBe(1);
    expect(bad.stdout).toContain("Not confirmed");
  });

  it("a test that names one invented place never gets a real one for the others", () => {
    for (const k of ["CC_CALLS_DB", "CC_VOICEMAIL_DB", "CC_OSASCRIPT", "CC_DB_PATH"]) delete env[k];
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stdout.match(/Ready/g)!.length).toBe(2); // the invented Messages, and the text forwarding seen in it
    expect(fs.readFileSync(path.join(REPO, "scripts/messages/selftest"), "utf8").match(/LIBRARY, /g)!.length).toBe((fs.readFileSync(path.join(REPO, "scripts/messages/selftest"), "utf8").match(/= place\(.*LIBRARY, /g) ?? []).length);
  });

  it("says what to fix when macOS does not allow it", () => {
    fs.chmodSync(env.CC_MESSAGES_DB!, 0);
    fs.writeFileSync(path.join(dir, "mode"), "notallowed");
    const r = run();
    expect(r.status).toBe(1);
    expect(r.stdout).toContain("Full Disk Access: switch on Terminal");
    expect(r.stdout).toContain("Automation: switch on Messages under Terminal");
  });
});
