import { getDb } from "@/lib/db";
import { nowEastern, todayEastern } from "@/lib/kanban/time";
import { setSetting } from "@/lib/kanban/state";
import { syncDay } from "@/lib/day/stops";
import { addDays } from "@/lib/ezbinder/dates";
import { sampleEvents } from "@/lib/feeds/calendars";
import { liveFeeds } from "@/lib/feeds/mode";
import { connectedFeeds } from "@/lib/feeds/store";
import { readEzWeek, WEEK_AHEAD } from "./ez";
import { pruneAnswers } from "./view";

// Reading the coming week when he presses Refresh: the same calendars and the same EZ Binder schedule the
// timer reads. No Claude.
export async function refreshWeek(now: Date = new Date()): Promise<void> {
  await syncDay(now);
  const none = () => !getDb().prepare("SELECT 1 FROM day_events LIMIT 1").get();
  if (!liveFeeds() && connectedFeeds().length && none()) sampleWeek(now);
  await readEzWeek(now);
  pruneAnswers(now);
}

// In tests and build sessions calendars nobody put anything on have the sample day, every day. Never with live feeds.
function sampleWeek(now: Date): void {
  const db = getDb();
  db.transaction(() => {
    db.prepare("DELETE FROM day_events").run();
    const add = db.prepare("INSERT INTO day_events (calendar, id, owner, label, title, place, start_at, end_at, all_day, guests) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0)");
    for (const f of connectedFeeds()) {
      for (let n = 0; n < WEEK_AHEAD; n++) {
        for (const e of sampleEvents(f.slug, addDays(todayEastern(now), n))) add.run(f.slug, e.id, f.owner, f.label, e.title, e.location ?? "", e.startsAt, e.endsAt ?? e.startsAt);
      }
    }
  })();
  setSetting("day_synced", nowEastern(now));
}
