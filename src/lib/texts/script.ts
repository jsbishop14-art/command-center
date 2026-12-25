import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { isInstalled } from "@/lib/installed";

// The only module that starts the local script (scripts/messages/messages.py), which is the only
// thing that opens this Mac's Messages, call history and voicemail, asks Messages to send, or presses its
// report button (CC14 spec section 2, CC19). The real databases and the real osascript are used only by the
// installed copy. Anywhere else the paths come from CC_MESSAGES_DB, CC_CALLS_DB, CC_VOICEMAIL_DB and
// CC_OSASCRIPT, which tests point
// at invented files; a path inside the Mac's own Library is refused.

export type ScriptErrorKind = "not_installed" | "no_access" | "missing" | "changed" | "busy" | "failed";
export class ScriptError extends Error {
  constructor(
    readonly kind: ScriptErrorKind,
    readonly detail = "",
  ) {
    super(kind);
  }
}

const HOME = () => os.homedir();
const REAL = {
  messages: () => path.join(HOME(), "Library", "Messages", "chat.db"),
  calls: () => path.join(HOME(), "Library", "Application Support", "CallHistoryDB", "CallHistory.storedata"),
  voicemail: () => path.join(HOME(), "Library", "Group Containers", "group.com.apple.FaceTime", "com.apple.facetimemessagestored", "Data Store", "FaceTimeMessageStore-local.sqlitedb"),
  osascript: () => "/usr/bin/osascript",
};
const TEST_ENV = { messages: "CC_MESSAGES_DB", calls: "CC_CALLS_DB", voicemail: "CC_VOICEMAIL_DB", osascript: "CC_OSASCRIPT" } as const;

export function pathOf(what: keyof typeof REAL): string {
  if (isInstalled()) return REAL[what]();
  const given = process.env[TEST_ENV[what]];
  if (!given) throw new ScriptError("not_installed");
  const full = path.resolve(given);
  if (full.startsWith(path.join(HOME(), "Library") + path.sep) || full === REAL.osascript()) throw new ScriptError("not_installed");
  return full;
}

type Command = "scan" | "messages" | "search" | "calls" | "voicemails" | "transcripts" | "recording" | "check" | "send" | "confirm" | "report";

// How often each command ran, so a test can prove that nothing is opened while the switches are off.
const g = globalThis as unknown as { __ccScriptRuns?: string[] };
export const scriptRuns = (): string[] => (g.__ccScriptRuns ??= []);

function run<T>(command: Command, request: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
  if (process.env.NODE_ENV === "test") scriptRuns().push(command);
  // turbopackIgnore/webpack: the path is built at run time from the folder the app runs in.
  const file = path.join(process.cwd(), "scripts", "messages", "messages.py");
  return new Promise((resolve, reject) => {
    const child = execFile(
      "/usr/bin/python3",
      ["-I", "-B", file, command],
      { timeout: timeoutMs, maxBuffer: 256 * 1024 * 1024, encoding: "utf8" },
      (_err, stdout) => {
        // The answer itself says whether it worked; the exit code only repeats it.
        let answer: ({ ok: true } & T) | { ok: false; error: ScriptErrorKind; detail: string };
        try {
          answer = JSON.parse(stdout);
        } catch {
          return reject(new ScriptError("failed", "no answer"));
        }
        if (answer.ok) resolve(answer);
        else reject(new ScriptError(answer.error, answer.detail));
      },
    );
    child.stdin?.on("error", () => {}); // it ended before reading; the missing answer is reported above
    child.stdin?.end(JSON.stringify(request));
  });
}

// ---- Reading ---------------------------------------------------------------------------------------

export type ScannedChat = {
  guid: string;
  group: boolean;
  handle: string;
  name: string;
  people: string[];
  lastAt: number;
  lastMineAt: number | null;
  service: string;
  lastRow: number;
  unread: number;
  edited: boolean;
};
export type Message = {
  row: number;
  guid: string;
  at: number;
  mine: boolean;
  from: string;
  service: string;
  kind: "text" | "reaction" | "unsent";
  text: string;
  files?: { name: string; type: string }[];
  edited?: boolean;
  sent?: boolean;
  failed?: boolean;
  target?: string;
  reaction?: string;
  removed?: boolean;
};
export type ThreadRef = { key: string; guids: string[] };

export const scanChats = (recentMs: number, editedSinceMs: number) =>
  run<{ chats: ScannedChat[] }>("scan", { db: pathOf("messages"), recent_ms: recentMs, edited_since_ms: editedSinceMs }).then((r) => r.chats);

// `skip`: people on the leave-out list, whose words are dropped even inside a group he picked.
export const readMessages = (threads: ThreadRef[], limit: number, skip: string[]) =>
  threads.length === 0
    ? Promise.resolve({} as Record<string, Message[]>)
    : run<{ threads: Record<string, Message[]> }>("messages", { db: pathOf("messages"), threads, limit, skip }).then((r) => r.threads);

export const searchMessages = (threads: ThreadRef[], q: string, sinceMs: number, skip: string[]) =>
  threads.length === 0
    ? Promise.resolve({} as Record<string, { text: string; at: number }>)
    : run<{ hits: Record<string, { text: string; at: number }> }>("search", { db: pathOf("messages"), threads, q, since_ms: sinceMs, skip }).then((r) => r.hits);

export type Call = { id: number; handle: string; at: number; seconds: number; answered: boolean; made: boolean };
export const readCalls = (sinceMs: number) => run<{ calls: Call[] }>("calls", { db: pathOf("calls"), since_ms: sinceMs }).then((r) => r.calls);

// ---- Voicemail -------------------------------------------------------------------------------------

export type Voicemail = { id: number; handle: string; at: number; seconds: number; type: string; words: boolean };
export const readVoicemails = (sinceMs: number) => run<{ voicemails: Voicemail[] }>("voicemails", { db: pathOf("voicemail"), since_ms: sinceMs }).then((r) => r.voicemails);

// What was said, by row. Asked only for people whose voicemails may be read; never written to a log.
export const readTranscripts = (ids: number[]) =>
  ids.length === 0 ? Promise.resolve({} as Record<string, string>) : run<{ words: Record<string, string> }>("transcripts", { db: pathOf("voicemail"), ids }).then((r) => r.words);

export const readRecording = (id: number) => run<{ type: "amr" | "m4a" | "MOV"; data: string }>("recording", { db: pathOf("voicemail"), id });

// ---- Reporting spam ----------------------------------------------------------------------------------

export type ReportState = "reported" | "known" | "gone" | "not_this_one" | "changed" | "not_allowed" | "unproved";
export function reportOnScreen(what: { kind: "text"; handle: string } | { kind: "voicemail"; id: number }): Promise<ReportState> {
  const wait = isInstalled() ? 15_000 : Number(process.env.CC_REPORT_WAIT_MS || 15_000);
  return run<{ state: ReportState }>("report", { db: pathOf(what.kind === "text" ? "messages" : "voicemail"), osascript: pathOf("osascript"), wait_ms: wait, ...what }, wait * 4 + 120_000).then((r) => r.state);
}

// ---- Sending ---------------------------------------------------------------------------------------

export type SendResult = { state: "sent" | "failed" | "unsure"; reason?: string };
export type SendTarget = { guids: string[]; group: boolean; handle: string; services: ("iMessage" | "SMS")[] };

export function sendText(to: SendTarget, text: string): Promise<SendResult> {
  const wait = isInstalled() ? 60_000 : Number(process.env.CC_TEXT_WAIT_MS || 60_000);
  // Two accounts may each take the full wait, plus time to start.
  return run<SendResult>("send", { db: pathOf("messages"), osascript: pathOf("osascript"), wait_ms: wait, text, ...to }, wait * 2 + 90_000);
}

export const confirmText = (to: { guids: string[]; handle: string }, digest: string, sinceMs: number) =>
  run<{ state: "sent" | "failed" | "unsure" | "none" }>("confirm", { db: pathOf("messages"), digest, since_ms: sinceMs, ...to }).then((r) => r.state);

// ---- Permissions -----------------------------------------------------------------------------------

export type CheckAnswer = { messages?: string; calls?: string; voicemail?: string; window?: string; sms_seen?: boolean; automation?: string; accounts?: string[] };
export function checkPermissions(look: ("messages" | "calls" | "voicemail")[], sending: boolean, pressing = false): Promise<CheckAnswer> {
  return run<CheckAnswer>("check", {
    look,
    db: look.includes("messages") ? pathOf("messages") : null,
    calls_db: look.includes("calls") ? pathOf("calls") : null,
    voicemail_db: look.includes("voicemail") ? pathOf("voicemail") : null,
    osascript: sending ? pathOf("osascript") : null,
    window: pressing ? pathOf("osascript") : null,
  });
}
