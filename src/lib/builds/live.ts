import { getDb } from "@/lib/db";
import { getSecret } from "@/lib/secrets";
import { nowEastern } from "@/lib/kanban/time";
import { clearProblem, raiseProblem } from "@/lib/assistant/problems";
import { BUILD_CONTROL_REPO, CHAIN_BRANCH, CHAIN_PATH } from "./github";
import { liveGitHub } from "./mode";
import { listProjects } from "./projects";
import { STATE_FILES, statusPath } from "./state";
import type { ChainEntry, Project } from "./types";

// Reads the tracked projects from the real GitHub with the token in the secret store (CC17 spec section 3,
// docs/guides/github_token.md), on the installed copy only. It only ever reads. What it reads is kept in
// github_files and github_commits, and the Builds screen shows that.

const API = "https://api.github.com";
export type GitHubFetch = (path: string, raw: boolean) => Promise<{ status: number; body: string }>;

const real: GitHubFetch = async (path, raw) => {
  const res = await fetch(`${API}${path}`, {
    headers: { Authorization: `Bearer ${getSecret("github_token")}`, Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    signal: AbortSignal.timeout(20_000),
  });
  return { status: res.status, body: await res.text() };
};

class GitHubDown extends Error {}

const full = (repo: string) => (repo.includes("/") ? repo : `jsbishop14-art/${repo}`);
const enc = (s: string) => s.split("/").map(encodeURIComponent).join("/");

// The build list of scripts/run_chain.py, read as text and never run: ("CC1", "cc1-foundation", "spec", "extra").
export function buildsIn(python: string): ChainEntry[] {
  const list = /^BUILDS\s*=\s*\[([\s\S]*?)^\]/m.exec(python)?.[1] ?? "";
  return [...list.matchAll(/^\s*\(\s*(["'])([\w .-]{1,60})\1\s*,\s*(["'])([\w./-]{1,100})\3/gm)].map((m) => ({ name: m[2], branch: m[4] }));
}

export async function pullProject(p: Project, get: GitHubFetch, now: Date): Promise<void> {
  const db = getDb();
  const ask = async (path: string, raw = false): Promise<string | null> => {
    let r;
    try {
      r = await get(path, raw);
    } catch {
      throw new GitHubDown("GitHub did not answer.");
    }
    if (r.status === 404 || r.status === 409) return null; // not there, or an empty repo
    if (r.status === 401) throw new GitHubDown("GitHub turned down the token.");
    if (r.status !== 200) throw new GitHubDown(`GitHub answered with an error (${r.status}).`);
    return r.body;
  };
  const repo = full(p.repo);
  if ((await ask(`/repos/${enc(repo)}`)) === null) throw new GitHubDown(`The token cannot see ${p.name}'s repo, or its name is wrong.`);
  const file = async (branch: string, path: string, change: (s: string) => string = (s) => s) => {
    const body = await ask(`/repos/${enc(repo)}/contents/${enc(path)}?ref=${encodeURIComponent(branch)}`, true);
    return body === null ? null : change(body);
  };
  const save = (branch: string, path: string, content: string | null) => {
    if (content === null) db.prepare("DELETE FROM github_files WHERE repo = ? AND branch = ? AND path = ?").run(p.repo, branch, path);
    else db.prepare("INSERT INTO github_files (repo, branch, path, content, updated_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(repo, branch, path) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at").run(p.repo, branch, path, content, nowEastern(now));
  };
  // The newest page each time; every page the first time, so old merges are known too.
  const commits = async (branch: string, pages: number) => {
    const known = !!db.prepare("SELECT 1 FROM github_commits WHERE repo = ? AND branch = ?").get(p.repo, branch);
    for (let page = 1; page <= (known ? 1 : pages); page++) {
      const body = await ask(`/repos/${enc(repo)}/commits?sha=${encodeURIComponent(branch)}&per_page=100&page=${page}`);
      if (body === null) {
        db.prepare("DELETE FROM github_commits WHERE repo = ? AND branch = ?").run(p.repo, branch);
        db.prepare("DELETE FROM github_files WHERE repo = ? AND branch = ?").run(p.repo, branch);
        return false;
      }
      const list = JSON.parse(body) as { sha: string; commit: { message: string; author?: { name?: string }; committer?: { date?: string } } }[];
      const add = db.prepare("INSERT INTO github_commits (repo, branch, sha, message, author, committed_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(repo, branch, sha) DO NOTHING");
      for (const c of list) add.run(p.repo, branch, c.sha, c.commit.message.split("\n")[0].slice(0, 300), c.commit.author?.name ?? "", nowEastern(new Date(c.commit.committer?.date ?? now)));
      if (list.length < 100) break;
    }
    return true;
  };
  const working = p.branch ?? "main";
  await commits(working, 10);
  if (p.repo === BUILD_CONTROL_REPO) {
    for (const f of ["budget.json", "usage.jsonl"]) save(working, f, await file(working, f));
    return;
  }
  for (const f of STATE_FILES) save(working, f, await file(working, f));
  await commits(CHAIN_BRANCH, 1);
  const chain = await file(CHAIN_BRANCH, "scripts/run_chain.py", (s) => JSON.stringify(buildsIn(s)));
  save(CHAIN_BRANCH, CHAIN_PATH, chain);
  const landed = (db.prepare("SELECT message FROM github_commits WHERE repo = ? AND branch = ? AND message LIKE '[Merge]%'").all(p.repo, working) as { message: string }[]).map((r) => r.message);
  const left = (JSON.parse(chain ?? "[]") as ChainEntry[]).filter((e) => !landed.some((m) => m.startsWith(`[Merge] ${e.name} (`)));
  for (const e of left.slice(0, 3)) if (await commits(e.branch, 1)) save(e.branch, statusPath(e.name), await file(e.branch, statusPath(e.name)));
}

const PROBLEM = "builds:github";
// The repos that were read. An empty set when this is not the installed copy with live GitHub.
export async function pullGitHub(now: Date = new Date(), get: GitHubFetch = real): Promise<Set<string>> {
  const read = new Set<string>();
  if (!liveGitHub() || !getSecret("github_token")) return read;
  const failed: string[] = [];
  for (const p of [...listProjects(), { name: "Build budget", repo: BUILD_CONTROL_REPO }]) {
    try {
      await pullProject(p, get, now);
      read.add(p.repo);
    } catch (e) {
      if (!(e instanceof GitHubDown || e instanceof SyntaxError)) throw e;
      if (p.repo !== BUILD_CONTROL_REPO) failed.push(`${p.name}: ${e instanceof GitHubDown ? e.message : "GitHub's answer could not be read."}`);
    }
  }
  if (failed.length) raiseProblem({ key: PROBLEM, label: "Software builds", reason: `Not everything could be read from GitHub, so the Builds screen may be behind. ${failed.join(" ")}`, linkHref: "/settings", linkLabel: "Open Settings", at: nowEastern(now) });
  else clearProblem(PROBLEM);
  return read;
}
