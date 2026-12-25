import fs from "node:fs";

// A stand-in for Gmail and Google Calendar, used everywhere except the installed copy with a real Google
// client. It starts empty. Tests put invented mail and events in `stubMail()`; the browser tests share it
// between processes through the file named in CC_STUB_GOOGLE. `sent` and `drafts` record what the app did.

export type StubMessage = {
  id: string;
  threadId: string;
  at: number; // ms
  from: string;
  to: string;
  subject: string;
  body: string;
  headers?: Record<string, string>;
  labels?: string[];
};
export type StubEvent = {
  id: string;
  summary: string;
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  location?: string;
  attendees?: { email: string; self?: boolean }[];
  status?: string;
};
export type StubState = {
  address: string;
  messages: StubMessage[];
  events: Record<string, StubEvent[]>; // by calendar, e.g. cal:josh_work
  sent: string[]; // whole messages, decoded
  drafts: { threadId: string; raw: string }[];
  requests: string[]; // method and path of every call
  fail: string | null; // answer 500 to any path holding this
};

const empty = (): StubState => ({ address: "josh@work.example", messages: [], events: {}, sent: [], drafts: [], requests: [], fail: null });
const g = globalThis as unknown as { __ccGoogleStub?: StubState };

export function stubMail(): StubState {
  const file = process.env.CC_STUB_GOOGLE;
  if (!file) return (g.__ccGoogleStub ??= empty());
  return fs.existsSync(file) ? { ...empty(), ...(JSON.parse(fs.readFileSync(file, "utf8")) as Partial<StubState>) } : empty();
}
export function saveStubMail(s: StubState): void {
  if (process.env.CC_STUB_GOOGLE) fs.writeFileSync(process.env.CC_STUB_GOOGLE, JSON.stringify(s));
}
export function resetStubMail(): StubState {
  return (g.__ccGoogleStub = empty());
}

const json = (body: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status });
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const when = (t: { dateTime?: string; date?: string }) => new Date(t.dateTime ?? `${t.date}T00:00:00-05:00`).getTime();

function asGmail(m: StubMessage) {
  const headers = { From: m.from, To: m.to, Subject: m.subject, "Message-ID": `<${m.id}@mail.example>`, ...m.headers };
  return {
    id: m.id,
    threadId: m.threadId,
    internalDate: String(m.at),
    labelIds: m.labels ?? ["INBOX"],
    payload: {
      mimeType: "multipart/alternative",
      headers: Object.entries(headers).map(([name, value]) => ({ name, value })),
      parts: [
        { mimeType: "text/plain", body: { data: b64(m.body) } },
        { mimeType: "text/html", body: { data: b64(`<p>${m.body}</p>`) } },
      ],
    },
  };
}

export async function stubGoogle(target: string, url: string, init: RequestInit): Promise<Response> {
  const s = stubMail();
  const u = new URL(url);
  const method = init.method ?? "GET";
  s.requests.push(`${method} ${u.pathname}`);
  const body = init.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
  const res = answer(s, target, u, method, body);
  saveStubMail(s);
  return res;
}

function answer(s: StubState, target: string, u: URL, method: string, body: Record<string, unknown>): Response {
  if (s.fail && u.pathname.includes(s.fail)) return json({}, 500);
  const at = `${method} ${u.pathname.replace(/^\/(gmail|calendar)\/v\d\//, "")}`;
  if (at === "GET users/me/profile") return json({ emailAddress: s.address });
  if (at === "GET users/me/messages") {
    const after = Number(/after:(\d+)/.exec(u.searchParams.get("q") ?? "")?.[1] ?? 0) * 1000;
    const all = s.messages.filter((m) => m.at >= after).sort((a, b) => b.at - a.at);
    const from = Number(u.searchParams.get("pageToken") ?? 0);
    const size = Number(u.searchParams.get("maxResults") ?? 100);
    return json({
      messages: all.slice(from, from + size).map((m) => ({ id: m.id, threadId: m.threadId })),
      ...(from + size < all.length ? { nextPageToken: String(from + size) } : {}),
    });
  }
  const thread = /^GET users\/me\/threads\/(.+)$/.exec(at);
  if (thread) {
    const list = s.messages.filter((m) => m.threadId === decodeURIComponent(thread[1])).sort((a, b) => a.at - b.at);
    return list.length ? json({ id: thread[1], messages: list.map(asGmail) }) : json({}, 404);
  }
  if (at === "POST users/me/drafts") {
    const m = body.message as { raw: string; threadId: string };
    s.drafts.push({ threadId: m.threadId, raw: Buffer.from(m.raw, "base64url").toString("utf8") });
    return json({ id: `draft-${s.drafts.length}` });
  }
  if (at === "POST users/me/messages/send") {
    s.sent.push(Buffer.from(String(body.raw), "base64url").toString("utf8"));
    return json({ id: `sent-${s.sent.length}` });
  }
  const events = (s.events[target] ??= []);
  if (at === "GET calendars/primary/events") {
    const min = Date.parse(u.searchParams.get("timeMin")!);
    const max = Date.parse(u.searchParams.get("timeMax")!);
    return json({ items: events.filter((e) => when(e.end) > min && when(e.start) < max).sort((a, b) => when(a.start) - when(b.start)) });
  }
  if (at === "POST calendars/primary/events") {
    if (events.some((e) => e.id === body.id)) return json({}, 409);
    events.push(body as unknown as StubEvent);
    return json(body);
  }
  const one = /^(GET|DELETE) calendars\/primary\/events\/(.+)$/.exec(at);
  if (one) {
    const i = events.findIndex((e) => e.id === one[2]);
    if (i < 0) return json({}, one[1] === "DELETE" ? 410 : 404);
    if (one[1] === "GET") return json(events[i]);
    events.splice(i, 1);
    return json({}, 204);
  }
  return json({}, 404);
}
