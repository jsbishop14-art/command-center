import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { SettingError } from "@/lib/assistant/settings";
import { paymentOf, recordPayment, skipPayment } from "@/lib/money/payments";
import { finishNeedsYou } from "@/lib/needs/store";
import { selfChat } from "@/lib/texts/follow";
import { readMessages, ScriptError } from "@/lib/texts/script";
import { isOwnText, sendToSelf } from "@/lib/texts/send";
import { isOpen, itemByNumber, skipItem, type SweepItem } from "./items";
import { sendDraft } from "./replies";
import { confirmSpam, ON_IPHONE } from "./spam";
import { firstTexted, label } from "./summary";

// Answering the summary by text (CC15 spec section 2). A command counts only when all of this holds: it is
// in Josh's own conversation with himself, he wrote it (not something received there), Command Center did
// not write it, and a summary was texted before it. Each message is claimed before it is carried out.

export type Command = { do: "send" | "skip" | "spam"; n: number } | { do: "edit"; n: number; text: string };
export type Parsed = { commands: Command[]; unread: string[] };

const NUMBERS = /^\d{1,3}(\s*(,|&|\band\b|\s)\s*\d{1,3})*$/i;
const SPAM = /^j\s?\d{1,3}(\s*(,|&|\band\b|\s)\s*j\s?\d{1,3})*$/i;
const list = (s: string) => [...new Set((s.match(/\d+/g) ?? []).map(Number))];

// One line, one kind of command. "1 2 5 skip" could mean two things, so it does nothing and says so.
export function parse(text: string): Parsed {
  const out: Parsed = { commands: [], unread: [] };
  const lines = text.replace(/\r\n?/g, "\n").split(/\n|;/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim().replace(/^["“”']+|["“”']+$/g, "").replace(/\.$/, "").trim();
    if (!line) continue;
    const edit = /^(\d{1,3})\s*edit\b\s*:?\s*/i.exec(line);
    if (edit) {
      // Everything after "edit:" is the new text, to the end of the message, exactly as he typed it.
      const rest = text.slice(text.indexOf(lines[i]) + lines[i].search(/edit\b/i)).replace(/^edit\b\s*:?\s*/i, "").replace(/["”]\s*$/, (q) => (/^["“]/.test(lines[i].trim()) ? "" : q)).trim();
      if (rest) out.commands.push({ do: "edit", n: Number(edit[1]), text: rest });
      else out.unread.push(line);
      return out;
    }
    const skip = /^(\d{1,3})\s*skip$/i.exec(line) ?? /^skip\s*(\d{1,3})$/i.exec(line);
    const numbers = line.replace(/^send\s+/i, "");
    if (skip) out.commands.push({ do: "skip", n: Number(skip[1]) });
    else if (SPAM.test(line)) out.commands.push(...list(line).map((n): Command => ({ do: "spam", n })));
    else if (NUMBERS.test(numbers)) out.commands.push(...list(numbers).map((n): Command => ({ do: "send", n })));
    else out.unread.push(line);
  }
  return out;
}

// He also uses this conversation for notes to himself. Only a message that starts like an answer to the
// summary gets a "not understood"; anything else is left alone.
const LOOKS_LIKE_ONE = /^["“']?\s*(\d{1,3}\b(?![/:.-]?\d)|j\s?\d{1,3}\b|(send|skip|edit|approve|yes|no|ok|spam|all)\b)/i;

export async function runCommands(text: string, at: Date, now: Date): Promise<string | null> {
  const { commands, unread } = parse(text);
  if (commands.length === 0 && !LOOKS_LIKE_ONE.test(text.trim())) return null;
  const sent: string[] = [];
  const skipped: string[] = [];
  const spam: string[] = [];
  const said: string[] = [];
  for (const c of commands) {
    const item = itemByNumber(c.n, at);
    const name = `${c.do === "spam" ? "J" : ""}${c.n}`;
    if (!item) said.push(`${name}: there is no such number`);
    else if (!isOpen(item)) said.push(`${name}: already closed, so nothing was done`);
    else if ((c.do === "spam") !== (item.kind === "spam") && c.do !== "skip") said.push(item.kind === "spam" ? `${name}: that is likely spam. Reply ${label(item)} to report it` : `${name}: that one is not marked as spam`);
    else if (c.do === "skip") {
      if (item.kind === "spam") said.push(`${name}: open Command Center to say it is not spam`);
      else if (item.kind === "payment") {
        const p = await payment(() => skipPayment(paymentOf(item.id)!.id, "josh", now));
        if (p.ok) skipped.push(name);
        else said.push(`${name}: ${p.said}`);
      } else if (skipItem(item, "josh", now)) skipped.push(name);
    } else if (c.do === "spam") {
      reportSpam(item, "josh", now);
      spam.push(name);
    } else if (item.kind === "payment") {
      // Its number is his yes, quoted as he wrote it, and only counts after it was prepared.
      const p = c.do === "edit" ? { ok: false, said: "a payment is changed in Command Center" } : await payment(() => recordPayment(paymentOf(item.id)!.id, text, "josh", at, now));
      said.push(`${name}: ${p.said}`);
    } else {
      const r = await sendDraft(item.id, c.do === "edit" ? c.text : null, "josh", now);
      if (r.kind === "sent") sent.push(name);
      else if (r.kind === "held") said.push(`Held ${name}: ${r.why}. Reply ${name} again to send it anyway`);
      else said.push(`Not sent ${name}: ${r.why}`);
    }
  }
  return [
    sent.length ? `Sent ${sent.join(", ")}.` : "",
    skipped.length ? `Skipped ${skipped.join(", ")}.` : "",
    spam.length ? `Marked spam ${spam.join(", ")}. ${ON_IPHONE}` : "",
    ...said.map((s) => `${s}.`),
    unread.length ? `Not understood, so nothing was done: ${unread.map((u) => `"${u.slice(0, 60)}"`).join(", ")}.` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

async function payment(go: () => Promise<string>): Promise<{ ok: boolean; said: string }> {
  try {
    return { ok: true, said: (await go()).replace(/\.$/, "") };
  } catch (e) {
    if (!(e instanceof SettingError)) throw e;
    return { ok: false, said: e.message.replace(/\.$/, "") };
  }
}

export function reportSpam(item: SweepItem, by: string, now: Date): void {
  confirmSpam(item.data.key, by, now);
  finishNeedsYou(item.needsId!, by, nowEastern(now));
}

// ---- Reading them ----------------------------------------------------------------------------------------------

const g = globalThis as unknown as { __ccCommands?: { busy: boolean; row: number } };

// On the timer, every 30 seconds. Opens his own conversation only when something new is in it.
export async function commandsTick(now: Date = new Date()): Promise<void> {
  const state = (g.__ccCommands ??= { busy: false, row: 0 });
  const first = featureOn("text_approvals") && featureOn("texts") ? firstTexted() : null;
  const chat = selfChat();
  if (!first || !chat || state.busy || chat.lastRow <= state.row) return;
  state.busy = true;
  try {
    const messages = (await readMessages([{ key: "self", guids: chat.guids }], 40, [])).self ?? [];
    const done = getDb().prepare("SELECT 1 FROM sweep_commands WHERE guid = ?");
    for (const m of messages) {
      // `mine` is Apple's own record that he sent it. A text that only claims to come from his number
      // arrives as received, so it never counts.
      if (!m.mine || m.kind !== "text" || m.failed || !m.text.trim() || done.get(m.guid)) continue;
      if (m.at < new Date(first.textAt!).getTime() || isOwnText(m.text)) continue;
      if (getDb().prepare("INSERT INTO sweep_commands (guid, at) VALUES (?, ?) ON CONFLICT DO NOTHING").run(m.guid, nowEastern(now)).changes !== 1) continue;
      if (now.getTime() - m.at > 86_400_000) continue; // the Mac was off for a day: too old to act on
      const answer = await runCommands(m.text, new Date(m.at), now);
      if (answer === null) continue;
      getDb().prepare("UPDATE sweep_commands SET result = 'answered' WHERE guid = ?").run(m.guid);
      await sendToSelf(answer.slice(0, 3000), now, "summary");
    }
    state.row = chat.lastRow;
  } catch (e) {
    if (!(e instanceof ScriptError)) throw e; // Messages busy or locked: the next look tries again
  } finally {
    state.busy = false;
  }
}
export function resetCommandsForTest(): void {
  g.__ccCommands = undefined;
}
