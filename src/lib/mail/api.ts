import { nowEastern } from "@/lib/kanban/time";
import { isInstalled } from "@/lib/installed";
import { accessTokenFor, feedLabel, hasConnection, liveGoogle, recordFeedProblem, RevokedError, targetKey, type Target } from "@/lib/feeds/google";
import { stubGoogle } from "./stub";

// Every Gmail and Calendar call the sweep makes goes through here (CC15). With a real Google client on
// the installed copy it reaches Google; everywhere else src/lib/mail/stub.ts answers, so no test or
// build session can read or send real mail. The installed copy without a client counts as not connected.

export class GoogleError extends Error {
  constructor(
    message: string,
    readonly status = 0,
    readonly unsure = false, // it was asked and never answered, so it may have been done
  ) {
    super(message);
  }
}

export const googleReady = (t: Target) => hasConnection(t) && (liveGoogle() || !isInstalled());

export async function googleCall<T>(t: Target, url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!googleReady(t)) throw new GoogleError(`${feedLabel(t)} is not connected.`);
  try {
    const token = await accessTokenFor(t, "google");
    const req: RequestInit = {
      method: init.method ?? "GET",
      headers: { Authorization: `Bearer ${token}`, ...(init.body === undefined ? {} : { "Content-Type": "application/json" }) },
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    };
    let res: Response;
    try {
      res = liveGoogle() ? await fetch(url, { ...req, signal: AbortSignal.timeout(30_000) }) : await stubGoogle(targetKey(t), url, req);
    } catch {
      throw new GoogleError("Google did not answer.", 0, true);
    }
    if (res.status === 401) throw new RevokedError("sign-in turned down");
    if (!res.ok) throw new GoogleError(`Google answered with an error (${res.status}).`, res.status);
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  } catch (e) {
    if (!(e instanceof RevokedError)) throw e;
    recordFeedProblem(targetKey(t), feedLabel(t), "sign-in expired or was revoked", nowEastern());
    throw new GoogleError(`${feedLabel(t)} needs you to sign in again.`, 401);
  }
}
