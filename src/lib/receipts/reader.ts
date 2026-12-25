import { execFile } from "node:child_process";
import path from "node:path";

// Starts scripts/receipts/read.js, which reads a PDF or a photo on this Mac with macOS's own frameworks.
// The file goes in through standard input and the words come back the same way: no copy on disk, no
// network, and nothing about it in a log.

export type FileText = { kind: "pdf" | "image"; pages: number; text: string };

function run<T>(args: string[], data: Buffer, timeoutMs: number): Promise<T | null> {
  const script = path.join(process.cwd(), "scripts", "receipts", "read.js");
  return new Promise((resolve) => {
    const child = execFile("/usr/bin/osascript", ["-l", "JavaScript", script, ...args], { timeout: timeoutMs, maxBuffer: 64 * 1024 * 1024, encoding: "utf8" }, (_e, stdout) => {
      try {
        const r = JSON.parse(stdout) as { ok: boolean } & T;
        resolve(r.ok ? r : null);
      } catch {
        resolve(null);
      }
    });
    child.stdin?.on("error", () => {}); // it ended early; the missing answer says so
    child.stdin?.end(data);
  });
}

// null = not a PDF or picture that can be read. The first photo after a restart can take a minute.
export const readFileText = (data: Buffer): Promise<FileText | null> => run<FileText>(["text"], data, 180_000);

export async function toJpeg(data: Buffer, maxBytes: number): Promise<Buffer | null> {
  const r = await run<{ data: string }>(["jpeg", String(maxBytes)], data, 60_000);
  return r ? Buffer.from(r.data, "base64") : null;
}
