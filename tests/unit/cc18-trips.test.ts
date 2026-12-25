import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listFeatures, setSwitch } from "../../src/lib/assistant/features";
import { listAssistantProblems } from "../../src/lib/assistant/problems";
import { stubMail } from "../../src/lib/mail/stub";
import { runNeedsAction } from "../../src/lib/needs/actions";
import { listNeedsYou } from "../../src/lib/needs/store";
import { sharedLists } from "../../src/lib/personal/lists";
import { checkedBookings, looksLikeTravel, type Booking, type TravelMail } from "../../src/lib/personal/travel";
import { addPacking, allTrips, partWhen, refuseTrip, removePart, suggestedTrips, tripsTick, upcomingTrips } from "../../src/lib/personal/trips";
import { asks, CLIENT, connectGoogle, DAY, HOUR, kit, later, mail, needs, now, prompts, setUp, sweep, tearDown, text } from "./sweep-kit";

// CC18 check 3, trips: invented confirmations, with changed and cancelled ones, and Not mine that never
// returns. START is Wednesday, December 2, 2026.

const b = (over: Partial<Booking>): Booking => ({ kind: "flight", status: "booked", code: "", name: "", from: "", to: "", address: "", traveler: "", start_date: "", start_time: null, end_date: "", end_time: null, ...over });
const OUT = b({ code: "SMPL12", name: "Sample Air 410", from: "West Palm Beach", to: "Sample City", traveler: "Josh Sample", start_date: "2026-12-18", start_time: "08:15", end_date: "2026-12-18", end_time: "10:05" });
const BACK = b({ ...OUT, name: "Sample Air 411", from: "Sample City", to: "West Palm Beach", start_date: "2026-12-22", start_time: "17:40", end_date: "2026-12-22", end_time: null });
const HOTEL = b({ kind: "hotel", code: "H-778899", name: "Placeholder Inn", to: "Sample City", address: "12 Invented Way, Sample City", traveler: "Josh Sample", start_date: "2026-12-18", end_date: "2026-12-22" });
const FLIGHT_MAIL = {
  from: "Sample Air <no-reply@air.example>", subject: "Your flight confirmation SMPL12",
  body: "Itinerary for Josh Sample. Confirmation code SMPL12\nSample Air 410 West Palm Beach to Sample City Fri, Dec 18 departs 8:15 AM arrives 10:05 AM\nSample Air 411 Sample City to West Palm Beach Tue, Dec 22 departs 5:40 PM",
};
const HOTEL_MAIL = { from: "Placeholder Inn <no-reply@inn.example>", subject: "Hotel reservation confirmed", body: "Josh Sample, your stay at Placeholder Inn, 12 Invented Way, Sample City. Confirmation number H-778899. Check-in December 18, check-out December 22." };
const answers = (travel: Record<string, Booking[]>, conversations = {}) => fs.writeFileSync(path.join(kit.dir, "answers.json"), JSON.stringify({ conversations, travel }));
const BOTH = { "code SMPL12\nSample Air 410": [OUT, BACK], "Check-in December 18, check-out December 22": [HOTEL] };
const trips = () => needs().filter((i) => i.source === "trip");
const press = (run: string) => runNeedsAction(trips().find((i) => i.sourceRef.startsWith("suggest"))!.id, run, "josh");

describe("checking what Claude read", () => {
  const m = (text: string): TravelMail => ({ box: "gmail", id: "x", thread: "t", at: Date.parse("2026-12-02T15:00:00-05:00"), from: "Sample Air", subject: "Confirmation", text });
  const words = FLIGHT_MAIL.body;
  it("keeps what is in the email and drops what is not", () => {
    expect(checkedBookings([OUT], m(words))).toEqual([OUT]);
    expect(checkedBookings([b({ ...OUT, code: "WRONG9", name: "Other Air 1", to: "Elsewhere", address: "1 Made Up St", traveler: "Somebody Else", start_time: "09:15" })], m(words))).toEqual([]);
    expect(checkedBookings([b({ ...OUT, address: "1 Made Up St", start_time: "20:15" })], m(words))).toEqual([{ ...OUT, start_time: null }]);
  });
  it("a day that is not in the email, or cannot be, is refused", () => {
    for (const start_date of ["2026-12-19", "2026-02-30", "", "2024-12-18", "Dec 18"]) expect(checkedBookings([b({ ...OUT, start_date })], m(words)), start_date).toEqual([]);
  });
  it("nights stand in for a missing check-out day", () => {
    const h = b({ ...HOTEL, end_date: "2026-12-20" });
    expect(checkedBookings([h], m("Placeholder Inn, Dec 18, 2 nights"))[0].end_date).toBe("2026-12-20");
    expect(checkedBookings([h], m("Placeholder Inn, Dec 18, 3 nights"))[0].end_date).toBe("2026-12-18");
  });
  it("only travel confirmations are picked out", () => {
    const yes = (subject: string, body: string) => looksLikeTravel({ subject, body });
    expect([yes(FLIGHT_MAIL.subject, FLIGHT_MAIL.body), yes(HOTEL_MAIL.subject, HOTEL_MAIL.body), yes("Your flight has changed", "New time Dec 18")]).toEqual([true, true, true]);
    expect([yes("Fares from $49", "Book a flight by December 9"), yes("Table for two confirmed", "Dec 18 at 7 PM"), yes("Tile delivery confirmed", "Friday")]).toEqual([false, false, false]);
  });
});

describe("in the sweep", () => {
  beforeEach(async () => {
    await setUp();
    for (const f of ["trips", "shared_lists"]) setSwitch(f, true);
    answers(BOTH);
  });
  afterEach(tearDown);
  const next = async () => (later(HOUR), sweep());
  const confirmed = async () => {
    mail(FLIGHT_MAIL);
    mail(HOTEL_MAIL);
    await sweep();
    press("trip-mine");
  };

  it("texts and travel go in one call, and the flight and hotel become one question", async () => {
    text(CLIENT, "Can you come Friday?");
    answers(BOTH, { "come Friday": asks("Asks for Friday") });
    mail(FLIGHT_MAIL);
    mail(HOTEL_MAIL);
    expect(await sweep()).toContain("2 travel emails read");
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0].conversations).toHaveLength(1);
    expect(prompts()[0].travel).toHaveLength(2);
    expect(trips().map((i) => [i.title, i.locked, i.onlyJosh])).toEqual([["Is this your trip? Sample City, Fri Dec 18 to Tue Dec 22", true, true]]);
    expect(trips()[0].detail).toBe("Sample Air 410, West Palm Beach to Sample City, Fri Dec 18 8:15 AM to 10:05 AM. Placeholder Inn, Fri Dec 18 to Tue Dec 22. Sample Air 411, Sample City to West Palm Beach, Tue Dec 22 5:40 PM. Name on it: Josh Sample.");
    expect(listNeedsYou("josh", now(), "christine").filter((i) => i.source === "trip")).toEqual([]);
    expect(upcomingTrips(now())).toEqual([]); // nothing shows before he says so
  });

  it("nothing about travel: the call is what it was, and nothing new makes no call", async () => {
    await sweep();
    expect(prompts()).toEqual([]);
    text(CLIENT, "Hello there, are you around?");
    await next();
    expect(prompts()).toHaveLength(1);
    expect(prompts()[0]).not.toHaveProperty("travel");
    await next();
    expect(prompts()).toHaveLength(1);
  });

  it("only he can answer. It is mine: it shows, with its codes and address", async () => {
    mail(FLIGHT_MAIL);
    mail(HOTEL_MAIL);
    await sweep();
    expect(() => runNeedsAction(trips()[0].id, "trip-mine", "christine")).toThrow();
    press("trip-mine");
    expect(trips()).toEqual([]);
    const [t] = upcomingTrips(now());
    expect(t).toMatchObject({ title: "Sample City", starts: "2026-12-18", ends: "2026-12-22" });
    expect(t.parts.map((p) => [p.kind, p.code, p.address])).toEqual([["flight", "SMPL12", ""], ["hotel", "H-778899", "12 Invented Way, Sample City"], ["flight", "SMPL12", ""]]);
    expect(upcomingTrips(new Date(now().getTime() + 21 * DAY))).toEqual([]);
  });

  it("Not mine never returns: not from a reminder, a change, a new hotel for the same person, or the same thread", async () => {
    const m = mail(FLIGHT_MAIL);
    await sweep();
    press("trip-not-mine");
    answers({ ...BOTH, "Time to check in": [OUT], "moved to Dec 19": [b({ ...OUT, status: "changed", start_date: "2026-12-19", end_date: "2026-12-19", start_time: null, end_time: null })], "rental car": [b({ kind: "car", name: "Sample Rentals", start_date: "2026-12-20", end_date: "2026-12-20" })] });
    mail({ ...FLIGHT_MAIL, subject: "Time to check in, flight confirmation SMPL12", at: Date.now() });
    await next();
    mail({ ...FLIGHT_MAIL, subject: "Your flight SMPL12 changed", body: `Confirmation SMPL12: Sample Air 410 West Palm Beach to Sample City moved to Dec 19`, at: Date.now() });
    mail({ ...HOTEL_MAIL, at: Date.now() });
    await next();
    mail({ threadId: m.threadId, from: FLIGHT_MAIL.from, subject: "Add a rental car", body: "Sample Rentals confirmation, rental car pick-up location airport, Dec 20", at: Date.now() });
    await next();
    expect(prompts()).toHaveLength(4); // each was really read
    expect(trips()).toEqual([]);
    expect(allTrips().map((t) => [t.state, t.parts.length])).toEqual([["not_mine", 4]]);
    // Control: somebody else's flight on other days is still asked about.
    answers({ "code OTHR34": [b({ code: "OTHR34", name: "Sample Air 77", to: "Elsewhere", start_date: "2027-01-15", end_date: "2027-01-15" })] });
    mail({ from: FLIGHT_MAIL.from, subject: "Flight confirmation", body: "Confirmation code OTHR34. Sample Air 77 to Elsewhere January 15, 2027", at: Date.now() });
    await next();
    expect(trips()).toHaveLength(1);
  });

  it("a changed flight on a confirmed trip updates it and says what changed", async () => {
    await confirmed();
    answers({ "new time": [b({ ...OUT, status: "changed", start_time: "11:30", end_time: null })] });
    mail({ ...FLIGHT_MAIL, subject: "Your flight SMPL12 has a new time", body: "Confirmation SMPL12. Sample Air 410 West Palm Beach to Sample City Dec 18 now departs 11:30 AM. Josh Sample", at: Date.now() });
    await next();
    expect(trips().map((i) => [i.title, i.detail])).toEqual([["Changed: Sample Air 410, West Palm Beach to Sample City", "Sample City. Now Fri Dec 18 11:30 AM. It was Fri Dec 18 8:15 AM to 10:05 AM."]]);
    expect(partWhen(upcomingTrips(now())[0].parts[0])).toContain("11:30 AM");
  });

  it("an older email read later changes nothing", async () => {
    await confirmed();
    answers({ "old copy": [b({ ...OUT, start_time: "06:00" })] });
    mail({ ...FLIGHT_MAIL, subject: "old copy of flight confirmation SMPL12", body: "Sample Air 410 West Palm Beach to Sample City Dec 18 departs 6:00 AM, confirmation SMPL12", at: Date.now() - 5 * DAY });
    await next();
    expect([trips(), upcomingTrips(now())[0].parts[0].startTime]).toEqual([[], "08:15"]);
  });

  it("a cancelled hotel is said and struck, and a trip with nothing left is over", async () => {
    await confirmed();
    answers({ "stay was cancelled": [b({ kind: "hotel", status: "cancelled", code: "H-778899" })], "flight was cancelled": [b({ status: "cancelled", code: "SMPL12" })] });
    mail({ ...HOTEL_MAIL, subject: "Your stay was cancelled", body: "Hotel reservation H-778899 at Placeholder Inn, December 18, is cancelled.", at: Date.now() });
    await next();
    expect(trips().map((i) => i.title)).toEqual(["Cancelled: Placeholder Inn"]);
    expect(upcomingTrips(now())[0].parts.map((p) => p.state).sort()).toEqual(["booked", "booked", "cancelled"]);
    mail({ ...FLIGHT_MAIL, subject: "Your flight was cancelled", body: "Confirmation SMPL12 is cancelled as of Dec 3.", at: Date.now() });
    await next();
    expect([upcomingTrips(now()), allTrips()[0].state]).toEqual([[], "cancelled"]);
  });

  it("a suggestion that is cancelled before he answers goes away", async () => {
    mail(HOTEL_MAIL);
    await sweep();
    answers({ "stay was cancelled": [b({ kind: "hotel", status: "cancelled", code: "H-778899" })] });
    mail({ ...HOTEL_MAIL, subject: "Your stay was cancelled", body: "Hotel reservation H-778899, December 18, is cancelled.", at: Date.now() });
    await next();
    expect([trips(), suggestedTrips(now())]).toEqual([[], []]);
  });

  it("two people's bookings on the same days stay apart, and a removed booking stays out", async () => {
    answers({ "Pat Invented": [b({ ...HOTEL, code: "H-111222", traveler: "Pat Invented" })], ...BOTH });
    mail(FLIGHT_MAIL);
    mail({ ...HOTEL_MAIL, body: "Pat Invented, your stay at Placeholder Inn, 12 Invented Way, Sample City. Confirmation number H-111222. Check-in December 18, check-out December 22" });
    await sweep();
    expect(trips()).toHaveLength(2);
    trips().forEach((i) => runNeedsAction(i.id, "trip-mine", "josh")); // both his after all: the second joins the first
    const [t, ...more] = upcomingTrips(now());
    expect([t.parts.length, more]).toEqual([3, []]);
    removePart(t.parts.find((p) => p.kind === "hotel")!.id, now());
    mail({ ...HOTEL_MAIL, subject: "Hotel confirmation again", body: "Pat Invented, Placeholder Inn, confirmation number H-111222. Check-in December 18, check-out December 22", at: Date.now() });
    await next();
    expect(upcomingTrips(now())[0].parts.filter((p) => p.state === "booked").map((p) => p.kind)).toEqual(["flight", "flight"]);
    refuseTrip(t.id, now());
    expect(upcomingTrips(now())).toEqual([]);
  });

  it("a packing list from a template is a shared list, made once", async () => {
    await confirmed();
    const [t] = upcomingTrips(now());
    const id = addPacking(t.id, "beach", "josh", now());
    expect(addPacking(t.id, "cold", "christine", now())).toBe(id);
    const l = sharedLists().find((x) => x.id === id)!;
    expect([l.name, l.items.map((i) => i.text).includes("Sunscreen")]).toEqual(["Packing Dec 18: Sample City", true]);
    setSwitch("shared_lists", false);
    expect(() => addPacking(t.id, "basics", "josh", now())).toThrow("Shared lists");
  });

  it("card numbers are cut before Claude sees them", async () => {
    mail({ ...HOTEL_MAIL, body: `${HOTEL_MAIL.body}. Paid with 4012888888881881` });
    mail({ body: "Is card 4012888888881881 the right one for the tile?" }); // an ordinary email too
    await sweep();
    expect(JSON.stringify(prompts())).toMatch(/Is card.*Placeholder Inn/);
    expect(JSON.stringify(prompts())).not.toContain("4012888888881881");
  });

  it("a mailbox that cannot be read is a problem and the texts still go on", async () => {
    connectGoogle({ kind: "intake" });
    mail(FLIGHT_MAIL);
    await sweep(); // read once so his work mail is not in question
    text(CLIENT, "Can you come Friday?");
    const real = stubMail().messages.push.bind(stubMail().messages);
    real({ id: "badmail", threadId: "t-bad", at: Date.now(), from: "x@air.example", to: "n@intake.example", subject: "Flight confirmation", body: "Dec 18", box: "intake" });
    stubMail().fail = "messages/badmail";
    expect(await next()).toContain("1 conversation read");
    expect(listAssistantProblems().map((p) => p.key)).toContain("trips:read");
    stubMail().fail = null;
    await next();
    expect(listAssistantProblems().map((p) => p.key)).not.toContain("trips:read");
  });

  it("switched off, no travel email is read. It needs the sweep", async () => {
    setSwitch("trips", false);
    mail(FLIGHT_MAIL);
    await sweep();
    expect([prompts(), allTrips()]).toEqual([[], []]);
    setSwitch("text_email_sweep", false);
    expect(listFeatures().find((f) => f.key === "trips")!.setup).toContain("Turn on the Text and email sweep");
  });

  it("a suggestion nobody answered is over with the trip", async () => {
    mail(FLIGHT_MAIL);
    await sweep();
    later(21 * DAY);
    tripsTick(now());
    expect([trips(), suggestedTrips(now())]).toEqual([[], []]);
  });
});
