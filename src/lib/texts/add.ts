import { SettingError } from "@/lib/assistant/settings";
import { writeTool } from "@/lib/ezconnector/client";
import { addNeedsYou, finishNeedsYou } from "@/lib/needs/store";
import { address, showKey } from "./keys";
import { askEzBinder, Directory, savePerson } from "./people";
import { ADD_SOURCE, getThread } from "./store";
import { getDb } from "@/lib/db";

// Adds a number he marked as work to EZ Binder as a lead or client (CC14 spec section 1). Pressing Add
// on the filled-in form is Josh's approval of this one item. Subs and vendors cannot be added through
// the connector, so the screen links to EZ Binder for those.
export async function addToEzBinder(p: { key: string; type: string; firstName: string; lastName: string; company: string; by: string }): Promise<string> {
  if (p.by !== "josh") throw new SettingError("Only Josh can approve this.");
  if (p.type !== "lead" && p.type !== "client") throw new SettingError("Pick lead or client.");
  const [first, last, company] = [p.firstName, p.lastName, p.company].map((x) => x.trim().slice(0, 100));
  if (!first && !last && !company) throw new SettingError("Enter a name or a company.");
  const who = getThread(p.key) ? new Directory().person(p.key) : null;
  if (!who || who.standing !== "work") throw new SettingError("Mark this number as work first.");
  if (who.inEzBinder) throw new SettingError("EZ Binder already has this number.");
  // Every write to EZ Binder is tied to an item on the Needs you list.
  const { item } = addNeedsYou({ source: ADD_SOURCE, sourceLabel: "Texts", ref: p.key, title: `${showKey(p.key)} is work but not in EZ Binder`, onlyJosh: true });
  const email = p.key.startsWith("e:");
  await writeTool(
    "add_contact",
    {
      contact_type: p.type,
      ...(first ? { first_name: first } : {}),
      ...(last ? { last_name: last } : {}),
      ...(company ? { company_name: company } : {}),
      [email ? "email" : "mobile"]: address(p.key),
      source: "Command Center",
    },
    { kind: "item", itemId: item.id, by: "josh" },
  );
  finishNeedsYou(item.id, p.by);
  // Read it back rather than trust the answer.
  getDb().prepare("DELETE FROM texts_people WHERE key = ?").run(p.key);
  let found = false;
  try {
    await askEzBinder([p.key]);
    found = new Directory().person(p.key).inEzBinder === true;
  } catch {
    // the add itself was accepted
  }
  if (!found) savePerson(p.key, { name: [first, last].filter(Boolean).join(" "), company, kind: p.type, contactId: null });
  return found ? `Added to EZ Binder as a ${p.type}.` : `EZ Binder accepted it, but does not find the number yet. Look in EZ Binder before adding it again.`;
}
