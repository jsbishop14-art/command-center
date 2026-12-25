"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { currentUser } from "@/lib/auth";
import { SettingError } from "@/lib/assistant/settings";
import { ConnectorError } from "@/lib/ezconnector/client";
import { nowEastern } from "@/lib/kanban/time";
import { setMark } from "@/lib/phone/store";
import { addToEzBinder } from "@/lib/texts/add";
import { followCalls, followTexts, matchPeople } from "@/lib/texts/follow";
import { addPunch } from "@/lib/jobs/punch";
import { usDigits } from "@/lib/texts/keys";
import { getSend, sendReply, type SendState } from "@/lib/texts/send";
import { clearTextMark, dismissThread, dropThread, finishCall, MARKS, setTextMark, type Mark } from "@/lib/texts/store";
import { mayUseTexts } from "@/lib/texts/view";
import { finishVoicemails, followVoicemails } from "@/lib/texts/voicemail";
import type { User } from "@/lib/users";

// The buttons on the Texts and Missed calls screens. Every one is Josh's alone (CC14 spec section 1).

export type TextsState = { ok?: string; error?: string };
export type SendView = { id?: number; state?: SendState; reason?: string; error?: string; nextFormId?: string };

function josh(): User | null {
  const user = currentUser();
  return user && mayUseTexts(user.role) ? user : null;
}
const text = (f: FormData, name: string) => String(f.get(name) ?? "");
const REFUSED = "Only Josh can use this screen.";

export async function textsAction(_prev: TextsState, form: FormData): Promise<TextsState> {
  if (!josh()) return { error: REFUSED };
  const key = text(form, "key");
  const what = text(form, "do");
  // A voicemail with no caller ID has only its own number to be known by.
  if (what === "no-call" && /^v:\d{1,12}$/.test(key)) {
    finishVoicemails({ id: Number(key.slice(2)) });
    revalidatePath("/", "layout");
    return { ok: "" };
  }
  if (!/^[peg]:.{3,200}$/.test(key)) return { error: "That number was not found." };
  try {
    let ok = "";
    if (what === "no-reply") {
      if (!dismissThread(key)) return { error: "That thread is not on this screen." };
      ok = "No reply needed";
    } else if (what === "no-call") {
      finishCall(key);
      finishVoicemails({ key });
    } else if (what === "unmark") {
      clearTextMark(key);
      await look();
    } else if ((MARKS as readonly string[]).includes(what)) {
      if ((what === "group") !== key.startsWith("g:")) return { error: "That button is not for this thread." };
      setTextMark(key, what as Mark);
      if (what === "personal" || what === "spam") dropThread(key);
      const ten = usDigits(key);
      // Phone lookup then says the same about the number.
      if (what === "spam" && ten) setMark(ten, "spam", "josh", "", nowEastern());
      await look();
      ok = "Saved";
      // EZ Binder may be slow or off; the timer asks again.
      if (what === "work") await matchPeople().catch(() => {});
    } else {
      return { error: "That button is not known." };
    }
    revalidatePath("/", "layout");
    return { ok };
  } catch (e) {
    if (e instanceof SettingError) return { error: e.message };
    throw e;
  }
}

async function look(): Promise<void> {
  await followTexts();
  await followCalls();
  await followVoicemails();
}

export async function sendAction(_prev: SendView, form: FormData): Promise<SendView> {
  const user = josh();
  if (!user) return { error: REFUSED };
  try {
    const { id } = sendReply({ key: text(form, "key"), text: text(form, "text"), formId: text(form, "formId"), by: user.username });
    return { ...stateOf(id), nextFormId: randomUUID() };
  } catch (e) {
    if (e instanceof SettingError) return { error: e.message };
    throw e;
  }
}

const stateOf = (id: number): SendView => {
  const r = getSend(id);
  return r ? { id, state: r.state, reason: r.reason } : { error: "That reply was not found." };
};

// The screen asks this while it says Sending.
export async function sendStateAction(id: number): Promise<SendView> {
  if (!josh()) return { error: REFUSED };
  const s = stateOf(Number(id));
  if (s.state === "sent") {
    await look(); // the reply settles the thread at once
    revalidatePath("/", "layout");
  }
  return s;
}

export async function addPersonAction(_prev: TextsState, form: FormData): Promise<TextsState> {
  const user = josh();
  if (!user) return { error: REFUSED };
  try {
    const ok = await addToEzBinder({
      key: text(form, "key"),
      type: text(form, "type"),
      firstName: text(form, "firstName"),
      lastName: text(form, "lastName"),
      company: text(form, "company"),
      by: user.username,
    });
    revalidatePath("/", "layout");
    return { ok };
  } catch (e) {
    if (e instanceof SettingError || e instanceof ConnectorError) return { error: e.message };
    throw e;
  }
}

// Pressing Add is Josh's approval of exactly what the form says.
export async function punchAction(_prev: TextsState, form: FormData): Promise<TextsState> {
  const user = josh();
  if (!user) return { error: REFUSED };
  try {
    const ok = await addPunch({ projectId: text(form, "job"), title: text(form, "title"), location: text(form, "location"), note: text(form, "note"), formId: text(form, "formId"), by: user.username });
    revalidatePath("/", "layout");
    return { ok };
  } catch (e) {
    revalidatePath("/", "layout"); // an item may now say what to check
    if (e instanceof SettingError || e instanceof ConnectorError) return { error: e.message };
    throw e;
  }
}
