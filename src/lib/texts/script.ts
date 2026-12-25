import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { isInstalled } from "@/lib/installed";

// The only module that starts the local script (scripts/messages/messages.py), which is the only
// thing that opens this Mac's Messages and call history or asks Messages to send (CC14 spec
// section 2). The real databases and the real osascript are used only by the installed copy.
// Anywhere else the paths come from CC_MESSAGES_DB, CC_CALLS_DB and CC_OSASCRIPT, which tests point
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
  osascript: () => "/usr/bin/osascript",
};
const TEST_ENV = { messages: "CC_MESSAGES_DB", calls: "CC_CALLS_DB", osascript: "CC_OSASCRIPT" } as const;

export function pathOf(what: keyof typeof REAL): string {
  if (isInstalled()) return REAL[what]();
  const given = process.env[TEST_ENV[what]];
  if (!given) throw new ScriptError("not_installed");
  const full = path.resolve(given);
  if (full.startsWith(path.join(HOME(), "Library") + path.sep) || full === REAL.osascript()) throw new ScriptError("not_installed");
  return full;
}

type Command = "scan" | "messages" | "search" | "calls" | "check" | "send" | "confirm";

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

export type CheckAnswer = { messages?: string; calls?: string; sms_seen?: boolean; automation?: string; accounts?: string[] };
export function checkPermissions(look: ("messages" | "calls")[], sending: boolean): Promise<CheckAnswer> {
  return run<CheckAnswer>("check", {
    look,
    db: look.includes("messages") ? pathOf("messages") : null,
    calls_db: look.includes("calls") ? pathOf("calls") : null,
    osascript: sending ? pathOf("osascript") : null,
  });
}
