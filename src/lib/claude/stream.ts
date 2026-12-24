import { easternStamp } from "@/lib/kanban/time";

// Reads what one run of the Claude command line printed (--output-format stream-json --verbose: one
// JSON message per line). Two messages matter: `result`, with the reply and the token counts, and
// `rate_limit_event`, with the plan's weekly window. A field that is missing or not in its documented
// form is null ("not read"), never zero and never a guess (CC13 spec section 3).

export type TokenCounts = {
  input: number | null;
  output: number | null;
  cacheCreation: number | null;
  cacheRead: number | null;
  total: number | null; // null unless all four were read
};

export const NO_TOKENS: TokenCounts = { input: null, output: null, cacheCreation: null, cacheRead: null, total: null };

export type PlanReading = { pct: number | null; resetsAt: string | null };

export type RunOutput = {
  reply: unknown; // undefined when there was none
  isError: boolean;
  sawResult: boolean;
  tokens: TokenCounts;
  plan: PlanReading | null; // null when the run said nothing about the weekly window
};

const count = (v: unknown): number | null => (typeof v === "number" && Number.isInteger(v) && v >= 0 ? v : null);

function readTokens(usage: unknown): TokenCounts {
  const u = (usage ?? {}) as Record<string, unknown>;
  const parts = {
    input: count(u.input_tokens),
    output: count(u.output_tokens),
    cacheCreation: count(u.cache_creation_input_tokens),
    cacheRead: count(u.cache_read_input_tokens),
  };
  const all = Object.values(parts);
  const total = all.some((n) => n === null) ? null : all.reduce<number>((s, n) => s + (n as number), 0);
  return { ...parts, total };
}

// The weekly window only ("seven_day"); the 5-hour window and per-model windows are not the plan's
// weekly figure. `utilization` is documented as a fraction from 0 to 1. Any other value is not read,
// because the unit would then be a guess.
function readPlan(info: unknown): PlanReading | null {
  const i = (info ?? {}) as Record<string, unknown>;
  if ((i.rateLimitType ?? i.rate_limit_type) !== "seven_day") return null;
  const u = i.utilization;
  const pct = typeof u === "number" && u >= 0 && u <= 1 ? Math.round(u * 1000) / 10 : null;
  const r = i.resetsAt ?? i.resets_at;
  const resetsAt = typeof r === "number" && r > 1e9 && r < 1e11 ? easternStamp(new Date(r * 1000)) : null;
  return { pct, resetsAt };
}

export function readStream(stdout: string): RunOutput {
  const out: RunOutput = { reply: undefined, isError: false, sawResult: false, tokens: NO_TOKENS, plan: null };
  for (const line of stdout.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue; // a cut-off line; what it held stays "not read"
    }
    if (m.type === "rate_limit_event") {
      out.plan = readPlan(m.rate_limit_info) ?? out.plan;
    } else if (m.type === "result") {
      out.sawResult = true;
      // "Gave up making the reply fit the shape" is an unusable reply, which is asked for once more.
      const misfit = m.subtype === "error_max_structured_output_retries";
      out.isError = !misfit && (m.is_error === true || m.subtype !== "success");
      out.tokens = readTokens(m.usage);
      if (misfit) out.reply = undefined;
      else if (m.structured_output !== undefined && m.structured_output !== null) {
        out.reply = m.structured_output;
      } else if (typeof m.result === "string") {
        // The checked reply is normally in structured_output. Plain JSON text is accepted too; it
        // still has to pass the app's own schema check.
        try {
          out.reply = JSON.parse(m.result);
        } catch {
          out.reply = undefined;
        }
      }
    }
  }
  return out;
}
