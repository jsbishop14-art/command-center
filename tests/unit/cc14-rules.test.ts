import { describe, expect, it } from "vitest";
import { isAck, judge } from "../../src/lib/texts/rules";
import { handleKey, phoneLink, showKey } from "../../src/lib/texts/keys";
import type { Message } from "../../src/lib/texts/script";

// CC14 check 4: the waiting rules on invented conversations with stated answers. "T: " is the other
// person, "J: " is Josh. (like) and (question) are reactions to the message before; (unsent), (photo)
// and (failed) are what they say.

function talk(lines: string[]): Message[] {
  const out: Message[] = [];
  lines.forEach((line, i) => {
    const mine = line.startsWith("J: ");
    const said = line.slice(3);
    const base = { row: i + 1, guid: `g${i}`, at: 1_000_000 + i * 60_000, mine, from: "", service: "iMessage" };
    const prev = [...out].reverse().find((m) => m.kind !== "reaction");
    if (said === "(like)" || said === "(question)" || said === "(unlike)") {
      out.push({ ...base, kind: "reaction", text: "", target: prev!.guid, reaction: said === "(question)" ? "questioned" : "liked", removed: said === "(unlike)" });
    } else if (said === "(unsent)") out.push({ ...base, kind: "unsent", text: "" });
    else if (said === "(photo)") out.push({ ...base, kind: "text", text: "", files: [{ name: "IMG_1.jpeg", type: "image/jpeg" }] });
    else out.push({ ...base, kind: "text", text: said.replace(" (failed)", ""), failed: said.endsWith("(failed)") });
  });
  return out;
}

type Case = [name: string, lines: string[], wait: "you" | "them" | "none", startedBy?: number];
const CASES: Case[] = [
  ["a plain question", ["T: Can you come by at 3?"], "you", 1],
  ["a question without a mark", ["T: What time are you coming"], "you", 1],
  ["a request", ["T: Please send the invoice"], "you", 1],
  ["a need", ["T: I need the gate code"], "you", 1],
  ["let me know", ["T: Here is the plan. Let me know"], "you", 1],
  ["call me", ["T: Call me when you get a chance"], "you", 1],
  ["send me", ["T: send me the updated drawing"], "you", 1],
  ["any update", ["T: Any update on the permit"], "you", 1],
  ["a lone question mark", ["T: ?"], "you", 1],
  ["ok with a question mark", ["T: ok?"], "you", 1],
  ["a question, then thanks from the same person", ["T: Can you check the pump?", "T: Thanks"], "you", 1],
  ["two questions keep the first one's time", ["T: Are you coming?", "T: Hello?"], "you", 1],
  ["a statement, then a question", ["T: Tile is here", "T: Where should it go?"], "you", 2],
  ["answered, then asked again", ["T: Are you coming?", "J: Yes at 3", "T: Can you bring the ladder?"], "you", 3],
  ["a question under a photo", ["T: (photo)", "T: Is this the right color?"], "you", 2],
  ["he offered and they said yes please", ["J: Want me to order it?", "T: Yes please"], "you", 2],
  ["his reply was not delivered", ["T: Can you come at 3?", "J: Yes (failed)"], "you", 1],
  ["a question mark reaction is not an answer", ["T: Can you come at 3?", "J: (question)"], "you", 1],
  ["a like taken back", ["T: Can you come at 3?", "J: (like)", "J: (unlike)"], "you", 1],
  ["curly quotes", ["T: What’s the plan for tomorrow"], "you", 1],
  ["he replied", ["T: Can you come at 3?", "J: Yes"], "none"],
  ["he replied ok", ["T: Please bring the ladder", "J: Ok"], "none"],
  ["he liked the question", ["T: Can you come at 3?", "J: (like)"], "none"],
  ["he reacted from a phone without iMessage", ["J: See you at 3", "T: Liked “See you at 3”"], "none"],
  ["they said ok", ["J: I'll be there at 3", "T: Ok"], "none"],
  ["they said thanks so much", ["J: Done", "T: Thanks so much!"], "none"],
  ["a thumbs up emoji", ["J: On my way", "T: 👍🏽"], "none"],
  ["sounds good, see you then", ["J: 9 AM works", "T: Sounds good, see you then"], "none"],
  ["a statement", ["T: The tile arrived today"], "none"],
  ["a photo on its own", ["T: (photo)"], "none"],
  ["never mind", ["T: Do you have the key?", "T: Never mind, found it"], "none"],
  ["asked, then unsent", ["T: Got it", "T: (unsent)"], "none"],
  ["thanks for letting me know", ["J: Running late", "T: Thanks for letting me know"], "none"],
  ["a link with a question mark in it", ["T: https://example.com/a?b=1"], "none"],
  ["nothing at all", [], "none"],
  ["will do", ["J: The key is under the mat", "T: Will do"], "none"],
  ["he asked", ["J: Can you send the plans?"], "them", 1],
  ["he asked, then added to it", ["J: Can you send the plans?", "J: The new ones"], "them", 1],
  ["he asked for something", ["T: Hi", "J: Please call the inspector"], "them", 2],
  ["he answered with a question", ["T: Can you order the tile?", "J: Which color?"], "them", 2],
  ["he asked and they liked it", ["J: Can you do Tuesday?", "T: (like)"], "none"],
  ["he asked and they said yes", ["J: Can you do Tuesday?", "T: Yes"], "none"],
  ["he asked and they sent a photo", ["J: How does it look?", "T: (photo)"], "none"],
  ["his question was not delivered", ["J: Can you do Tuesday? (failed)"], "none"],
  ["he told, did not ask", ["J: I will be there at 9"], "none"],
];

describe("who is waiting on whom (check 4)", () => {
  it("has at least 40 conversations, each with a stated answer", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(40);
    expect(new Set(CASES.map((c) => c[2]))).toEqual(new Set(["you", "them", "none"]));
  });
  it.each(CASES)("%s", (_name, lines, wait, startedBy) => {
    const w = judge(talk(lines));
    expect(w.wait).toBe(wait);
    expect(w.row).toBe(startedBy ?? null);
    expect(w.reason).not.toBe("");
  });
  it("ok and thanks settle, a real sentence does not count as ok", () => {
    for (const yes of ["Ok", "OK!", "thanks", "Thank you so much", "👍", "Got it, thanks", "k"]) expect(isAck(yes), yes).toBe(true);
    for (const no of ["The tile arrived", "ok?", "Good idea about the pool deck"]) expect(isAck(no), no).toBe(false);
  });
});

describe("one key per person", () => {
  it.each([
    ["+15615550123", "p:5615550123"],
    ["(561) 555-0123", "p:5615550123"],
    ["1-561-555-0123", "p:5615550123"],
    ["+447700900123", "p:+447700900123"],
    ["Someone@Example.com", "e:someone@example.com"],
    ["262966", null],
    ["Sample Client", null],
    ["", null],
  ])("%s", (raw, key) => expect(handleKey(raw)).toBe(key));
  it("shows a number, and builds the link that opens the reply on the phone", () => {
    expect(showKey("p:5615550123")).toBe("(561) 555-0123");
    expect(phoneLink(["+15615550123"], 'At 3 & "4"?\n👍')).toBe("sms:+15615550123?&body=At%203%20%26%20%224%22%3F%0A%F0%9F%91%8D");
  });
});
