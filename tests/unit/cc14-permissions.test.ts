import fs from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useTempDb } from "./helpers";
import { getDb } from "../../src/lib/db";
import { runMigrations } from "../../src/lib/migrations";

// CC14: the buttons behind Texts and Missed calls answer Josh and nobody else, even when called without
// the screen. The screens themselves are tested in tests/e2e/cc14-texts.e2e.ts.

const who = vi.hoisted(() => ({ user: null as null | { username: string; role: string } }));
vi.mock("../../src/lib/auth", () => ({ currentUser: () => who.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { addPersonAction, sendAction, sendStateAction, textsAction } from "../../src/app/(app)/texts/actions";
import { listMarks } from "../../src/lib/texts/store";

const REFUSED = "Only Josh can use this screen.";
const form = (o: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(o)) f.set(k, v);
  return f;
};
const key = "p:5615550120";
const everyAction = () => [
  textsAction({}, form({ key, do: "work" })),
  sendAction({}, form({ key, text: "Hi", formId: "00000000-0000-4000-8000-000000000009" })),
  sendStateAction(1),
  addPersonAction({}, form({ key, type: "lead", firstName: "Sample" })),
];

beforeEach(() => {
  useTempDb();
  runMigrations(getDb());
});

describe("who may use the buttons", () => {
  it.each([["christine", { username: "christine", role: "christine" }], ["signed out", null]])("%s: every one is refused and changes nothing", async (_n, user) => {
    who.user = user;
    for (const r of await Promise.all(everyAction())) expect(r).toEqual({ error: REFUSED });
    expect(listMarks()).toEqual([]);
    expect(getDb().prepare("SELECT COUNT(*) AS n FROM texts_sends").get()).toEqual({ n: 0 });
  });

  it("josh: none is refused for who he is", async () => {
    who.user = { username: "josh", role: "josh" };
    const all = await Promise.all(everyAction());
    for (const r of all) expect(r.error).not.toBe(REFUSED);
    expect(all[0]).toEqual({ ok: "Saved" });
    expect(listMarks().map((m) => [m.key, m.mark])).toEqual([[key, "work"]]);
  });

  it("Claude, Duet and Shortcut tokens: the only address under /api that reaches the texts code is the voicemail player, by login", () => {
    const files: string[] = [];
    const walk = (d: string) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : files.push(path.join(d, e.name))));
    walk(path.resolve(__dirname, "../../src/app/api"));
    expect(files.length).toBeGreaterThan(5); // the control
    const reach = files.filter((f) => /lib\/texts|texts\/actions/.test(fs.readFileSync(f, "utf8")));
    expect(reach.map((f) => path.relative(path.resolve(__dirname, "../../src/app/api"), f))).toEqual(["voicemail/[id]/route.ts"]); // CC19; its own answers are in cc19-voicemail.test.ts
    expect(fs.readFileSync(reach[0], "utf8")).not.toMatch(/[Tt]oken\(|authorize/);
  });
});
