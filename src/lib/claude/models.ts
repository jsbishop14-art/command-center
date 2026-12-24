import { getSetting, setSetting } from "@/lib/kanban/state";
import { SettingError } from "@/lib/assistant/settings";

// Which model does which kind of work (CC13 spec section 3: the smallest that does the job). The
// short names `haiku` and `sonnet` always mean the current one, so a new release needs no change
// here. Both are settings; a full model name also works.

export type ModelJob = "sorting" | "drafting";
export const DEFAULT_MODEL: Record<ModelJob, string> = { sorting: "haiku", drafting: "sonnet" };
const NAME = /^[a-z][a-z0-9.-]{1,60}$/;

export function modelFor(job: ModelJob): string {
  const v = getSetting(`claude_model_${job}`);
  return v && NAME.test(v) ? v : DEFAULT_MODEL[job];
}

export function setModel(job: ModelJob, raw: string): string {
  const v = raw.trim().toLowerCase();
  if (v !== "" && !NAME.test(v)) throw new SettingError("Enter a model name such as haiku or sonnet.");
  setSetting(`claude_model_${job}`, v);
  return modelFor(job);
}
