"use client";

import { useState } from "react";
import { useFormState, useFormStatus } from "react-dom";
import {
  saveBuildProjectsAction,
  saveBuildBudgetAction,
} from "@/app/(app)/settings/builds-actions";
import { Row, SaveForm, type SaveState } from "@/components/settings/parts";
import type { Project } from "@/lib/builds/types";

// Settings → Software builds (handoff §7.1): the tracked projects (name, repo, branch), a local setting.

function SaveButton({ label, testid }: { label: string; testid: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" className="btn accent" data-testid={testid} disabled={pending}>
      {pending ? "Saving…" : label}
    </button>
  );
}

export default function BuildsSettingsPanel({
  projects,
}: {
  projects: Project[];
}) {
  const [rows, setRows] = useState<Project[]>(projects.length ? projects : [{ name: "", repo: "" }]);
  const [, saveProjects] = useFormState(saveBuildProjectsAction, { ok: false });
  const [changed, setChanged] = useState(false);

  return (
    <div className="builds-settings">
      <form action={saveProjects} onChange={() => setChanged(true)} onSubmit={() => setChanged(false)}>
        <div className="builds-proj-rows">
          {rows.map((r, i) => (
            <div key={i} className="builds-proj-row">
              <input
                name="name"
                placeholder="Project name"
                defaultValue={r.name}
                data-testid={`proj-name-${i}`}
                onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
              />
              <input
                name="repo"
                placeholder="owner/repo"
                defaultValue={r.repo}
                data-testid={`proj-repo-${i}`}
                onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, repo: e.target.value } : x)))}
              />
              <input
                name="branch"
                placeholder="main"
                aria-label="Main working branch"
                defaultValue={r.branch ?? ""}
                data-testid={`proj-branch-${i}`}
                onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, branch: e.target.value } : x)))}
              />
              <select
                name="watch"
                aria-label="When it goes quiet"
                value={r.watch === false ? "no" : "yes"}
                data-testid={`proj-watch-${i}`}
                onChange={(e) => setRows((rs) => rs.map((x, j) => (j === i ? { ...x, watch: e.target.value === "no" ? false : undefined } : x)))}
              >
                <option value="yes">Tell me when quiet</option>
                <option value="no">Never tell me</option>
              </select>
              <button
                type="button"
                className="btn ghost"
                data-testid={`proj-remove-${i}`}
                onClick={() => { setChanged(true); setRows((rs) => (rs.length > 1 ? rs.filter((_, j) => j !== i) : rs)); }}
                aria-label="Remove project"
              >
                ✕
              </button>
            </div>
          ))}
        </div>
        <div className="builds-settings-actions">
          <button type="button" className="btn ghost" data-testid="proj-add" onClick={() => setRows((rs) => [...rs, { name: "", repo: "" }])}>
            Add project
          </button>
          {changed ? <SaveButton label="Save projects" testid="proj-save" /> : null}
        </div>
      </form>
    </div>
  );
}

// The weekly build budget. It is written to build-control/budget.json.
export function BudgetForm({ limit, warnPct }: { limit: number | null; warnPct: number }) {
  return (
    <SaveForm action={saveBuildBudgetAction as (p: never, f: FormData) => Promise<SaveState>} save="Save budget" saveId="budget-save" savedId="budget-saved">
      <Row label="Weekly limit" htmlFor="budget-limit"><input id="budget-limit" name="weekly_limit_tokens" defaultValue={limit ?? ""} placeholder="e.g. 40000000" data-testid="budget-limit" /> tokens</Row>
      <Row label="Warn at" htmlFor="budget-warn"><input id="budget-warn" name="warn_pct" className="short" defaultValue={warnPct} data-testid="budget-warn-pct" /> %</Row>
    </SaveForm>
  );
}
