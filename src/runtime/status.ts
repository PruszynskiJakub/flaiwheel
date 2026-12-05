/**
 * `flaiwheel status` (SPEC §11): every subject with its policy and state, or one subject's goal graph in graph
 * order with each goal's state and what it rests on, the reason for each run, and what waits for the owner.
 */
import { LocalForge } from "../adapters/forge-local.ts";
import {
  branchValue,
  goalStates,
  openEscalation,
  readHistory,
  reworkCount,
  runPhase,
  type GoalState,
  type History,
} from "../kernel/index.ts";
import { readJournal } from "../journal/index.ts";
import { capabilityOf, type Entry, type EntryOf, type FlatGraph } from "../schema/index.ts";
import { OBSERVATIONS } from "../vocab/index.ts";
import { knownSubjects, subjectBase, type Runtime } from "./repo.ts";
import { pinDiffLine } from "./migrate.ts";
import { versionsText } from "./summary.ts";
import { openQuestion } from "./waiting.ts";

export function renderSubjects(rt: Runtime): string {
  const rows = knownSubjects(rt.paths).map((s) => {
    const h = readHistory(readJournal(rt.paths, s));
    return [s, h.pinned?.policy ?? "?", h.closed ? `closed ${h.closed.data.reason}` : "open"];
  });
  if (rows.length === 0) return "no subjects";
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

function heldText(rt: Runtime, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState): string {
  const g = s.goal;
  const e = s.held ? entryAt(entries, s.held.seq) : undefined;
  switch (g.producer.kind) {
    case "by": {
      const ev = e?.kind === "evidence" ? (e as EntryOf<"evidence">) : undefined;
      const run = ev?.data.run ?? "?";
      const cap = capabilityOf(g.producer.name);
      if (cap === "writer") return `writer ${run} · text ${ev?.data.product.text ?? "?"}`;
      if (cap === "builder") {
        const b = branchValue(h);
        const moved = b && ev?.data.product.tree && b.tree !== ev.data.product.tree ? " (branch updated)" : "";
        return `builder ${run} · ${b?.diff ?? "?"} ${b?.tree ?? "?"}${moved}`;
      }
      if (cap === "judge") {
        const open = Array.isArray(ev?.data.detail.open) ? (ev!.data.detail.open as string[]) : [];
        const diff = typeof ev?.data.detail.diff === "string" ? ev.data.detail.diff : "?";
        return `judge ${run} · ${diff} · ${open.length === 0 ? "0 open findings" : `${open.join(", ")} open`}`;
      }
      return `${cap} ${run} · ${ev?.data.product.outcome ?? "?"}`;
    }
    case "run":
      return `${g.producer.name} at ${Object.values(s.versions)[0] ?? "?"}`;
    case "approve":
      return `owner${Object.keys(s.versions).length > 0 ? ` · ${versionsText(entries, graph, g.name, s.versions)}` : ""}`;
    case "door": {
      const fin = e?.kind === "door.finished" ? (e as EntryOf<"door.finished">) : undefined;
      const result = (fin?.data.result ?? {}) as { summary?: string; pr?: number; tree?: string };
      if (g.producer.name === "open-pr" && typeof result.pr === "number") {
        const pr = new LocalForge(rt.paths.home).read(result.pr);
        return `PR #${result.pr}${pr?.draft ? " (draft)" : ""} at ${result.tree ?? "?"}`;
      }
      if (g.producer.name === "update-branch") return `contains ${subjectBase(rt.config, entries)} ${fin?.data.versions.base ?? "?"}`;
      return result.summary ?? "done";
    }
    case "observe": {
      const o = OBSERVATIONS[g.producer.name]!;
      const v = h.observed.get(o.sensor)?.at(-1);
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
 * (`judge issue-1-r5 · D2 · F1 open (blocking)`, `tests at T2 · tests failed (exit 1)`).
 */
function failedText(entries: readonly Entry[], graph: FlatGraph, s: GoalState): string {
  const f = s.failure;
  if (!f) return "failed";
  const g = s.goal;
  const e = entryAt(entries, f.held.seq);
  const ev = e?.kind === "evidence" ? (e as EntryOf<"evidence">) : undefined;
  const parts: string[] = [];
  let what = f.held.text;
  switch (g.producer.kind) {
    case "by": {
      const cap = capabilityOf(g.producer.name);
      parts.push(`${cap} ${ev?.data.run ?? "?"}`);
      if (cap === "judge") {
        const open = Array.isArray(ev?.data.detail.open) ? (ev!.data.detail.open as string[]) : [];
        if (typeof ev?.data.detail.diff === "string") parts.push(ev.data.detail.diff);
        if (open.length > 0) what = `${open.join(", ")} open (blocking)`;
      }
      break;
    }
    case "run":
      parts.push(`${g.producer.name} at ${Object.values(f.held.versions)[0] ?? "?"}`);
      break;
    case "approve":
      parts.push(`owner${Object.keys(f.held.versions).length > 0 ? ` · ${versionsText(entries, graph, g.name, f.held.versions)}` : ""}`);
      what = f.held.rejected ? `rejected (${JSON.stringify(f.held.text)})` : f.held.text;
      break;
    case "door":
      parts.push(g.producer.name);
      break;
    case "observe":
      break;
  }
  if (what && what !== parts.at(-1)) parts.push(what);
  return parts.join(" · ") || "failed";
}

/**
 * Whether the subject has gone round again (a rework, a retry after a crash, a rejection): from then on the
 * header shows the rework count, so a crash or a rejection visibly didn't count (GOLDENS 5 and 14). A subject
 * that never went round shows none (GOLDENS 1's status).
 */
function wentRound(h: History): boolean {
  return h.runs.some((r) => !r.reason.startsWith("due"));
}

/** One goal's state and what it rests on, as `status` shows it after the name. */
export function goalDetail(rt: Runtime, subject: string, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState): string {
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
      return `✗ ${failedText(entries, graph, s)}${rework}`;
    }
    case "producing": {
      const p = s.producing!;
      switch (p.kind) {
        case "run":
          return `▶ ${p.run.capability} ${p.run.run} ${runPhase(p.run) === "live" ? "running" : "planned"}: ${p.run.reason}`;
        case "question":
          return `⏸ ${p.run.run} asked a question -> flaiwheel answer ${subject} <text>`;
        case "door":
          return `▶ door ${p.key} requested`;
        case "wait": {
          const w = h.waiting.get(name)?.at(-1);
          const v = w && Object.keys(w.data.versions).length > 0 ? ` · ${versionsText(entries, graph, name, w.data.versions)}` : "";
          return p.who === "owner" ? `⏸ waiting for you${v} -> flaiwheel approve ${subject} ${name}` : `⏸ waiting for the world${v}`;
        }
      }
    }
  }
}

/**
 * One subject's goal graph. `forAgent`: the view a run gets (`flaiwheel status` from a run, the brief): no
 * `-> flaiwheel approve …` hints, which are owner commands it is refused, and no pin-differs line, which reads the
 * current files rather than the journal.
 */
export function renderStatus(rt: Runtime, subject: string, opts: { forAgent?: boolean } = {}): string {
  const entries = readJournal(rt.paths, subject);
  const h = readHistory(entries);
  const graph = h.pinned;
  if (!graph || !h.started) throw new Error(`no subject ${subject}`);
  const overlays = graph.overlays.length > 0 ? graph.overlays.join(", ") : "none";
  const rework = wentRound(h) ? `  ${reworkText(h, graph)}` : "";
  const out = [`${graph.policy} ${subject}  ${JSON.stringify(h.started.data.title)}  overlays: ${overlays}${rework}${h.closed ? `  closed ${h.closed.data.reason}` : ""}`];
  const differs = h.closed || opts.forAgent ? undefined : pinDiffLine(rt, subject, graph);
  if (differs) out.push(`  ${differs}`);
  out.push("");
  const w = Math.max(16, ...graph.goals.map((g) => g.name.length + 2));
  for (const [name, s] of goalStates(entries, graph)) out.push(`  ${name.padEnd(w)}${goalDetail(rt, subject, entries, h, graph, s)}`);
  const esc = openEscalation(h);
  if (esc) {
    const reason = esc.data.reason.split(": ")[0];
    out.push(`  ${"escalation".padEnd(w)}⏸ waiting for you: ${reason} -> flaiwheel approve|reject ${subject} escalation`);
  }
  const q = openQuestion(h);
  if (q) out.push(`  ${"question".padEnd(w)}⏸ ${q.run} asks ${JSON.stringify(q.question)} -> flaiwheel answer ${subject} <text>`);
  return (opts.forAgent ? out.map((l) => l.replace(/ -> flaiwheel .*$/, "")) : out).join("\n");
}

/** `status <subject> --json`: the subject and its goals with state, versions, blockers and why each is due. */
export function statusJson(rt: Runtime, subject: string): unknown {
  const entries = readJournal(rt.paths, subject);
  const h = readHistory(entries);
  if (!h.pinned) throw new Error(`no subject ${subject}`);
  const goals = [...goalStates(entries, h.pinned).values()].map((s) => ({
    goal: s.goal.name,
    state: s.state,
    versions: s.versions,
    blockedBy: s.blockedBy,
    ...(s.dueReason ? { dueReason: s.dueReason } : {}),
  }));
  return { subject, policy: h.pinned.policy, title: h.started?.data.title ?? null, closed: h.closed?.data.reason ?? null, goals };
}
