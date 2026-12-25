import { ezLink } from "@/lib/links";
import { field, str, text } from "./answer";
import { writeTool } from "./client";

// THE ONE WAY THE APP CHANGES APPOINTMENTS IN EZ BINDER (CC19 spec section 4). Today the connector can only
// add one, so a move or a removal is handed to Josh with the link. When EZ Binder adds a tool for it, this
// function starts using that tool and nothing else changes. It never guesses a tool's name.

export type Appointment = {
  id: string; // EZ Binder's own, "" when its answer did not say
  link: string; // "" when its answer did not say: the job is opened instead
  date: string; // where it stands in EZ Binder, as far as the app knows
  start: string;
  end: string;
  unsure?: true; // EZ Binder never confirmed that it was added
};
type Slot = { date: string; start: string; end: string };

export type AppointmentChange =
  | ({ do: "add"; what: string; projectId: string; member: string; place: string | null; from: string; itemId: number } & Slot)
  | { do: "move"; appointment: Appointment; to: Slot }
  | { do: "remove"; appointment: Appointment };
export type Changed = { by: "app"; appointment: Appointment } | { by: "hand" };

export async function changeAppointment(c: AppointmentChange): Promise<Changed> {
  if (c.do !== "add") return { by: "hand" };
  const answer = await writeTool<unknown>(
    "create_appointment",
    { title: c.what, day: c.date, start_time: c.start, end_time: c.end, project_id: c.projectId, member_ids: [c.member], ...(c.place ? { location: c.place } : {}), internal_notes: `Added by Command Center from ${c.from}` },
    { kind: "confirmed-delivery", itemId: c.itemId },
  );
  const made = field(answer, "appointment") ?? answer;
  return {
    by: "app",
    appointment: { id: text(made, "id", "appointment_id"), link: ezLink(str(field(made, "link", "url")) || str(field(answer, "link", "url"))), date: c.date, start: c.start, end: c.end },
  };
}
