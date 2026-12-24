// Starts Command Center (npm run start). It listens on 127.0.0.1 only, on port 3100 unless told
// otherwise. If another program has the port, it says which one, waits 60 seconds and looks again.
// It never stops another program (CC13 spec section 3a).
//
//   node scripts/serve.mjs [-p PORT]        start the app
//   node scripts/serve.mjs --check PORT     only say who has the port: exit 0 = free, 1 = in use
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const HOST = "127.0.0.1";
export const DEFAULT_PORT = 3100;
export const RETRY_MS = 60_000;

const answers = (port, host) =>
  new Promise((resolve) => {
    const s = net.connect({ port, host, timeout: 2000 });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.once("connect", () => done(true));
    s.once("timeout", () => done(true)); // something is there but not answering
    s.once("error", () => done(false));
  });

// Who is listening on the port, on any address: { name, pid } or null when it is free.
export async function portHolder(port) {
  let out = "";
  for (const lsof of ["/usr/sbin/lsof", "/usr/bin/lsof"]) {
    if (!fs.existsSync(lsof)) continue;
    try {
      out = execFileSync(lsof, ["-nP", `-iTCP:${port}`, "-sTCP:LISTEN", "-Fpc"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      out = ""; // lsof exits 1 when nothing matches
    }
    break;
  }
  const pid = /^p(\d+)$/m.exec(out)?.[1];
  if (pid) return { name: /^c(.+)$/m.exec(out)?.[1] ?? "a program", pid: Number(pid) };
  // lsof cannot see another Mac user's programs, so also knock on the door.
  if ((await answers(port, HOST)) || (await answers(port, "::1"))) return { name: "a program under another Mac login", pid: null };
  return null;
}

export const describeHolder = (h) => `${h.name}${h.pid ? ` (process ${h.pid})` : ""}`;

// Returns once the port is free.
export async function waitForPort(port, { find = portHolder, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), say = (m) => console.error(m) } = {}) {
  for (;;) {
    const h = await find(port);
    if (!h) return;
    say(`Command Center cannot start: port ${port} is in use by ${describeHolder(h)}. It will look again in 60 seconds. It does not stop other programs.`);
    await sleep(RETRY_MS);
  }
}

function readPort(args) {
  const i = args.findIndex((a) => a === "-p" || a === "--port");
  const port = Number((i >= 0 ? args[i + 1] : undefined) ?? process.env.PORT ?? DEFAULT_PORT);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error("serve: the port must be a number from 1024 to 65535");
    process.exit(2);
  }
  return port;
}

async function main() {
  const args = process.argv.slice(2);
  if (args[0] === "--check") {
    const h = await portHolder(readPort(["-p", args[1]]));
    if (h) console.log(describeHolder(h));
    process.exit(h ? 1 : 0);
  }
  const port = readPort(args);
  // After a restart the old copy may need a moment to let go of the port. Give it 5 seconds before
  // treating the port as taken.
  for (let i = 0; i < 5 && (await portHolder(port)); i++) await new Promise((r) => setTimeout(r, 1000));
  await waitForPort(port);
  // The same `next start`, in this process, so the process launchd started is the one on the port.
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  process.chdir(repo);
  process.env.NODE_ENV = "production";
  process.env.PORT = String(port);
  const next = path.join(repo, "node_modules", "next", "dist", "bin", "next");
  process.argv = [process.argv[0], next, "start", "-H", HOST, "-p", String(port)];
  await import(pathToFileURL(next).href);
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) await main();
