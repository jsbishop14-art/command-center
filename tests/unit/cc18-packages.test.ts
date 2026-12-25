import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { setSwitch } from "../../src/lib/assistant/features";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { getDb } from "../../src/lib/db";
import { realAddress, toPlace } from "../../src/lib/links";
import { stubMail } from "../../src/lib/mail/stub";
import { daysIn } from "../../src/lib/personal/dates";
import { hidePackage, listPackages, packagesTick, resetPackagesForTest } from "../../src/lib/personal/packages";
import { readShipping } from "../../src/lib/personal/shipping";
import { findTracking } from "../../src/lib/personal/tracking";
import { setPeople, getPeople } from "../../src/lib/assistant/settings";
import { connectGoogle, DAY, HOUR, later, mail, needs, now, prompts, setUp, tearDown } from "./sweep-kit";

// CC18 check 3, packages: invented emails, with changed and cancelled ones. START is Wednesday, December 2, 2026.

const UPS = "1Z999AA10123456784";
const store = "Sample Tools <orders@tools.example>";
const read = (subject: string, body: string, from = "orders@tools.example", fromName = "Sample Tools") => readShipping({ from, fromName, subject, body }, "2026-12-02");

describe("reading one email", () => {
  it("days are read as people write them", () => {
    const cases: [string, string[]][] = [
      ["Monday, December 7", ["2026-12-07"]], ["Dec 7 - 9", ["2026-12-07", "2026-12-09"]], ["12/7/2026", ["2026-12-07"]], ["12/7", ["2026-12-07"]], ["January 3", ["2027-01-03"]],
      ["7 December 2026", ["2026-12-07"]], ["2026-12-07", ["2026-12-07"]], ["tomorrow", ["2026-12-03"]], ["by Friday", ["2026-12-04"]], ["February 30", []], ["in a few days", []], ["Market 15, Decorations 12, 5 mayors", []], ["07DEC", ["2026-12-07"]],
    ];
    for (const [words, days] of cases) expect(daysIn(words, "2026-12-02"), words).toEqual(days);
  });
  it("carriers and tracking numbers", () => {
    expect(findTracking(`UPS tracking ${UPS}`)).toEqual({ carrier: "UPS", tracking: UPS });
    expect(findTracking("USPS 9400 1000 0000 0000 0000 00")).toEqual({ carrier: "USPS", tracking: "9400100000000000000000" });
    expect(findTracking("FedEx tracking number: 123456789012")).toEqual({ carrier: "FedEx", tracking: "123456789012" });
    expect(findTracking("Amazon TBA123456789012")).toEqual({ carrier: "Amazon", tracking: "TBA123456789012" });
    expect(findTracking("Shipped by FedEx. Call 561 555 0111, order 123456789012")).toEqual({ carrier: "FedEx", tracking: "" });
  });
  it("each status, with the store, order, carrier and day", () => {
    expect(read("Your order has shipped", `Order #ST-10441 is on its way.\nCarrier: UPS\nTracking number: ${UPS}\nEstimated delivery: Monday, December 7`)).toEqual({ store: "Sample Tools", byCarrier: false, order: "ST-10441", carrier: "UPS", tracking: UPS, status: "shipped", expected: "2026-12-07" });
    expect(read("Out for delivery: order ST-10441", "Arriving today")).toMatchObject({ status: "out", expected: "2026-12-02" });
    expect(read("Your delivery is delayed", "Order ST-10441. New delivery date: December 9 - 10")).toMatchObject({ status: "late", expected: "2026-12-10" });
    expect(read("Delivered: order ST-10441", "Left at the front door")).toMatchObject({ status: "delivered", expected: null });
    expect(read("About order ST-10441", "Your order was cancelled at the store.")).toMatchObject({ status: "cancelled" });
    expect(read("Your package is on the way", "A package from Sample Paints is on its way.", "auto@ups.com", "UPS")).toMatchObject({ store: "Sample Paints", byCarrier: true, carrier: "UPS" });
  });
  it("leaves out advertisements, orders not shipped, returns and what has not happened yet", () => {
    expect(read("Holiday savings are on the way", "Free delivery on everything")).toBeNull();
    expect(read("Thank you for your order", "Order ST-10441. We will email you when your order has shipped.")).toBeNull();
    expect(read("Your return was delivered", "Order ST-10441")).toBeNull();
    expect(read("Order ST-10441", "Once your package has been delivered, tell us how we did.")).toBeNull();
    expect(read("Lunch Friday?", "Meet at the site")).toBeNull();
  });
  it("never keeps a card number as an order or a store", () => {
    const r = read("Shipped: order 4012888888881881", `Tracking ${UPS}`)!;
    expect(JSON.stringify(r)).not.toContain("4012888888881881");
  });
});

describe("the list", () => {
  beforeEach(async () => {
    await setUp();
    resetPackagesForTest();
    setSwitch("packages", true);
  });
  afterEach(tearDown);
  const look = async (ms = 0) => {
    later(ms + 1);
    resetPackagesForTest();
    await packagesTick(now());
  };
  const shipped = (over: object = {}) => mail({ from: store, subject: "Your order ST-10441 has shipped", body: `UPS tracking number ${UPS}\nEstimated delivery: Friday, December 4`, ...over });
  const late = () => needs().filter((i) => i.source === "package");

  it("one package from every email about it, and the newest one decides", async () => {
    shipped();
    await look();
    expect(listPackages(now())).toMatchObject([{ store: "Sample Tools", order: "ST-10441", carrier: "UPS", tracking: UPS, status: "shipped", expected: "2026-12-04" }]);
    mail({ from: store, subject: "Delivery update: order ST-10441 is delayed", body: "New delivery date: December 8", at: Date.now() });
    mail({ from: "UPS <auto@ups.com>", subject: "Your package is on the way", body: `Tracking ${UPS}. Scheduled delivery: December 5`, at: Date.now() - 3 * HOUR }); // older, read later
    await look(HOUR);
    expect(listPackages(now())).toMatchObject([{ status: "late", expected: "2026-12-08", store: "Sample Tools" }]);
    expect(prompts()).toEqual([]); // code only
  });

  it("two tracking numbers in one order are two packages", async () => {
    shipped();
    shipped({ body: "UPS tracking number 1Z999AA10123456785" });
    await look();
    expect(listPackages(now()).map((p) => p.tracking)).toEqual([UPS, "1Z999AA10123456785"]);
  });

  it("leaves 3 days after delivery", async () => {
    shipped();
    mail({ from: store, subject: "Delivered: order ST-10441", body: "Left at the door", at: Date.now() });
    await look();
    expect(listPackages(now())).toMatchObject([{ status: "delivered", deliveredOn: "2026-12-02" }]);
    expect(listPackages(new Date(Date.now() + 2 * DAY))).toHaveLength(1);
    expect(listPackages(new Date(Date.now() + 3 * DAY))).toEqual([]);
  });

  it("late by 2 days is one item, which closes when it comes and is not made twice", async () => {
    shipped();
    await look(2 * DAY); // December 4
    expect(late()).toEqual([]);
    await look(2 * DAY);
    expect(late().map((i) => i.title)).toEqual(["Late: Sample Tools, expected Fri Dec 4"]);
    await look(DAY);
    expect(late()).toHaveLength(1);
    mail({ from: store, subject: "Delivered: order ST-10441", body: "At the door", at: Date.now() });
    await look(HOUR);
    expect(late()).toEqual([]);
  });

  it("a finished late item stays away until there is a new day", async () => {
    shipped();
    await look();
    await look(4 * DAY);
    getDb().prepare("UPDATE needs_you SET status = 'finished', closed_at = 'x' WHERE source = 'package'").run();
    await look(HOUR);
    expect(late()).toEqual([]);
    mail({ from: store, subject: "Order ST-10441: new delivery date", body: "Expected December 8", at: Date.now() });
    await look(HOUR);
    await look(4 * DAY);
    expect(late().map((i) => i.title)).toEqual(["Late: Sample Tools, expected Tue Dec 8"]);
  });

  it("already late on the first look is listed without an item", async () => {
    shipped({ at: Date.now() - 6 * DAY, body: `UPS tracking number ${UPS}\nExpected November 27` });
    await look();
    expect([listPackages(now()).length, late().length]).toEqual([1, 0]);
  });

  it("cancelled leaves after 3 days, and one cancelled before it shipped never shows", async () => {
    shipped();
    mail({ from: store, subject: "Order ST-10441 was cancelled", body: "Refunded", at: Date.now() });
    mail({ from: store, subject: "Order ST-20000 was cancelled", body: "Sorry" });
    await look();
    expect(listPackages(now()).map((p) => [p.order, p.status])).toEqual([["ST-10441", "cancelled"]]);
    expect(listPackages(new Date(Date.now() + 3 * DAY))).toEqual([]);
  });

  it("reads the intake mailbox too, skips people left out, and reads each email once", async () => {
    connectGoogle({ kind: "intake" });
    shipped({ box: "intake" });
    setPeople({ ...getPeople(), leaveOut: ["orders@private.example"] });
    mail({ from: "Private <orders@private.example>", subject: "Your order ST-30000 has shipped", body: "Tracking 1Z999AA10123456786" });
    await look();
    expect(listPackages(now()).map((p) => [p.box, p.order])).toEqual([["intake", "ST-10441"]]);
    const before = stubMail().requests.filter((r) => /messages\//.test(r)).length;
    await look(HOUR);
    expect(stubMail().requests.filter((r) => /messages\//.test(r)).length).toBe(before);
  });

  it("taken off the list it stays off, and the link is the carrier's own page", async () => {
    shipped();
    await look();
    const [p] = listPackages(now());
    expect(realAddress(toPlace("package", String(p.id))!)).toBe(`https://www.ups.com/track?tracknum=${UPS}`);
    hidePackage(p.id, now());
    mail({ from: store, subject: "Out for delivery: order ST-10441", body: "Arriving today", at: Date.now() });
    await look(HOUR);
    expect(listPackages(now())).toEqual([]);
  });

  it("looks every 15 minutes, says when Gmail fails, and reads nothing when switched off", async () => {
    await packagesTick(now());
    const n = stubMail().requests.length;
    later(5 * 60_000);
    await packagesTick(now());
    expect(stubMail().requests.length).toBe(n);
    stubMail().fail = "messages";
    await look();
    expect(listAssistantProblems().map((p) => p.key)).toEqual(["packages:read"]);
    stubMail().fail = null;
    await look();
    expect(listAssistantProblems()).toEqual([]);
    setSwitch("packages", false);
    const m = stubMail().requests.length;
    await look(HOUR);
    expect(stubMail().requests.length).toBe(m);
  });
});
