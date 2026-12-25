import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// CC15: every button behind the summary, the review list and the sweep's settings, for each login and
// token, called without the screen. The screens themselves are in tests/e2e/cc15-sweep.e2e.ts.

const who = vi.hoisted(() => ({ user: null as null | { username: string; role: string } }));
vi.mock("../../src/lib/auth", () => ({ currentUser: () => who.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { getDb } from "../../src/lib/db";
import { assistantAction } from "../../src/app/(app)/settings/assistant-actions";
import { needsYouAction } from "../../src/app/(app)/needs-you/actions";
import { summaryAction } from "../../src/app/(app)/summary/actions";
import { allowedAddress } from "../../src/lib/mail/send";
import { listNeedsYou, searchHistory } from "../../src/lib/needs/store";
import { findItems } from "../../src/lib/sweep/items";
import { deliveryPerson } from "../../src/lib/sweep/land";
import { myKey } from "../../src/lib/texts/settings";
import { touchView } from "../../src/lib/touch/view";
import { asks, count, needs, now, setAnswers, setUp, SUB, sweep, tearDown, text, toOthers, workEvents, time, CLIENT, ago, HOUR } from "./sweep-kit";

const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const JOSH = { username: "josh", role: "josh" };
const CHRISTINE = { username: "christine", role: "christine" };
const as = async <T,>(u: typeof who.user, f: () => Promise<T>): Promise<T> => {
  who.user = u;
  return f();
};
const SUMMARY = ["approve-all", "drop-all", "approve", "drop", "revert", "not-spam"];
const JOSH_ONLY_SETTINGS: Record<string, string>[] = [
  { do: "sweep-mail", work: "x@evil.example", receipt: "x@evil.example" },
  { do: "auto-send", kind: "acknowledge", on: "1" },
  { do: "auto-send", kind: "acknowledge", on: "0" },
  { do: "auto-send-off" },
  { do: "auto-spam", on: "1" },
  { do: "auto-spam", on: "0" },
];

beforeEach(async () => {
  await setUp();
  setAnswers({ SECRETWORD: asks("SECRETWORD question"), "Friday at 2": { times: [time()] } });
  text(SUB, "SECRETWORD?");
  text(CLIENT, "Friday at 2?", { mine: true, at: ago(2 * HOUR) });
  text(CLIENT, "Friday at 2 works");
  await sweep();
});
afterEach(tearDown);

describe("who may use the sweep's buttons", () => {
  it.each([["christine", CHRISTINE], ["signed out", null]])("%s: every Summary button is refused and changes nothing", async (_n, u) => {
    for (const what of SUMMARY) expect(await as(u, () => summaryAction({}, form({ do: what, id: "1", key: "p:5615550120" }))), what).toEqual({ error: "Only Josh can use this screen." });
    expect(workEvents().length).toBe(1);
    expect(findItems("state = 'landed'").length).toBe(2);
  });

  it("christine: his addresses, his number and what sends by itself are his to set; the delivery person is not", async () => {
    for (const f of JOSH_ONLY_SETTINGS) expect((await as(CHRISTINE, () => assistantAction({}, form(f)))).error, JSON.stringify(f)).toMatch(/^Only Josh/);
    expect((await as(CHRISTINE, () => assistantAction({}, form({ do: "texts", hours: "2", number: "561-555-0177" })))).error).toContain("Only Josh");
    expect([allowedAddress("summary"), allowedAddress("receipt"), myKey()]).toEqual(["josh@work.example", "", "p:5615550100"]);
    expect((await as(CHRISTINE, () => assistantAction({}, form({ do: "delivery-person", person: "Sample Helper" })))).error).toBeUndefined();
    expect(deliveryPerson()).toBe("Sample Helper");
  });

  it("signed out: no setting changes", async () => {
    for (const f of [...JOSH_ONLY_SETTINGS, { do: "delivery-person", person: "Mallory" }]) expect((await as(null, () => assistantAction({}, form(f)))).error).toBeTruthy();
    expect([allowedAddress("summary"), deliveryPerson()]).toEqual(["josh@work.example", ""]);
  });

  it("christine: his message items are on no list, count or history, and their buttons are refused", async () => {
    const id = String(needs().find((i) => i.title.includes("SECRETWORD"))!.id);
    const seen = JSON.stringify([listNeedsYou("josh", now(), "christine"), listNeedsYou("christine", now(), "christine"), searchHistory("josh", "", "christine"), touchView(now(), 3, "christine")]);
    expect(seen).not.toContain("SECRETWORD");
    for (const what of ["finish", "skip", "run:sweep-send", "run:sweep-draft", "run:sweep-spam"]) {
      expect(await as(CHRISTINE, () => needsYouAction({}, form({ id, do: what, draft: "x" }))), what).toEqual({ error: "That item was not found." });
      expect(await as(null, () => needsYouAction({}, form({ id, do: what })))).toEqual({ error: "Sign in first." });
    }
    expect(toOthers()).toEqual([]);
    expect(needs().length).toBe(1);
  });

  it("josh: the same buttons work, and send exactly what is in the box", async () => {
    const id = String(needs()[0].id);
    expect(await as(JOSH, () => needsYouAction({}, form({ id, do: "run:sweep-send", draft: "My own words" })))).toEqual({ ok: "Sent." });
    expect(toOthers()).toEqual([[SUB, "My own words"]]);
    expect(await as(JOSH, () => summaryAction({}, form({ do: "revert", id: "1" })))).toEqual({ ok: "Off your calendar." });
    expect(workEvents()).toEqual([]);
    expect((await as(JOSH, () => summaryAction({}, form({ do: "constructor" })))).error).toBe("That button is not known.");
    expect((await as(JOSH, () => assistantAction({}, form({ do: "sweep-mail", work: "new@work.example", receipt: "" })))).error).toBeUndefined();
    expect(allowedAddress("summary")).toBe("new@work.example");
    expect((await as(JOSH, () => assistantAction({}, form(JOSH_ONLY_SETTINGS[1])))).error).toContain("after 10 in a row");
    expect(count("sweep_examples")).toBe(1);
  });

  it("Claude, Duet and Shortcut tokens: no address under /api reaches the sweep, the mail or the approvals", () => {
    const files: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(path.resolve(__dirname, "../../src/app/api"));
    expect(files.length).toBeGreaterThan(5); // the control
    for (const f of files) expect(fs.readFileSync(f, "utf8"), f).not.toMatch(/lib\/sweep|lib\/mail|lib\/money|receipts\/enter|summary\/actions|needs-you\/actions/);
  });
});
