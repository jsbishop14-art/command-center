// Timestamps with the America/New_York offset (handoff §4.2: "Timestamp with time zone
// (America/New_York)"). Produces an ISO 8601 string like 2026-11-09T13:20:00-05:00, DST-aware.

export function nowEastern(d: Date = new Date()): string {
  return easternStamp(d);
}

export function easternStamp(d: Date): string {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
  const p: Record<string, string> = {};
  for (const part of fmt.formatToParts(d)) p[part.type] = part.value;
  const hour = p.hour === "24" ? "00" : p.hour;
  // Offset = (wall-clock interpreted as UTC) - (actual UTC instant).
  const asUTC = Date.UTC(
    Number(p.year),
    Number(p.month) - 1,
    Number(p.day),
    Number(hour),
    Number(p.minute),
    Number(p.second),
  );
  const offsetMin = Math.round((asUTC - d.getTime()) / 60000);
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const oh = String(Math.floor(abs / 60)).padStart(2, "0");
  const om = String(abs % 60).padStart(2, "0");
  return `${p.year}-${p.month}-${p.day}T${hour}:${p.minute}:${p.second}${sign}${oh}:${om}`;
}

// The Eastern calendar date (YYYY-MM-DD) for an instant. Used for "due today" and today's events.
export function todayEastern(d: Date = new Date()): string {
  return easternStamp(d).slice(0, 10);
}

// Days between two ISO timestamps (a - b), as a floating-point number of days.
export function daysBetween(aIso: string, bIso: string): number {
  return (new Date(aIso).getTime() - new Date(bIso).getTime()) / (24 * 60 * 60 * 1000);
}

// The instant of an Eastern wall-clock time such as "2026-12-28T09:30" (what a date and time box in
// the browser gives). Tries both Eastern offsets and keeps the one that reads back the same, so it is
// right on either side of a clock change. Returns an invalid Date for text that is not a time.
export function easternWallToDate(wall: string): Date {
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})$/.exec(wall);
  if (!m) return new Date(NaN);
  for (const offset of ["-05:00", "-04:00"]) {
    const d = new Date(`${wall}:00${offset}`);
    if (!Number.isNaN(d.getTime()) && easternStamp(d).slice(0, 16) === wall) return d;
  }
  // The skipped hour in March (2:30 AM does not exist): use standard time, an hour later on the clock.
  return new Date(`${wall}:00-05:00`);
}
