/**
 * `flaiwheel status` (SPEC §11): every issue with its policy and state, or one issue's goal graph in graph
 * order with each goal's state and what it rests on, the reason for each run, and what waits for the owner.
 */
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  branchValue,
  goalStates,
  openEscalation,
  openFindings,
  readHistory,
  reworkCount,
  runPhase,
  type GoalState,
  type History,
} from "../kernel/index.ts";
import { readJournal } from "../journal/index.ts";
import type { Entry, EntryOf, FlatGraph } from "../schema/index.ts";
import { deliveredOf, DOORS, OBSERVATIONS } from "../vocab/index.ts";
import { knownIssues, type Runtime } from "./repo.ts";
import { pinDiffLine } from "./migrate.ts";
import { openNotesAt, versionsText, withOpenNotes } from "./summary.ts";
import { notesText, openQuestion, ownerApproveWaits } from "./waiting.ts";

export function renderIssues(rt: Runtime): string {
  const rows = knownIssues(rt.paths).map((s) => {
    const h = readHistory(readJournal(rt.paths, s));
    return [s, h.pinned?.policy ?? "?", h.closed ? `closed ${h.closed.data.reason}` : "open"];
  });
  if (rows.length === 0) return "no issues";
  const w0 = Math.max(...rows.map((r) => r[0]!.length)) + 2;
  const w1 = Math.max(...rows.map((r) => r[1]!.length)) + 2;
  return rows.map((r) => `${r[0]!.padEnd(w0)}${r[1]!.padEnd(w1)}${r[2]}`).join("\n");
}

/**
 * What a blocked goal waits for, in words: the goals it `needs` that don't hold, else what it is `on:`
 * (`needs pr`, `on code`), else what has no id yet.
 */
export function blockedText(s: GoalState): string {
  const needs = s.blockedBy.filter((t) => s.goal.needs.includes(t));
  if (needs.length > 0) return `needs ${needs.join(", ")}`;
  const on = s.blockedBy.filter((t) => s.goal.on.includes(t));
  if (on.length > 0) return `on ${on.join(", ")}`;
  return `waits for ${s.blockedBy.join(", ")}`;
}

function entryAt(entries: readonly Entry[], seq: number): Entry | undefined {
  return entries[seq - 1];
}

/** The `by:` name a run started with (SPEC §3). */
function executorOf(h: History, run: string): string | undefined {
  return h.runById.get(run)?.executor;
}

function heldText(rt: Runtime, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState): string {
  const g = s.goal;
  const e = s.held ? entryAt(entries, s.held.seq) : undefined;
  switch (g.keyword) {
    case "by": {
      const ev = e?.kind === "evidence" ? (e as EntryOf<"evidence">) : undefined;
      const run = ev?.data.run ?? "?";
      const mod = deliveredOf(g)[0];
      // the summary's `diff D1, 0 open findings` is a row's `D1 · 0 open findings` (GOLDENS 1)
      let what = ev && mod ? withOpenNotes(mod.evidenceText(ev.data), openNotesAt(entries, ev.seq)).replace(/^diff (\S+), /, "$1 · ") : "ok";
      // the code as the branch has it now, when a door moved it since the run (GOLDENS 11: a clean base merge)
      const branch = g.delivers?.commits ? branchValue(h) : undefined;
      if (ev?.data.ok && branch && branch.tree !== ev.data.version.tree) what = `${branch.diff ?? "?"} ${branch.tree} (branch updated)`;
      // a rework run says so (SPEC §10.2: `· rework 1 of 2`); a crash retry or a run a rejection sent does not
      const rework = h.runById.get(run)?.rework ? ` · ${reworkText(h, graph)}` : "";
      return `${executorOf(h, run) ?? g.target} ${run} · ${what}${rework}`;
    }
    case "check":
      return `${g.target} at ${Object.values(s.versions)[0] ?? "?"}`;
    case "approve":
      return `owner${Object.keys(s.versions).length > 0 ? ` · ${versionsText(entries, graph, g.name, s.versions)}` : ""}`;
    case "door": {
      const fin = e?.kind === "door.finished" ? (e as EntryOf<"door.finished">) : undefined;
      const result = (fin?.data.result ?? {}) as Record<string, unknown> & { summary?: string };
      const text = DOORS[g.target]?.describe?.({
        result,
        versions: fin?.data.versions,
        base: () => rt.config.base,
        prDraft: (n) => rt.forge.read(n)?.draft,
      });
      return text ?? result.summary ?? "done";
    }
    case "observe": {
      const o = OBSERVATIONS[g.target]!;
      const v = h.observed.get(o.watch)?.at(-1);
      return v ? o.describe(v.data.key, v.data.value) : "observed";
    }
  }
}

/** `rework N of L` (`rework N` without a limit). */
function reworkText(h: History, graph: FlatGraph): string {
  const limit = graph.limits.rework;
  return `rework ${reworkCount(h)}${limit !== undefined ? ` of ${limit}` : ""}`;
}

/**
 * A failed goal: who produced the failure and at what, as `heldText` says it for a held goal, then what failed
 * (`reviewer issue-1-r5 · D2 · F1 open (blocking)`, `tests at T2 · tests failed (exit 1)`).
 */
function failedText(entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState): string {
  const f = s.failure;
  if (!f) return "failed";
  const g = s.goal;
  const e = entryAt(entries, f.held.seq);
  const ev = e?.kind === "evidence" ? (e as EntryOf<"evidence">) : undefined;
  const parts: string[] = [];
  let what = f.held.text;
  switch (g.keyword) {
    case "by": {
      const run = ev?.data.run ?? "?";
      parts.push(`${executorOf(h, run) ?? g.target} ${run}`);
      // a review: the diff it read, and its open findings are blocking ones (GOLDENS 4)
      if (g.delivers?.findings && ev) {
        if (typeof ev.data.detail.diff === "string") parts.push(ev.data.detail.diff);
        if (/ open$/.test(what)) what = `${what} (blocking)`;
      }
      break;
    }
    case "check":
      parts.push(`${g.target} at ${Object.values(f.held.versions)[0] ?? "?"}`);
      break;
    case "approve":
      parts.push(`owner${Object.keys(f.held.versions).length > 0 ? ` · ${versionsText(entries, graph, g.name, f.held.versions)}` : ""}`);
      what = f.held.rejected ? `rejected (${JSON.stringify(f.held.text)})` : f.held.text;
      break;
    case "door":
      parts.push(g.target);
      break;
    case "observe":
      break;
  }
  if (what && what !== parts.at(-1)) parts.push(what);
  return parts.join(" · ") || "failed";
}

/**
 * Whether the issue has gone round again (a rework, a retry after a crash, a rejection): from then on the
 * header shows the rework count, so a crash or a rejection visibly didn't count (GOLDENS 5 and 14). An issue
 * that never went round shows none (GOLDENS 1's status).
 */
function wentRound(h: History): boolean {
  return h.runs.some((r) => !r.reason.startsWith("due"));
}

/** One goal's state and what it rests on, as `status` shows it after the name. */
export function goalDetail(rt: Runtime, issue: string, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState): string {
  const name = s.goal.name;
  switch (s.state) {
    case "holds":
      return `✓ ${heldText(rt, entries, h, graph, s)}`;
    case "off":
      return "– off";
    case "blocked":
      return `○ ${blockedText(s)}`;
    case "due":
      return `○ due${s.dueReason ? `: ${s.dueReason}` : ""}`;
    case "failed": {
      const rework = s.failure?.counted ? ` · ${reworkText(h, graph)}` : "";
      return `✗ ${failedText(entries, h, graph, s)}${rework}`;
    }
    case "producing": {
      const p = s.producing!;
      switch (p.kind) {
        case "run":
          return `▶ ${p.run.executor ?? s.goal.target} ${p.run.run} ${runPhase(p.run) === "live" ? "running" : "planned"}: ${p.run.reason}`;
        case "question":
          return `⏸ ${p.run.run} asked a question -> flaiwheel answer ${issue} <text>`;
        case "door":
          return `▶ door ${p.key} requested`;
        case "wait": {
          const w = h.waiting.get(name)?.at(-1);
          const v = w && Object.keys(w.data.versions).length > 0 ? ` · ${versionsText(entries, graph, name, w.data.versions)}` : "";
          return p.who === "owner" ? `⏸ waiting for you${v} -> flaiwheel approve ${issue} ${name}` : `⏸ waiting for the world${v}`;
        }
      }
    }
  }
}

/**
 * One issue's goal graph. `forAgent`: the view a run gets (`flaiwheel status` from a run, the brief): no
 * `-> flaiwheel approve …` hints, which are owner commands it is refused, and no pin-differs line, which reads the
 * current files rather than the journal.
 */
export function renderStatus(rt: Runtime, issue: string, opts: { forAgent?: boolean } = {}): string {
  const entries = readJournal(rt.paths, issue);
  const h = readHistory(entries);
  const graph = h.pinned;
  if (!graph || !h.started) throw new Error(`no issue ${issue}`);
  const rework = wentRound(h) ? `  ${reworkText(h, graph)}` : "";
  const out = [`${graph.policy} ${issue}  ${JSON.stringify(h.started.data.title)}${rework}${h.closed ? `  closed ${h.closed.data.reason}` : ""}`];
  const differs = h.closed || opts.forAgent ? undefined : pinDiffLine(rt, issue, graph);
  if (differs) out.push(`  ${differs}`);
  out.push("");
  const w = Math.max(16, ...graph.goals.map((g) => g.name.length + 2));
  const states = goalStates(entries, graph);
  for (const [name, s] of states) out.push(`  ${name.padEnd(w)}${goalDetail(rt, issue, entries, h, graph, s)}`);
  const notes = ownerApproveWaits(states) ? openFindings(h).filter((f) => !f.data.blocking).map((f) => f.data.fid) : [];
  if (notes.length > 0) out.push(`  ${"notes".padEnd(w)}${notesText(notes)} (${notes.join(", ")}): read ${findingsPath(rt, h) ?? `flaiwheel journal ${issue}`}`);
  const esc = openEscalation(h);
  if (esc) {
    const reason = esc.data.reason.split(": ")[0];
    out.push(`  ${"escalation".padEnd(w)}⏸ waiting for you: ${reason} -> flaiwheel approve|reject ${issue} escalation`);
  }
  const q = openQuestion(h);
  if (q) out.push(`  ${"question".padEnd(w)}⏸ ${q.run} asks ${JSON.stringify(q.question)} -> flaiwheel answer ${issue} <text>`);
  return (opts.forAgent ? out.map((l) => l.replace(/ -> flaiwheel .*$/, "")) : out).join("\n");
}

/** The newest run's `findings.md`, where the open findings are listed with their titles; none if no run got one. */
function findingsPath(rt: Runtime, h: History): string | undefined {
  for (const r of [...h.runs].reverse()) {
    const p = join(rt.paths.run(r.run).inputs, "findings.md");
    if (existsSync(p)) return p;
  }
  return undefined;
}

/** `status <issue> --json`: the issue and its goals with state, versions, blockers and why each is due. */
export function statusJson(rt: Runtime, issue: string): unknown {
  const entries = readJournal(rt.paths, issue);
  const h = readHistory(entries);
  if (!h.pinned) throw new Error(`no issue ${issue}`);
  const goals = [...goalStates(entries, h.pinned).values()].map((s) => ({
    goal: s.goal.name,
    state: s.state,
    versions: s.versions,
    blockedBy: s.blockedBy,
    ...(s.dueReason ? { dueReason: s.dueReason } : {}),
  }));
  return { issue, policy: h.pinned.policy, title: h.started?.data.title ?? null, closed: h.closed?.data.reason ?? null, goals };
}

/** One issue's goal graph as `status <issue>` prints it, full ids (the name plan §4 gives `renderStatus` for inputs). */
export const renderIssueStatus = renderStatus;
