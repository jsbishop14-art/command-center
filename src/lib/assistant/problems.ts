import { getDb } from "@/lib/db";
import { nowEastern } from "@/lib/kanban/time";

// Problems raised by the Assistant's code, shown on the Problems screen until the cause clears.
// Reasons are written by us, never copied from a message or a reply (CC13 spec section 3).

export type AssistantProblem = {
  key: string;
  label: string;
  reason: string;
  linkHref: string | null;
  linkLabel: string | null;
  at: string;
};

export function raiseProblem(p: {
  key: string;
  label: string;
  reason: string;
  linkHref?: string;
  linkLabel?: string;
  at?: string;
}): void {
  getDb()
    .prepare(
      `INSERT INTO assistant_problems (key, label, reason, link_href, link_label, at)
       VALUES (@key, @label, @reason, @href, @hrefLabel, @at)
       ON CONFLICT(key) DO UPDATE SET label = excluded.label, reason = excluded.reason,
         link_href = excluded.link_href, link_label = excluded.link_label, at = excluded.at`,
    )
    .run({
      key: p.key,
      label: p.label,
      reason: p.reason,
      href: p.linkHref ?? null,
      hrefLabel: p.linkLabel ?? null,
      at: p.at ?? nowEastern(),
    });
}

export const hasProblem = (key: string): boolean => !!getDb().prepare("SELECT 1 FROM assistant_problems WHERE key = ?").get(key);

export function clearProblem(key: string): void {
  getDb().prepare("DELETE FROM assistant_problems WHERE key = ?").run(key);
}

export function clearProblemsWithPrefix(prefix: string): void {
  getDb().prepare("DELETE FROM assistant_problems WHERE substr(key, 1, ?) = ?").run(prefix.length, prefix);
}

export function listAssistantProblems(): AssistantProblem[] {
  return (
    getDb().prepare("SELECT * FROM assistant_problems ORDER BY at DESC, key").all() as {
      key: string;
      label: string;
      reason: string;
      link_href: string | null;
      link_label: string | null;
      at: string;
    }[]
  ).map((r) => ({
    key: r.key,
    label: r.label,
    reason: r.reason,
    linkHref: r.link_href,
    linkLabel: r.link_label,
    at: r.at,
  }));
}
