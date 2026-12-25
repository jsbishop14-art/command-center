import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const who = vi.hoisted(() => ({ user: null as null | { id: number; username: string; role: "josh" | "christine" } }));
vi.mock("../../src/lib/auth", () => ({ currentUser: () => who.user }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));

import { needsYouAction } from "../../src/app/(app)/needs-you/actions";
import { GET, POST } from "../../src/app/lists/data/route";
import { setSwitch } from "../../src/lib/assistant/features";
import { getDb } from "../../src/lib/db";
import { addCard, moveCard, readCard } from "../../src/lib/kanban/actions-layer";
import { ensureLayout } from "../../src/lib/kanban/store";
import { runMigrations } from "../../src/lib/migrations";
import { listNeedsYou } from "../../src/lib/needs/store";
import { give, settleHands, takeBack } from "../../src/lib/personal/hand";
import { givenBy, seenHand } from "../../src/lib/personal/hand-log";
import { applyOp, isOp, type ListOp, type SharedList } from "../../src/lib/personal/list-ops";
import { addList, applyListOp, removeList, sharedLists } from "../../src/lib/personal/lists";
import { closeReminder, getReminder, saveReminder } from "../../src/lib/personal/reminders";
import { useTempDb, useTempKanban } from "./helpers";

// CC18 check 2 (lists: both logins at once, no lost change) and Hand to Christine.

const G = 1; // Groceries, made by the migration
const key = (n: number | string) => `item-key-${n}`;
const add = (n: number | string, text = `Item ${n}`): ListOp => ({ op: "add", list: G, key: key(n), text });
const check = (n: number | string, done = true): ListOp => ({ op: "check", list: G, key: key(n), done });
const groceries = () => sharedLists().find((l) => l.id === G)!;
const texts = (l: SharedList = groceries()) => l.items.map((i) => (i.done ? `(${i.text})` : i.text));
const signIn = (role: "josh" | "christine" | null) => void (who.user = role && { id: role === "josh" ? 1 : 2, username: role, role });
const post = async (body: unknown, type = "application/json") => {
  const r = await POST(new Request("http://127.0.0.1/lists/data", { method: "POST", headers: { "content-type": type }, body: JSON.stringify(body) }));
  return { status: r.status, body: (await r.json()) as { error?: string; lists?: SharedList[] } };
};

beforeEach(() => {
  useTempDb();
  useTempKanban();
  runMigrations(getDb());
  ensureLayout();
  for (const f of ["needs_you", "shared_lists", "hand_over", "reminders"]) setSwitch(f, true);
  signIn("josh");
});
afterEach(() => void vi.useRealTimers());

describe("shared lists", () => {
  it("starts with groceries, household and errands, all empty", () => {
    expect(sharedLists().map((l) => [l.name, l.items.length])).toEqual([["Groceries", 0], ["Household", 0], ["Errands", 0]]);
  });

  it("the screen and the server agree after every kind of change", () => {
    const ops: ListOp[] = [add(1), add(2), add(3), add(4), check(2), { op: "move", list: G, key: key(4), before: key(1) }, check(3), check(2, false), { op: "move", list: G, key: key(4), before: null }, { op: "clear", list: G, keys: [key(3), key(1)] }, { op: "drop", list: G, key: key(1) }, add(2)];
    let screen = groceries();
    ops.forEach((op, i) => {
      applyListOp(op, "josh", new Date(Date.UTC(2027, 0, 4, 15, 0, i)));
      screen = applyOp(screen, op);
      expect(texts(), JSON.stringify(op)).toEqual(texts(screen));
    });
    expect(texts()).toEqual(["Item 2", "Item 4"]);
  });

  it("both logins at once, 200 changes in a mixed order: none is lost", async () => {
    // Each screen works from what it last saw, and its changes arrive between the other's.
    const mine = Array.from({ length: 50 }, (_, n) => [add(`j${n}`), check(`j${n}`, n % 2 === 0)]).flat();
    const hers = Array.from({ length: 50 }, (_, n) => [add(`c${n}`), check(`c${n}`, n % 2 === 1)]).flat();
    const send = async (role: "josh" | "christine", op: ListOp) => {
      signIn(role);
      expect((await post(op)).status).toBe(200);
    };
    while (mine.length || hers.length) {
      if (mine.length) await send("josh", mine.shift()!);
      if (hers.length) await send("christine", hers.shift()!);
    }
    const l = groceries();
    expect(l.items).toHaveLength(100);
    expect(l.items.filter((i) => i.done)).toHaveLength(50);
    expect(l.items.every((i) => i.done === (Number(i.key.slice(10)) % 2 === (i.key[9] === "j" ? 0 : 1)))).toBe(true);
  });

  it("changes that touch each other: a move, a check and a clear at the same moment", () => {
    [1, 2, 3].forEach((n) => applyListOp(add(n), "josh"));
    applyListOp(check(1), "christine");
    // Josh clears the one he sees checked while Christine unchecks it: it stays.
    applyListOp(check(1, false), "christine");
    applyListOp({ op: "clear", list: G, keys: [key(1)] }, "josh");
    expect(texts()).toEqual(["Item 2", "Item 3", "Item 1"]);
    // Josh moves one in front of an item Christine has just taken off: it goes to the end and is kept.
    applyListOp({ op: "drop", list: G, key: key(3) }, "christine");
    applyListOp({ op: "move", list: G, key: key(2), before: key(3) }, "josh");
    expect(texts()).toEqual(["Item 1", "Item 2"]);
  });

  it("the same change sent twice does nothing the second time", () => {
    applyListOp(add(1), "josh");
    applyListOp(check(1), "josh");
    const { rev } = groceries();
    for (const op of [add(1), check(1)]) applyListOp(op, "josh");
    expect([groceries().rev, texts()]).toEqual([rev, ["(Item 1)"]]);
  });

  it("offers what is added again and again, unless it is on the list", () => {
    for (const n of [1, 2]) {
      applyListOp(add(`m${n}`, "Milk"), "josh");
      applyListOp(check(`m${n}`), "josh");
      applyListOp({ op: "clear", list: G, keys: [key(`m${n}`)] }, "josh");
    }
    expect(groceries().usual).toEqual(["Milk"]);
    applyListOp(add("m3", "milk"), "josh");
    expect(groceries().usual).toEqual([]);
  });

  it("lists are added once and removed", () => {
    const id = addList("Hardware store", "christine");
    expect(addList("hardware STORE", "josh")).toBe(id);
    removeList(id);
    expect(sharedLists()).toHaveLength(3);
    expect(() => applyListOp({ ...add(1), list: id }, "josh")).toThrow("no longer here");
  });

  it("the address: both logins, nobody else, nothing odd, and off with its switch", async () => {
    for (const role of ["josh", "christine"] as const) {
      signIn(role);
      expect((await post(add(role))).status).toBe(200);
      expect(GET().status).toBe(200);
    }
    expect((await post({ op: "add", list: G, key: "x", text: "y" })).status).toBe(400);
    expect((await post(add("form"), "text/plain")).status).toBe(415);
    expect(await post(add("n", "acct 4012888888881881"))).toMatchObject({ status: 422, body: { error: expect.stringContaining("account and card numbers") } });
    expect((await post(add("blank", "  "))).status).toBe(422);
    expect(isOp({ op: "clear", list: 1, keys: ["../../etc"] })).toBe(false);
    signIn(null);
    expect([GET().status, (await post(add("out"))).status]).toEqual([401, 401]);
    signIn("josh");
    setSwitch("shared_lists", false);
    expect([GET().status, (await post(add("off"))).status]).toEqual([404, 404]);
    expect(texts()).toEqual(["Item josh", "Item christine"]);
  });
});

const board = (b: "josh" | "christine") => listNeedsYou(b, new Date(), "josh").map((i) => i.title);
const press = async (what: "finish" | "skip", b: "josh" | "christine" = "christine") => {
  const f = new FormData();
  f.set("id", String(listNeedsYou(b, new Date(), "josh")[0].id));
  f.set("do", what);
  return needsYouAction({}, f);
};
const given = (r: "josh" | "christine" = "josh") => givenBy(r).map((h) => [h.title, h.result]);

describe("hand to the other person", () => {
  it("a card goes to her board, and Done on her item moves it to Done and tells him", async () => {
    const c = addCard("josh", { title: "Order sample tile", boards: ["josh"] });
    give("card", c.id, "josh");
    expect(readCard(c.id).boards).toEqual(["christine"]);
    expect([board("christine"), given()]).toEqual([["From Josh: Order sample tile"], [["Order sample tile", null]]]);
    expect(() => give("card", c.id, "josh")).toThrow("already given");
    signIn("christine");
    expect(await press("finish")).toEqual({ ok: "" });
    expect([readCard(c.id).stage, readCard(c.id).last_actor, given()]).toEqual(["done", "christine", [["Order sample tile", "done"]]]);
    seenHand(givenBy("josh")[0].id, "josh");
    expect(given()).toEqual([]);
  });

  it("a card she moves to Done closes the item, and a skipped one is told as skipped", async () => {
    const a = addCard("josh", { title: "A", boards: ["josh", "bishops"] });
    give("card", a.id, "josh");
    expect(readCard(a.id).boards).toEqual(["christine", "bishops"]);
    moveCard("christine", a.id, "done");
    settleHands();
    expect([board("christine"), given()]).toEqual([[], [["A", "done"]]]);
    const b = addCard("josh", { title: "B", boards: ["josh"] });
    give("card", b.id, "josh");
    await press("skip");
    expect(given()).toContainEqual(["B", "skipped"]);
    expect(readCard(b.id).stage).toBe("inbox");
  });

  it("a list is done when everything on it is checked", async () => {
    applyListOp(add(1), "josh");
    applyListOp(add(2), "josh");
    give("list", String(G), "josh");
    expect(groceries().givenTo).toBe("christine");
    signIn("christine");
    await post(check(1));
    expect(given()).toEqual([["Groceries", null]]);
    await post(check(2));
    expect([given(), board("christine"), groceries().givenTo]).toEqual([[["Groceries", "done"]], [], null]);
  });

  it("a reminder changes who and board, and the next Done tells the giver", () => {
    const r = saveReminder(null, { title: "Sample bill", area: "personal", board: "josh", who: "josh", repeat: { kind: "every", n: 1, unit: "month" }, due: "2020-01-31", lead: 0, notes: "", link: "", cents: null }, "josh");
    expect(board("josh")).toEqual(["Sample bill"]);
    give("reminder", String(r.id), "josh");
    expect(getReminder(r.id)).toMatchObject({ who: "christine", board: "christine" });
    expect([board("josh"), board("christine")]).toEqual([[], ["Sample bill"]]);
    expect(listNeedsYou("christine", new Date(), "christine")[0].detail).toContain("given by Josh");
    expect(() => give("reminder", String(r.id), "josh")).toThrow("already given");
    closeReminder(r.id, "done", "christine");
    expect(given()).toEqual([["Sample bill", "done"]]);
    expect(getReminder(r.id)!.who).toBe("christine");
  });

  it("works the other way round, and what is taken back is as it was", () => {
    const c = addCard("christine", { title: "Hers", boards: ["christine"] });
    const h = give("card", c.id, "christine");
    expect([board("josh"), given("christine"), given("josh")]).toEqual([["From Christine: Hers"], [["Hers", null]], []]);
    takeBack(h.id, "christine");
    expect([board("josh"), given("christine"), readCard(c.id).boards]).toEqual([[], [], ["christine"]]);
    expect(() => takeBack(h.id, "christine")).toThrow("already closed");
  });

  it("nothing can be given with the switch off, or when it is not there", () => {
    expect(() => give("card", "K-9999", "josh")).toThrow("no longer here");
    expect(() => give("list", "99", "josh")).toThrow("no longer here");
    expect(() => give("reminder", "99", "josh")).toThrow("no longer here");
    setSwitch("hand_over", false);
    expect(() => give("list", String(G), "josh")).toThrow("Turn on");
  });
});
