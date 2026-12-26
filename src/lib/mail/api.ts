import { nowEastern } from "@/lib/kanban/time";
import { isInstalled } from "@/lib/installed";
import { clearProblem, hasProblem, raiseProblem } from "@/lib/assistant/problems";
import { googleConnectHref } from "@/lib/feeds/connect-url";
import { accessTokenFor, feedLabel, hasConnection, liveGoogle, recordFeedProblem, RevokedError, targetKey, type Target } from "@/lib/feeds/google";
import { GoogleError, refused, serviceOf, whyRefused, type Refusal } from "@/lib/feeds/google-why";
import { GOOGLE_API_PAGE } from "@/lib/links";
import { stubGoogle } from "./stub";

// Every Gmail and Calendar call the sweep makes goes through here (CC15). With a real Google client on
// the installed copy it reaches Google; everywhere else src/lib/mail/stub.ts answers, so no test or
// build session can read or send real mail. The installed copy without a client counts as not connected.

export { GoogleError };

// A refusal goes on Problems with its reason and what to do, and leaves when the same kind of call works
// again or the connection is made again.
const problemKey = (t: Target, method: string) => `google:${targetKey(t)}:${method === "GET" ? "read" : "change"}`;
function refusalOnProblems(t: Target, method: string, r: Refusal): void {
  const link =
    r.kind === "service_off" && r.service ? { linkHref: GOOGLE_API_PAGE[r.service], linkLabel: "Open Google Cloud" }
    : r.kind === "permission" || r.kind === "not_shared" ? { linkHref: googleConnectHref(targetKey(t)), linkLabel: "Connect again" }
    : r.kind === "client" ? { linkHref: "/settings#accounts", linkLabel: "Open Settings" }
    : {};
  raiseProblem({ key: problemKey(t, method), label: feedLabel(t), reason: `${r.why} ${r.todo}`, ...link });
}

export const googleReady = (t: Target) => hasConnection(t) && (liveGoogle() || !isInstalled());

export async function googleCall<T>(t: Target, url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  if (!googleReady(t)) throw new GoogleError(`${feedLabel(t)} is not connected.`);
  const method = init.method ?? "GET";
  try {
    const token = await accessTokenFor(t, "google");
    const req: RequestInit = {
      method,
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
    if (res.status === 403 || res.status === 429) throw refused(whyRefused(res.status, await res.text().catch(() => ""), serviceOf(url)), res.status);
    if (!res.ok) throw new GoogleError(`Google answered with an error (${res.status}).`, res.status);
    if (hasProblem(problemKey(t, method))) clearProblem(problemKey(t, method));
    const text = await res.text();
    return (text ? JSON.parse(text) : {}) as T;
  } catch (e) {
    if (e instanceof GoogleError && e.refusal) refusalOnProblems(t, method, e.refusal);
    if (!(e instanceof RevokedError)) throw e;
    recordFeedProblem(targetKey(t), feedLabel(t), "sign-in expired or was revoked", nowEastern());
    throw new GoogleError(`${feedLabel(t)} needs you to sign in again.`, 401);
  }
}
