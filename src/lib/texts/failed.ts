import { raiseProblem } from "@/lib/assistant/problems";
import { ScriptError } from "./script";

// Tells Josh in plain words why reading stopped. Everything already kept stays as it was, and the
// next look continues from the same place.
export function readingFailed(key: string, what: string, e: unknown): void {
  if (!(e instanceof ScriptError)) throw e;
  if (e.kind === "busy" || e.kind === "not_installed") return;
  const reason = {
    no_access: `macOS does not let Command Center read ${what}. Settings, Assistant, Texts and calls has the step to allow it.`,
    missing: `${what} was not found on this Mac. Settings, Assistant, Texts and calls has the step to fix it.`,
    changed: `macOS changed how ${what} is stored (${e.detail}), so reading is stopped. Nothing is lost. It needs a Command Center update.`,
    failed: `${what} could not be read. It is tried again every 30 seconds.`,
  }[e.kind];
  raiseProblem({ key, label: "Texts and calls", reason: reason.replace(/^(?!macOS)./, (c) => c.toUpperCase()), linkHref: "/settings#texts", linkLabel: "Open Settings" });
}
