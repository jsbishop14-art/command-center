import { getDb } from "@/lib/db";
import { isInstalled } from "@/lib/installed";
import { setSetting } from "@/lib/kanban/state";
import { nowEastern } from "@/lib/kanban/time";
import { featureOn } from "@/lib/assistant/features";
import { getDay } from "@/lib/day/settings";
import { addNeedsYou, openFrom, settleNeedsYou } from "@/lib/needs/store";
import { whenLabel } from "@/lib/when";
import { pullGitHub } from "./live";
import { liveGitHub } from "./mode";
import { listProjects } from "./projects";
import type { ProjectCard } from "./types";
import { buildsView } from "./view";

// A software project that has gone quiet (CC17 spec section 3): it still has builds to do, it is not paused,
// waiting on Josh or held by the budget, and nothing was pushed to it for the hours in Settings.

export const BUILD_SOURCE = "build_status";

export const isQuiet = (c: ProjectCard, hours: number, now: Date): boolean =>
  !!c.current && !c.paused && !c.needsJosh && c.stage !== "Queued · held by budget" && !!c.lastPushAt && now.getTime() - new Date(c.lastPushAt).getTime() >= hours * 3_600_000;

const EVERY = 15 * 60_000;
let last = 0;
export const resetStalledForTest = (): void => void (last = 0);

export async function stalledTick(now: Date = new Date()): Promise<void> {
  if (!liveGitHub() && isInstalled()) return; // the stand-in's projects are invented
  if (!featureOn(BUILD_SOURCE) || !featureOn("needs_you") || now.getTime() - last < EVERY) return;
  last = now.getTime();
  const read = liveGitHub() ? await pullGitHub(now) : null;
  if (!read || listProjects().every((p) => read.has(p.repo))) setSetting("builds_read_at", nowEastern(now)); // for Old scheduled checks
  const { stalledHours } = getDay();
  const watched = new Map(listProjects().map((p) => [p.repo, p.watch !== false]));
  const quiet = new Map<string, ProjectCard>();
  const unknown: string[] = [];
  for (const c of buildsView(now).projects) {
    if (read && !read.has(c.repo)) unknown.push(`${c.repo}:`); // not read just now: neither raised nor cleared
    else if (watched.get(c.repo) && isQuiet(c, stalledHours, now)) quiet.set(`${c.repo}:${c.lastPushAt}`, c);
  }
  for (const i of openFrom(BUILD_SOURCE)) if (!quiet.has(i.sourceRef) && !unknown.some((u) => i.sourceRef.startsWith(u))) settleNeedsYou(BUILD_SOURCE, i.sourceRef, nowEastern(now));
  for (const [ref, c] of quiet) {
    if (getDb().prepare("SELECT 1 FROM needs_you WHERE source = ? AND source_ref = ?").get(BUILD_SOURCE, ref)) continue;
    addNeedsYou({ source: BUILD_SOURCE, sourceLabel: "Software builds", ref, title: `${c.name} has pushed nothing for ${stalledHours} hours`, detail: `Last push ${whenLabel(c.lastPushAt)}. Its next build is ${c.current!.name}, and it is not paused.`, actions: [{ kind: "link", label: "Open Builds", href: "/builds" }], at: nowEastern(now) });
  }
}
