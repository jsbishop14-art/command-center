import { liveAI } from "./mode";
import { askClaude } from "@/lib/claude/run";
import { modelFor } from "@/lib/claude/models";
import type { JsonSchema } from "@/lib/claude/schema";
import type { Board } from "@/lib/kanban/types";

// What Sync asks Claude. Each item's question, reply shape and check are here; the one module that
// starts Claude is src/lib/claude/run.ts (CC13 spec section 3). The default everywhere is the stub,
// which stands in for Claude with deterministic output and a made-up token count, so tests and build
// sessions make no Claude call. Made-up counts never reach the token meters: those read real runs.
//
// The engine gathers the inputs and decides whether there is anything new BEFORE calling here, so an
// item with nothing new is skipped without a Claude call (handoff §5.1). This module makes no
// database or file changes; the engine applies the decisions through the action layer.

// tokens is null when a real run did not report them: shown as "not read", never zero.
export type Usage = { tokens: number | null; model: string };

const BOARD_LIST: JsonSchema = { type: "array", items: { type: "string", enum: ["josh", "christine", "bishops"] }, maxItems: 3 };
const DATE: JsonSchema = { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" };

// Every reply is an object holding one list, because the reply shape must be an object.
function listOf(item: JsonSchema, max: number): JsonSchema {
  return {
    type: "object",
    properties: { decisions: { type: "array", items: item, maxItems: max } },
    required: ["decisions"],
    additionalProperties: false,
  };
}

// Each id must be one we sent, and none may come back twice.
function idsOk(got: string[], sent: string[]): string | null {
  if (new Set(got).size !== got.length) return "the same item came back twice";
  return got.every((id) => sent.includes(id)) ? null : "an item that was not sent came back";
}

// ---- Sort Inbox notes (handoff §5.1 item 1) ----------------------------------------------------
// Suggest a project and boards for each pending note that has no suggestion, from board.yaml, deals,
// the Contacts list and EZ Binder customers. Nothing files; the suggestion waits in the Inbox.

export type InboxNote = { id: string; text: string };
export type InboxContext = { projects: string[]; christineHints: string[] };
export type InboxDecision = { noteId: string; project: string | null; boards: Board[] };

export async function sortInbox(
  notes: InboxNote[],
  ctx: InboxContext,
): Promise<{ decisions: InboxDecision[]; usage: Usage }> {
  if (liveAI()) {
    const a = await askClaude<{ decisions: InboxDecision[] }>({
      feature: "sync_inbox",
      startedBy: "sync",
      job: "sorting",
      instructions:
        "For each note, suggest which project it belongs to and whose boards it should be on. Return one decision per " +
        "note. project must be copied exactly from the projects list, or null when none fits. boards: josh for work and " +
        "his own things; add christine for household, family or anything about the people in christineHints; bishops is " +
        "the shared family board.",
      input: { notes, projects: ctx.projects, christineHints: ctx.christineHints },
      schema: listOf(
        {
          type: "object",
          properties: { noteId: { type: "string" }, project: { type: ["string", "null"] }, boards: BOARD_LIST },
          required: ["noteId", "project", "boards"],
          additionalProperties: false,
        },
        notes.length,
      ),
      check: ({ decisions }) =>
        idsOk(decisions.map((d) => d.noteId), notes.map((n) => n.id)) ??
        (decisions.some((d) => d.project !== null && !ctx.projects.includes(d.project)) ? "a project that is not on the list" : null) ??
        (decisions.some((d) => d.boards.length === 0) ? "a note with no board" : null),
    });
    return { decisions: a.value.decisions, usage: { tokens: a.tokens, model: a.model } };
  }
  const model = modelFor("sorting");
  const decisions = notes.map((n) => stubInboxDecision(n, ctx));
  return { decisions, usage: { tokens: 1200 + 350 * notes.length, model } };
}

function stubInboxDecision(note: InboxNote, ctx: InboxContext): InboxDecision {
  const text = note.text.toLowerCase();
  // Project: the first candidate whose first word appears in the note text.
  let project: string | null = null;
  for (const p of ctx.projects) {
    const word = p.toLowerCase().split(/\s+/)[0];
    if (word && word.length >= 3 && text.includes(word)) {
      project = p;
      break;
    }
  }
  // Boards: add Christine (and the shared Bishops board) when the note reads personal/household.
  const personal =
    /\b(bishop|christine|home|house|personal|family|kid|school|vacation)\b/.test(text) ||
    ctx.christineHints.some((h) => h && text.includes(h.toLowerCase()));
  const boards = (personal ? ["josh", "christine"] : ["josh"]) as Board[];
  return { noteId: note.id, project, boards };
}

// ---- Kanban updates (handoff §5.1 item 2) ------------------------------------------------------
// Add or move cards from new notes, emails and EZ Binder changes since the last Sync. Applied
// directly, within the Claude limits (handoff §4.7 rule 8): never into done/discarded, never a
// board change, bodies append-only. The stub adds a card for each new EZ Binder job.

export type KanbanCandidate = {
  source: "ezbinder";
  sourceRef: string;
  title: string;
  boards: Board[];
  project: string;
  detail: string;
};
export type KanbanDecision = {
  op: "add";
  title: string;
  stage: string;
  boards: Board[];
  project: string;
  source: string;
  sourceRef: string;
  notes: string;
};

export async function kanbanUpdates(
  candidates: KanbanCandidate[],
): Promise<{ decisions: KanbanDecision[]; usage: Usage }> {
  if (liveAI()) {
    type Reply = { decisions: { sourceRef: string; title: string; stage: string; notes: string }[] };
    const a = await askClaude<Reply>({
      feature: "sync_kanban",
      startedBy: "sync",
      job: "drafting",
      instructions:
        "Each candidate is a construction job with no card on the kanban board yet. For each one worth a card, return a " +
        "short clear title, the stage it belongs in, and notes of one to three sentences using only the facts given. " +
        "Copy sourceRef exactly.",
      input: { candidates },
      schema: listOf(
        {
          type: "object",
          properties: {
            sourceRef: { type: "string" },
            title: { type: "string", maxLength: 200, pattern: "\\S" },
            stage: { type: "string", enum: ["inbox", "next", "in_progress", "waiting_on"] }, // §4.7 rule 8: never done or discarded
            notes: { type: "string", maxLength: 2000 },
          },
          required: ["sourceRef", "title", "stage", "notes"],
          additionalProperties: false,
        },
        candidates.length,
      ),
      check: ({ decisions }) => idsOk(decisions.map((d) => d.sourceRef), candidates.map((c) => c.sourceRef)),
    });
    // Boards, project and source stay as code found them; Claude cannot change them.
    const decisions = a.value.decisions.map((d): KanbanDecision => {
      const c = candidates.find((x) => x.sourceRef === d.sourceRef)!;
      return { op: "add", title: d.title, stage: d.stage, boards: c.boards, project: c.project, source: c.source, sourceRef: c.sourceRef, notes: d.notes };
    });
    return { decisions, usage: { tokens: a.tokens, model: a.model } };
  }
  const model = modelFor("drafting");
  const decisions: KanbanDecision[] = candidates.map((c) => ({
    op: "add",
    title: c.title,
    stage: "next", // not done/discarded — within §4.7 rule 8
    boards: c.boards,
    project: c.project,
    source: c.source,
    sourceRef: c.sourceRef,
    notes: c.detail,
  }));
  return { decisions, usage: { tokens: 2000 + 600 * candidates.length, model } };
}

// ---- Schedule proposals (handoff §5.1 item 3, §2.2) --------------------------------------------
// Propose schedule moves from EZ Binder data. Each is sent as a proposal under X-EZB-Actor claude
// and changes nothing in EZ Binder until Josh confirms. The stub shifts the candidate task forward.

export type ScheduleCandidate = {
  jobId: string;
  jobName: string;
  taskId: string;
  taskName: string;
  startsOn: string;
  endsOn: string;
};
export type ScheduleDecision = {
  jobId: string;
  taskId: string;
  fromStart: string;
  fromEnd: string;
  toStart: string;
  toEnd: string;
  note: string;
};

// 2026-02-31 has the right form but is not a day.
function realDate(d: string): boolean {
  const t = new Date(`${d}T12:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d;
}

export async function scheduleProposals(
  candidates: ScheduleCandidate[],
  shift: (date: string, days: number) => string,
): Promise<{ decisions: ScheduleDecision[]; usage: Usage }> {
  if (liveAI()) {
    type Reply = { decisions: { taskId: string; toStart: string; toEnd: string; note: string }[] };
    const a = await askClaude<Reply>({
      feature: "sync_schedule",
      startedBy: "sync",
      job: "sorting",
      instructions:
        "Each candidate is the next task on a construction job. Return a decision only for a task whose dates should " +
        "move, with the new first and last day and one sentence saying why. Keep the task the same length unless the " +
        "facts say otherwise. Return an empty list when nothing should move.",
      input: { candidates },
      schema: listOf(
        {
          type: "object",
          properties: { taskId: { type: "string" }, toStart: DATE, toEnd: DATE, note: { type: "string", maxLength: 500 } },
          required: ["taskId", "toStart", "toEnd", "note"],
          additionalProperties: false,
        },
        candidates.length,
      ),
      check: ({ decisions }) =>
        idsOk(decisions.map((d) => d.taskId), candidates.map((c) => c.taskId)) ??
        (decisions.some((d) => !realDate(d.toStart) || !realDate(d.toEnd) || d.toEnd < d.toStart) ? "dates that do not work" : null),
    });
    const decisions = a.value.decisions.map((d): ScheduleDecision => {
      const c = candidates.find((x) => x.taskId === d.taskId)!;
      return { jobId: c.jobId, taskId: c.taskId, fromStart: c.startsOn, fromEnd: c.endsOn, toStart: d.toStart, toEnd: d.toEnd, note: d.note };
    });
    return { decisions, usage: { tokens: a.tokens, model: a.model } };
  }
  const model = modelFor("sorting");
  const days = 2;
  const decisions: ScheduleDecision[] = candidates.map((c) => ({
    jobId: c.jobId,
    taskId: c.taskId,
    fromStart: c.startsOn,
    fromEnd: c.endsOn,
    toStart: shift(c.startsOn, days),
    toEnd: shift(c.endsOn, days),
    note: `Re-sequence "${c.taskName}" on ${c.jobName} by ${days} day(s) to open the crew's week.`,
  }));
  return { decisions, usage: { tokens: 900 + 400 * candidates.length, model } };
}
