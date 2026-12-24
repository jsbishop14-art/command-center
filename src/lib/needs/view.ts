import { easternStamp } from "@/lib/kanban/time";

// What the snooze box starts at: 8:00 AM tomorrow, Eastern.
export function snoozeDefault(now: Date = new Date()): string {
  const today = easternStamp(now).slice(0, 10);
  const tomorrow = new Date(new Date(`${today}T12:00:00Z`).getTime() + 86_400_000);
  return `${tomorrow.toISOString().slice(0, 10)}T08:00`;
}
