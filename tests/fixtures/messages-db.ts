import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";

// Builds invented Messages and call history databases with Apple's real table and column names (CC14
// spec check 1). Every number is a made-up 555-01xx one. Used by the unit and the browser tests.

const EPOCH = 978307200;
const ns = (d: Date | number) => Math.round((Number(d) / 1000 - EPOCH) * 1e9);

// attributedBody the way macOS writes it: an archived NSAttributedString around the words.
export function attributed(text: string): Buffer {
  const said = Buffer.from(text, "utf8");
  const n = said.length;
  const size = n < 0x80 ? Buffer.from([n]) : n < 0x10000 ? Buffer.from([0x81, n & 255, n >> 8]) : Buffer.from([0x82, n & 255, (n >> 8) & 255, (n >> 16) & 255, n >> 24]);
  const head = Buffer.concat([
    Buffer.from("\x04\x0bstreamtyped\x81\xe8\x03\x84\x01@\x84\x84\x84\x12NSAttributedString\x00\x84\x84\x08NSObject\x00\x85\x92\x84\x84\x84\x08NSString\x01\x94\x84\x01+", "latin1"),
  ]);
  return Buffer.concat([head, size, said, Buffer.from("\x86\x84\x02iI\x01\x12\x92\x84\x84\x84\x0cNSDictionary\x00\x94\x84\x01i\x01\x92\x84\x96", "latin1")]);
}

const SCHEMA = `
  CREATE TABLE message (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT UNIQUE NOT NULL, text TEXT, attributedBody BLOB, handle_id INTEGER DEFAULT 0,
    service TEXT, account TEXT, date INTEGER, date_read INTEGER, is_from_me INTEGER DEFAULT 0, is_read INTEGER DEFAULT 0, is_sent INTEGER DEFAULT 0,
    is_delivered INTEGER DEFAULT 0, error INTEGER DEFAULT 0, item_type INTEGER DEFAULT 0, associated_message_guid TEXT, associated_message_type INTEGER DEFAULT 0,
    cache_has_attachments INTEGER DEFAULT 0, message_summary_info BLOB, date_edited INTEGER DEFAULT 0, date_retracted INTEGER DEFAULT 0);
  CREATE TABLE chat (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT UNIQUE NOT NULL, style INTEGER, chat_identifier TEXT, service_name TEXT, display_name TEXT);
  CREATE TABLE handle (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL, service TEXT NOT NULL, UNIQUE (id, service));
  CREATE TABLE chat_message_join (chat_id INTEGER, message_id INTEGER, message_date INTEGER DEFAULT 0, PRIMARY KEY (chat_id, message_id));
  CREATE TABLE chat_handle_join (chat_id INTEGER, handle_id INTEGER, UNIQUE (chat_id, handle_id));
  CREATE TABLE attachment (ROWID INTEGER PRIMARY KEY AUTOINCREMENT, guid TEXT, filename TEXT, mime_type TEXT, transfer_name TEXT);
  CREATE TABLE message_attachment_join (message_id INTEGER, attachment_id INTEGER);
`;

type Say = {
  mine?: boolean;
  text?: string | null;
  body?: string; // put the words only in attributedBody
  raw?: Buffer;
  at?: Date | number;
  from?: string; // in a group
  read?: boolean;
  error?: number;
  edited?: boolean;
  unsent?: boolean;
  file?: { name: string; type: string };
  react?: { to: string; type: number };
  itemType?: number;
};

export class MessagesDb {
  readonly db: Database.Database;
  private n = 0;
  constructor(readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const s of ["", "-wal", "-shm"]) fs.rmSync(file + s, { force: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.exec(SCHEMA);
  }
  private handle(id: string, service: string): number {
    this.db.prepare("INSERT OR IGNORE INTO handle (id, service) VALUES (?, ?)").run(id, service);
    return (this.db.prepare("SELECT ROWID AS r FROM handle WHERE id = ? AND service = ?").get(id, service) as { r: number }).r;
  }
  chat(who: string, service = "iMessage"): string {
    const guid = `${service};-;${who}`;
    const had = this.db.prepare("SELECT 1 FROM chat WHERE guid = ?").get(guid);
    if (!had) {
      const c = this.db.prepare("INSERT INTO chat (guid, style, chat_identifier, service_name, display_name) VALUES (?, 45, ?, ?, '')").run(guid, who, service).lastInsertRowid;
      this.db.prepare("INSERT INTO chat_handle_join VALUES (?, ?)").run(c, this.handle(who, service));
    }
    return guid;
  }
  group(id: string, name: string, people: string[]): string {
    const guid = `iMessage;+;${id}`;
    const c = this.db.prepare("INSERT INTO chat (guid, style, chat_identifier, service_name, display_name) VALUES (?, 43, ?, 'iMessage', ?)").run(guid, id, name).lastInsertRowid;
    for (const p of people) this.db.prepare("INSERT INTO chat_handle_join VALUES (?, ?)").run(c, this.handle(p, "iMessage"));
    return guid;
  }
  // Adds one message and returns its guid.
  say(chat: string, m: Say): string {
    const [service, , who] = chat.split(";");
    const at = ns(m.at ?? Date.now());
    const guid = `M-${++this.n}-${path.basename(path.dirname(this.file))}`;
    const from = m.mine ? 0 : this.handle(m.from ?? who, service);
    const row = this.db
      .prepare(
        `INSERT INTO message (guid, text, attributedBody, handle_id, service, date, is_from_me, is_read, is_sent, error, item_type, associated_message_guid, associated_message_type, cache_has_attachments, date_edited, date_retracted)
         VALUES (@guid, @text, @body, @from, @service, @at, @mine, @read, @sent, @error, @itemType, @target, @type, @files, @edited, @retracted)`,
      )
      .run({
        guid,
        text: m.unsent || m.body !== undefined || m.raw ? null : (m.text ?? null),
        body: m.unsent ? null : (m.raw ?? (m.body !== undefined ? attributed(m.body) : null)),
        from,
        service,
        at,
        mine: m.mine ? 1 : 0,
        read: m.mine || m.read !== false ? 1 : 0,
        sent: m.mine && !m.error ? 1 : 0,
        error: m.error ?? 0,
        itemType: m.itemType ?? 0,
        target: m.react ? `p:0/${m.react.to}` : null,
        type: m.react?.type ?? 0,
        files: m.file ? 1 : 0,
        edited: m.edited || m.unsent ? at + 1e9 : 0,
        retracted: m.unsent ? at + 1e9 : 0,
      }).lastInsertRowid;
    const c = (this.db.prepare("SELECT ROWID AS r FROM chat WHERE guid = ?").get(chat) as { r: number }).r;
    this.db.prepare("INSERT INTO chat_message_join VALUES (?, ?, ?)").run(c, row, at);
    if (m.file) {
      const a = this.db.prepare("INSERT INTO attachment (mime_type, transfer_name) VALUES (?, ?)").run(m.file.type, m.file.name).lastInsertRowid;
      this.db.prepare("INSERT INTO message_attachment_join VALUES (?, ?)").run(row, a);
    }
    return guid;
  }
  close(): void {
    this.db.close();
  }
}

// A transcript the way macOS keeps it: an NSKeyedArchiver file. `segments` = the older shape, a list of pieces.
function transcript(text: string, segments: boolean): Buffer {
  const script = path.join(__dirname, "archive_transcript.py");
  return execFileSync("/usr/bin/python3", ["-I", "-B", script, segments ? "segments" : "string"], { input: text });
}

export class VoicemailDb {
  readonly db: Database.Database;
  constructor(readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const s of ["", "-wal", "-shm"]) fs.rmSync(file + s, { force: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.exec("CREATE TABLE ZSTOREDMESSAGE (Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, ZFROM VARCHAR, ZDATECREATED TIMESTAMP, ZDATEDELETED TIMESTAMP, ZDURATION FLOAT, ZISREAD INTEGER, ZFILETYPE VARCHAR, ZRECORDUUID BLOB, ZTRANSCRIPT BLOB)");
  }
  // Leaves one voicemail and returns its row. `said` null = no transcript yet.
  leave(who: string | null, said: string | null, at: Date | number, over: { seconds?: number; type?: string; segments?: boolean; sound?: Buffer } = {}): number {
    const id = randomUUID().toUpperCase();
    const type = over.type ?? "amr";
    const row = this.db
      .prepare("INSERT INTO ZSTOREDMESSAGE (ZFROM, ZDATECREATED, ZDURATION, ZISREAD, ZFILETYPE, ZRECORDUUID, ZTRANSCRIPT) VALUES (?, ?, ?, 0, ?, ?, ?)")
      .run(who, Number(at) / 1000 - EPOCH, over.seconds ?? 20, type, Buffer.from(id.replace(/-/g, ""), "hex"), said === null ? null : transcript(said, !!over.segments)).lastInsertRowid;
    if (over.sound) {
      const dir = path.join(path.dirname(this.file), "Assets", id.slice(0, 2));
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, `${id}.${type}`), over.sound);
    }
    return Number(row);
  }
  transcribe(row: number, said: string): void {
    this.db.prepare("UPDATE ZSTOREDMESSAGE SET ZTRANSCRIPT = ? WHERE Z_PK = ?").run(transcript(said, false), row);
  }
  close(): void {
    this.db.close();
  }
}

export class CallsDb {
  readonly db: Database.Database;
  constructor(readonly file: string) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const s of ["", "-wal", "-shm"]) fs.rmSync(file + s, { force: true });
    this.db = new Database(file);
    this.db.pragma("journal_mode = WAL");
    this.db.exec("CREATE TABLE ZCALLRECORD (Z_PK INTEGER PRIMARY KEY, Z_ENT INTEGER, ZANSWERED INTEGER, ZORIGINATED INTEGER, ZDATE TIMESTAMP, ZDURATION FLOAT, ZADDRESS VARCHAR, ZNAME VARCHAR, ZSERVICE_PROVIDER VARCHAR)");
  }
  call(who: string | Buffer | null, at: Date | number, over: { answered?: boolean; made?: boolean } = {}): void {
    this.db.prepare("INSERT INTO ZCALLRECORD (ZANSWERED, ZORIGINATED, ZDATE, ZDURATION, ZADDRESS) VALUES (?, ?, ?, ?, ?)").run(over.answered ? 1 : 0, over.made ? 1 : 0, Number(at) / 1000 - EPOCH, over.answered ? 60 : 0, who);
  }
  close(): void {
    this.db.close();
  }
}
