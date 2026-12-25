import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import { checkPermissions, pathOf, readCalls, readMessages, scanChats, ScriptError, scriptRuns, searchMessages } from "../../src/lib/texts/script";
import { attributed, CallsDb, MessagesDb } from "../fixtures/messages-db";

// CC14 checks 1 and 2: the local script against invented databases with Apple's real table names.

const REPO = path.resolve(__dirname, "../..");
const SCRIPT = path.join(REPO, "scripts/messages/messages.py");
const T0 = new Date("2026-12-01T15:00:00Z").getTime();
let dir: string;
let m: MessagesDb;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "cc14-"));
  process.env.CC_MESSAGES_DB = path.join(dir, "chat.db");
  process.env.CC_CALLS_DB = path.join(dir, "calls.db");
  process.env.CC_OSASCRIPT = path.join(REPO, "tests/fixtures/fake_osascript.py");
  delete process.env.CC_INSTALLED;
  m = new MessagesDb(process.env.CC_MESSAGES_DB);
});

const read = async (guid: string, limit = 40, skip: string[] = []) => (await readMessages([{ key: "k", guids: [guid] }], limit, skip)).k;
const kind = (p: Promise<unknown>) => p.then(() => "worked", (e: ScriptError) => `${e.kind}:${e.detail}`);

describe("reading (check 1)", () => {
  it("plain text, and words that are only in attributedBody, at every length", async () => {
    const c = m.chat("+15615550111");
    const long = "abcde ".repeat(12_000) + "end?";
    const said = ["Hello", 'Quotes " and \' and\nnew lines 👍🏽 café', "x".repeat(127), "x".repeat(128), "é".repeat(200), long];
    m.say(c, { text: "In the text column", at: T0 });
    said.forEach((body, i) => m.say(c, { body, at: T0 + (i + 1) * 1000 }));
    const got = await read(c);
    expect(got.map((x) => x.text)).toEqual(["In the text column", ...said]);
    expect(got[0].at).toBe(T0);
  });

  it("reads bodies archived by macOS itself, and the invented ones are made the same way", async () => {
    const real = JSON.parse(fs.readFileSync(path.join(REPO, "tests/fixtures/attributed_bodies.json"), "utf8")) as Record<string, string>;
    const words: Record<string, string> = { short: "Can you come at 3?", emoji: 'Sounds good 👍🏽\nSee "you" — café', mid: "word ".repeat(50) + "end?" };
    const c = m.chat("+15615550111");
    const keys = Object.keys(real);
    expect(keys.length).toBe(6);
    keys.forEach((k, i) => m.say(c, { raw: Buffer.from(real[k], "base64"), at: T0 + i }));
    expect((await read(c)).map((x) => x.text)).toEqual(keys.map((k) => words[k.slice(0, -1)]));
    const start = Buffer.from(real.short0, "base64").subarray(0, 60);
    expect(attributed(words.short).subarray(0, 60).equals(start)).toBe(true);
  });

  it("a body it cannot read becomes no words, never wrong ones", async () => {
    const c = m.chat("+15615550111");
    m.say(c, { raw: Buffer.from("not an archive"), at: T0 });
    m.say(c, { raw: attributed("cut short in the middle").subarray(0, 95), at: T0 + 1 });
    expect((await read(c)).map((x) => x.text)).toEqual(["", ""]);
  });

  it("edits, unsent messages, reactions, attachments and group changes", async () => {
    const c = m.chat("+15615550111");
    const first = m.say(c, { text: "Can you come at 4?", edited: true, at: T0 });
    m.say(c, { unsent: true, at: T0 + 1 });
    m.say(c, { mine: true, react: { to: first, type: 2001 }, at: T0 + 2 });
    m.say(c, { mine: true, react: { to: first, type: 3001 }, at: T0 + 3 });
    m.say(c, { text: "\ufffc", file: { name: "IMG_1.jpeg", type: "image/jpeg" }, at: T0 + 4 });
    m.say(c, { itemType: 2, text: "renamed", at: T0 + 5 });
    const got = await read(c);
    expect(got.map((x) => x.kind)).toEqual(["text", "unsent", "reaction", "reaction", "text"]);
    expect(got[0]).toMatchObject({ edited: true, text: "Can you come at 4?" });
    expect(got[2]).toMatchObject({ target: first, reaction: "liked", removed: false });
    expect(got[3].removed).toBe(true);
    expect(got[4]).toMatchObject({ text: "", files: [{ name: "IMG_1.jpeg", type: "image/jpeg" }] });
  });

  it("groups, SMS and iMessage: who, when and unread, without any words", async () => {
    const im = m.chat("+15615550111");
    const sms = m.chat("+15615550111", "SMS");
    const grp = m.group("chat100", "Pool crew", ["+15615550111", "+15615550112"]);
    m.say(im, { text: "secret words", at: T0 });
    m.say(im, { mine: true, text: "secret reply", at: T0 + 1000 });
    m.say(im, { mine: true, text: "did not go", error: 22, at: T0 + 2000 });
    m.say(sms, { text: "secret sms", read: false, at: T0 + 3000 });
    m.say(grp, { from: "+15615550112", text: "secret group", at: T0 + 4000 });
    const chats = await scanChats(T0 - 1000, T0 - 1000);
    expect(JSON.stringify(chats)).not.toContain("secret");
    const by = Object.fromEntries(chats.map((x) => [x.guid, x]));
    expect(by[im]).toMatchObject({ group: false, handle: "+15615550111", lastAt: T0 + 2000, lastMineAt: T0 + 1000, unread: 0, service: "iMessage" });
    expect(by[sms]).toMatchObject({ unread: 1, service: "SMS", lastMineAt: null });
    expect(by[grp]).toMatchObject({ group: true, name: "Pool crew", people: ["+15615550111", "+15615550112"] });
    expect((await read(grp))[0].from).toBe("+15615550112");
    expect(await read(grp, 40, ["p:5615550112"])).toEqual([]); // left out, even in a group
  });

  it("search finds words in either column and leaves unsent ones alone", async () => {
    const c = m.chat("+15615550111");
    m.say(c, { body: "The Heron Tile is here", at: T0 });
    m.say(c, { unsent: true, at: T0 + 1 });
    const hit = await searchMessages([{ key: "k", guids: [c] }], "heron tile", 0, []);
    expect(hit.k).toEqual({ text: "The Heron Tile is here", at: T0 });
    expect(await searchMessages([{ key: "k", guids: [c] }], "marble", 0, [])).toEqual({});
  });

  it("call history: missed, answered, made, and a number kept as bytes", async () => {
    const calls = new CallsDb(process.env.CC_CALLS_DB!);
    calls.call("+15615550111", T0);
    calls.call(Buffer.from("+15615550112"), T0 + 1000, { answered: true });
    calls.call("+15615550111", T0 + 2000, { made: true });
    calls.call("+15615550113", T0 - 86_400_000);
    expect((await readCalls(T0 - 1000)).map((c) => [c.handle, c.at, c.answered, c.made])).toEqual([
      ["+15615550111", T0, false, false],
      ["+15615550112", T0 + 1000, true, false],
      ["+15615550111", T0 + 2000, false, true],
    ]);
  });

  it("a changed table stops with its name; a missing file and a locked door say so", async () => {
    m.say(m.chat("+15615550111"), { text: "Hello", at: T0 });
    m.db.exec("ALTER TABLE message RENAME COLUMN attributedBody TO body2");
    expect(await kind(scanChats(0, 0))).toBe("changed:message.attributedBody");
    m.db.exec("ALTER TABLE message RENAME COLUMN body2 TO attributedBody; ALTER TABLE chat_handle_join RENAME TO other");
    expect(await kind(scanChats(0, 0))).toBe("changed:chat_handle_join");
    expect(await kind(readCalls(0))).toBe("missing:");
    new CallsDb(process.env.CC_CALLS_DB!).close();
    fs.chmodSync(process.env.CC_CALLS_DB!, 0);
    expect(await kind(readCalls(0))).toBe("no_access:");
  });
});

describe("read only (check 2)", () => {
  const TRY = `
import importlib.util, sqlite3, sys
s = importlib.util.spec_from_file_location("m", sys.argv[1]); m = importlib.util.module_from_spec(s); s.loader.exec_module(m)
db = m.open_read_only(sys.argv[2], m.MESSAGES_NEEDS)
if sys.argv[3] == "off": db.execute("PRAGMA query_only = OFF")
try:
    db.execute("DELETE FROM message"); db.commit(); print("wrote")
except sqlite3.Error as e: print("refused:", e)
`;
  const attempt = (query: "on" | "off") => execFileSync("/usr/bin/python3", ["-I", "-B", "-c", TRY, SCRIPT, process.env.CC_MESSAGES_DB!, query], { encoding: "utf8" });

  it("a write through the script's own connection fails, also with its second guard taken off", () => {
    m.say(m.chat("+15615550111"), { text: "Hello", at: T0 });
    expect(attempt("on")).toContain("refused: attempt to write a readonly database");
    expect(attempt("off")).toContain("refused: attempt to write a readonly database");
    expect(m.db.prepare("SELECT count(*) AS n FROM message").get()).toEqual({ n: 1 });
    // The control: an ordinary connection to the same file can write.
    expect(m.db.prepare("DELETE FROM message").run().changes).toBe(1);
  });

  it("creates no file beside the database and changes nothing in it", async () => {
    m.say(m.chat("+15615550111"), { text: "Hello", at: T0 });
    m.close(); // the write-ahead files go with the last writer
    const before = fs.readFileSync(process.env.CC_MESSAGES_DB!);
    expect(fs.readdirSync(dir)).toEqual(["chat.db"]);
    expect((await scanChats(0, 0)).length).toBe(1);
    expect(fs.readdirSync(dir)).toEqual(["chat.db"]);
    expect(fs.readFileSync(process.env.CC_MESSAGES_DB!).equals(before)).toBe(true);
  });
});

describe("only the installed copy reaches the real thing", () => {
  it("without test paths, or with a path in the Mac's Library, nothing is opened", async () => {
    delete process.env.CC_MESSAGES_DB;
    expect(() => pathOf("messages")).toThrow("not_installed");
    process.env.CC_MESSAGES_DB = path.join(os.homedir(), "Library/Messages/chat.db");
    expect(() => pathOf("messages")).toThrow("not_installed");
    process.env.CC_OSASCRIPT = "/usr/bin/osascript";
    expect(() => pathOf("osascript")).toThrow("not_installed");
    const n = scriptRuns().length;
    expect(() => checkPermissions(["messages"], true)).toThrow("not_installed");
    expect(() => scanChats(0, 0)).toThrow("not_installed");
    expect(scriptRuns().length).toBe(n);
  });

  it("one module starts the script and names the real databases; the receipt reader is the only other user of osascript", () => {
    const files = (fs.readdirSync(path.join(REPO, "src"), { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f));
    const named = files.filter((f) => /messages\.py|osascript"|chat\.db"|CallHistory\.storedata/.test(fs.readFileSync(path.join(REPO, "src", f), "utf8").replace(/\/\/[^\n]*/g, "")));
    expect(named.sort()).toEqual([path.join("lib", "receipts", "reader.ts"), path.join("lib", "texts", "script.ts")]);
    // CC16's reader runs one fixed file that only reads the picture or PDF it is given. It never opens Messages.
    const reader = fs.readFileSync(path.join(REPO, "src/lib/receipts/reader.ts"), "utf8");
    expect(reader).not.toMatch(/messages|chat\.db|CallHistory/i);
    expect(reader).not.toMatch(/osascript"[^\n]*"-e"/);
  });

  it("the fixed AppleScripts take values as arguments and are never built from text", () => {
    for (const f of fs.readdirSync(path.join(REPO, "scripts/messages"))) {
      const text = fs.readFileSync(path.join(REPO, "scripts/messages", f), "utf8");
      expect(/osascript[^\n]*["'\s]-e\b|do shell script|run script/.test(text), f).toBe(false);
      expect(/\b(socket|http\.server|urllib\.request|listen\()/.test(text), f).toBe(false); // no network
    }
  });

  it("an unknown command or a bad request answers with a plain failure and no words", () => {
    const r = spawnSync("/usr/bin/python3", ["-I", "-B", SCRIPT, "nothing"], { input: '{"text":"private words"}', encoding: "utf8" });
    expect(r.status).toBe(1);
    expect(JSON.parse(r.stdout)).toEqual({ ok: false, error: "failed", detail: "KeyError" });
    expect(r.stderr).toBe("");
  });
});
