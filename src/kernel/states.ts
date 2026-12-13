/**
 * Goal states (SPEC §7.1) and failure handling (SPEC §7.2), derived from the journal on every call. Pure.
 */
import type { EntryOf, FlatGoal, FlatGraph, Json, Versions } from "../schema/index.ts";
import { makesCode } from "../vocab/delivered/index.ts";
import { escalationApprovedFor, last, latestObserved, questions, runPhase, type History, type RunInfo } from "./history.ts";
import { takings, lastUndone, undoneSince } from "./undo.ts";
import { atVersions, currentVersions, firstChange, madeBy, versionKeyText, waitOf, type Made } from "./versions.ts";

export type StateName = "blocked" | "due" | "producing" | "failed" | "holds";

/** A goal's evidence entry, whatever its kind (SPEC §6: what counts as evidence for a goal). */
export interface Held {
  seq: number;
  id: string;
  ok: boolean;
  versions: Versions;
  /** An `evidence` entry's own version (code `{diff, tree}`, text `{text}`). */
  version?: Record<string, string>;
  /** For a failure: what failed, in words (`F1 open`, `merge conflict: ok.txt`, the owner's note). */
  text: string;
  /** A rejected approval (SPEC §7.2). */
  rejected?: boolean;
}

/**
 * Where a failure is in its handling (SPEC §7.2, §7.4):
 * - `escalation-owed`: no rework is named; it escalates, and stays here until an escalation about it is approved;
 * - `rework-owed`: a rework goal is named and no run was planned for this failure yet (step 4 plans one);
 * - `reworking`: its rework run was planned and hasn't ended (a crash is retried, so it isn't an end);
 * - `handled`: its rework ended, or the escalation about it was approved: the goal is due again.
 */
export type FailurePhase = "escalation-owed" | "rework-owed" | "reworking" | "handled";

export interface Failure {
  /** The failure evidence. Each plans at most one rework run (SPEC §7.2). */
  held: Held;
  /** The goal planned for it, if any: the goal's `if-fails:`, or for a rejected approval the goal behind its `redo-when:`. */
  rework?: string;
  /** Whether its rework counts against the limit (a rejected approval's doesn't). */
  counted: boolean;
  /** The run planned for this failure, if one was. */
  reworkRun?: RunInfo;
  phase: FailurePhase;
}

/**
 * Why a goal is due (SPEC §7.1); `dueText` says it in words (the `run.planned` reason, `status`, `why`):
 * - `never-produced`: no evidence yet (`again-after-undo` when its last effect was taken back);
 * - `stale`: evidence whose versions are no longer the current ones; `key` is the first that changed;
 * - `changed`: evidence at other versions with no key telling which (the versions it read are fewer now);
 * - `after-rework`, `after-escalation`: a failure handled (`Failure.phase` `handled`);
 * - `pending`, `not-observed`: a wait whose watched value is pending, or not observed yet.
 */
export type Due =
  | { why: "never-produced" }
  | { why: "again-after-undo" }
  | { why: "stale"; key: string; from: string; to: string }
  | { why: "changed" }
  | { why: "after-rework"; run: string }
  | { why: "after-escalation" }
  | { why: "pending" }
  | { why: "not-observed" };

export function dueText(d: Due): string {
  switch (d.why) {
    case "never-produced":
      return "due, never produced";
    case "again-after-undo":
      return "due again after undo";
    case "stale":
      return `due, stale (${versionKeyText(d.key)} changed: ${d.from} → ${d.to})`;
    case "changed":
      return "due";
    case "after-rework":
      return `due again after rework ${d.run}`;
    case "after-escalation":
      return "due again after escalation";
    case "pending":
      return "pending";
    case "not-observed":
      return "not observed yet";
  }
}

export type Producing =
  | { kind: "run"; run: RunInfo }
  | { kind: "question"; run: RunInfo }
  | { kind: "action"; key: string; seq: number }
  | { kind: "wait"; seq: number; who: "owner" | "world"; at: string };

export interface GoalState {
  goal: FlatGoal;
  state: StateName;
  /** Current versions; partial when something they read has no id yet (then the goal is blocked). */
  versions: Versions;
  /** What it waits for when blocked: goals it requires that don't hold, people-last goals, `redo-when:` targets with no version yet. */
  blockedBy: string[];
  /** Its evidence at the current versions, if any. */
  held?: Held;
  failure?: Failure;
  producing?: Producing;
  /** Why it is due (`dueText` for the `run.planned` reason). */
  due?: Due;
  /** A wait that is due waits for the world (pending, or failed with its rework done). */
  awaitWorld?: boolean;
}

export interface Analysis {
  history: History;
  graph: FlatGraph;
  states: Map<string, GoalState>;
  /** The goals a goal requires or names in `redo-when:`, directly or through others. */
  upstream: (name: string) => ReadonlySet<string>;
}

function jsonText(v: Json | undefined, key: string): string | undefined {
  if (typeof v === "string") return v;
  if (v !== null && typeof v === "object" && !Array.isArray(v)) {
    const t = (v as Record<string, Json>)[key];
    if (typeof t === "string") return t;
  }
  return undefined;
}

/** Every evidence entry of a goal, oldest first, as `Held`. */
function evidenceOf(goal: FlatGoal, h: History): Held[] {
  switch (goal.kind) {
    case "ai":
    case "check":
      return (h.evidence.get(goal.name) ?? []).map((e) => {
        const open = e.data.detail.open;
        const text =
          jsonText(e.data.detail as Json, "summary") ??
          (Array.isArray(open) && open.length > 0 ? `${open.join(", ")} open` : `${goal.name} failed`);
        return { seq: e.seq, id: e.id, ok: e.data.ok, versions: e.data.versions, version: e.data.version, text };
      });
    case "action":
      // its takings since its last undo that went through (SPEC §7.4): an undo is never evidence
      return takings(h, goal.name).map((e) => ({
        seq: e.seq,
        id: e.id,
        ok: e.data.ok,
        versions: e.data.versions,
        text: jsonText(e.data.result as Json, "error") ?? jsonText(e.data.result as Json, "summary") ?? `${goal.target} failed`,
      }));
    case "approval":
      return (h.decided.get(goal.name) ?? []).map((e) => ({
        seq: e.seq,
        id: e.id,
        ok: e.data.verdict === "approve",
        versions: e.data.versions,
        text: e.note ?? e.data.verdict,
        ...(e.data.verdict === "reject" ? { rejected: true } : {}),
      }));
    case "wait": {
      const o = waitOf(goal);
      return (h.observed.get(o.watch) ?? []).map((e) => ({
        seq: e.seq,
        id: e.id,
        ok: o.state(e.data.value) !== "failed",
        versions: {},
        text: o.describe(e.data.key, e.data.value),
      }));
    }
  }
}

/** The `make: $code` goal a goal requires, directly or through others, nearest first. */
export function codeGoalOf(graph: FlatGraph, goal: FlatGoal): string | undefined {
  const byName = new Map(graph.goals.map((g) => [g.name, g]));
  const seen = new Set<string>([goal.name]);
  let frontier = [...goal.requires];
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const n of frontier) {
      if (seen.has(n)) continue;
      seen.add(n);
      const g = byName.get(n);
      if (!g) continue;
      if (g.kind === "ai" && makesCode(g)) return n;
      next.push(...g.requires);
    }
    frontier = next;
  }
  return undefined;
}

/**
 * The goal a rejected approval reworks (SPEC §7.2): the goal that makes what its first `redo-when:` target names:
 * for `$change` (or `$files`), the `make: $code` goal it requires; for a goal's name, that goal (`spec-approved`
 * rejected → `spec`).
 */
export function rejectionRework(graph: FlatGraph, approval: FlatGoal): string | undefined {
  const t = approval.redoWhen[0];
  if (t === undefined) return undefined;
  if (t === "$change" || t === "$files") return codeGoalOf(graph, approval);
  return graph.goals.some((g) => g.name === t) ? t : undefined;
}

/** The latest run planned for a goal. */
function latestRunFor(h: History, goal: string): RunInfo | undefined {
  for (let i = h.runs.length - 1; i >= 0; i--) if (h.runs[i]!.goal === goal) return h.runs[i];
  return undefined;
}

/**
 * What a goal is producing, if anything (SPEC §7.1). `closed(wait)`: whether a goal it requires, directly
 * or through others, stopped holding since the wait was written (SPEC §7.1, §7.4: an undo of one went through, or,
 * for a world wait, one has newer evidence); the wait is then asked again once they hold, its clock from then.
 */
function producingOf(goal: FlatGoal, h: History, versions: Versions, closed: (w: EntryOf<"waiting">) => boolean): Producing | undefined {
  if (goal.kind === "ai") {
    const r = latestRunFor(h, goal.name);
    if (r && runPhase(r) !== "ended") return { kind: "run", run: r };
    if (r && questions(h).some((q) => q.run === r && q.phase === "open")) return { kind: "question", run: r };
  }
  const req = last(h.actionRequested.get(goal.name));
  if (req && !(h.actionFinished.get(goal.name) ?? []).some((f) => f.data.key === req.data.key)) {
    return { kind: "action", key: req.data.key, seq: req.seq };
  }
  const w = last(h.waiting.get(goal.name));
  if (w && !closed(w)) {
    if (w.data.who === "owner") {
      const answered = (h.decided.get(goal.name) ?? []).some((d) => d.seq > w.seq);
      if (!answered && atVersions(w.data.versions, versions)) return { kind: "wait", seq: w.seq, who: "owner", at: w.at };
    } else if (goal.kind === "wait") {
      const changed = (h.observed.get(waitOf(goal).watch) ?? []).some((o) => o.seq > w.seq);
      if (!changed) return { kind: "wait", seq: w.seq, who: "world", at: w.at };
    }
  }
  return undefined;
}

/**
 * The run planned for a failure: the first run planned after it whose `from` names the failed goal (or, for a goal
 * that reworks itself, a run of the goal itself).
 */
function reworkRunOf(h: History, goal: FlatGoal, rework: string, held: Held): RunInfo | undefined {
  return h.runs.find(
    (r) => r.planned.seq > held.seq && r.goal === rework && (r.from === goal.name || (rework === goal.name && r.from === undefined)),
  );
}

export function analyze(h: History, graph: FlatGraph): Analysis {
  const byName = new Map(graph.goals.map((g) => [g.name, g]));
  const states = new Map<string, GoalState>();
  const visiting = new Set<string>();

  // what a target made, read only once the target holds (readers are blocked before that)
  const made = (name: string): Made | undefined => {
    const g = byName.get(name);
    const s = stateOf(name);
    return g && s ? madeBy(g, h, s.held?.ok ? s.held : undefined) : undefined;
  };

  // the goals each goal requires or names in redo-when, transitively (for waits an undo closes)
  const upstreamOf = new Map<string, Set<string>>();
  const upstream = (name: string, seen = new Set<string>()): Set<string> => {
    const known = upstreamOf.get(name);
    if (known) return known;
    const out = new Set<string>();
    if (seen.has(name)) return out;
    seen.add(name);
    const g = byName.get(name);
    for (const t of [...(g?.requires ?? []), ...(g?.redoWhen ?? [])]) {
      if (!byName.has(t)) continue;
      out.add(t);
      for (const u of upstream(t, seen)) out.add(u);
    }
    upstreamOf.set(name, out);
    return out;
  };

  const holds = (name: string): boolean => stateOf(name)?.state === "holds";

  function stateOf(name: string): GoalState | undefined {
    const done = states.get(name);
    if (done) return done;
    const goal = byName.get(name);
    if (!goal || visiting.has(name)) return undefined;
    visiting.add(name);
    const s = derive(goal);
    visiting.delete(name);
    states.set(name, s);
    return s;
  }

  function derive(goal: FlatGoal): GoalState {
    const base: GoalState = { goal, state: "blocked", versions: {}, blockedBy: [] };
    const blockedBy = goal.requires.filter((t) => !holds(t));
    if (blockedBy.length > 0) return { ...base, blockedBy };

    const { versions, missing } = currentVersions(goal, h, made);
    if (missing.length > 0) return { ...base, versions, blockedBy: missing };

    const up = upstream(goal.name);
    // a wait closes once a goal it stands on stopped holding since: an undo of one went through (SPEC §7.4), or, for
    // a world wait, one was produced again (ruling R14: a clean base move takes no undo, yet `up-to-date` and the
    // tests were produced again, so `merged`'s wait is asked anew once `ready` holds, its clock from then). An owner's
    // wait is pinned to its versions instead: a clean base move keeps `ready-approved`'s wait (GOLDENS 11).
    const closed = (w: EntryOf<"waiting">): boolean =>
      undoneSince(h, up, w.seq) ||
      (w.data.who === "world" && [...up].some((n) => evidenceOf(byName.get(n)!, h).some((e) => e.seq > w.seq)));
    const producing = producingOf(goal, h, versions, closed);
    if (producing) return { ...base, state: "producing", versions, producing };

    const all = evidenceOf(goal, h);
    let held: Held | undefined;
    if (goal.kind === "wait") held = last(all);
    else for (let i = all.length - 1; i >= 0 && !held; i--) if (atVersions(all[i]!.versions, versions)) held = all[i];

    if (held?.ok) {
      if (goal.kind === "wait") {
        const o = waitOf(goal);
        const v = latestObserved(h, o.watch)!;
        if (o.state(v.data.value) === "pending") return { ...base, state: "due", versions, held, awaitWorld: true, due: { why: "pending" } };
      }
      return { ...base, state: "holds", versions, held };
    }

    if (held && !held.ok) {
      const failure = failureOf(goal, held);
      if (failure.phase !== "handled") return { ...base, state: "failed", versions, held, failure };
      const due: Due = failure.reworkRun ? { why: "after-rework", run: failure.reworkRun.run } : { why: "after-escalation" };
      const s: GoalState = { ...base, state: "due", versions, held, failure, due };
      if (goal.kind === "wait") s.awaitWorld = true;
      return s;
    }

    // no evidence at the current versions
    if (goal.kind === "wait") return { ...base, state: "due", versions, due: { why: "not-observed" } };
    if (goal.kind === "approval") {
      const first = (goal.peopleLast ?? []).filter((t) => !holds(t));
      if (first.length > 0) return { ...base, versions, blockedBy: first };
    }
    const prev = last(all);
    const change = prev ? firstChange(prev.versions, versions) : undefined;
    const due: Due = !prev
      ? goal.kind === "action" && lastUndone(h, goal.name)
        ? { why: "again-after-undo" }
        : { why: "never-produced" }
      : change
        ? { why: "stale", ...change }
        : { why: "changed" };
    return { ...base, state: "due", versions, due };
  }

  function failureOf(goal: FlatGoal, held: Held): Failure {
    const rework = held.rejected ? rejectionRework(graph, goal) : goal.ifFails;
    const counted = !held.rejected;
    if (rework === undefined) {
      // without rework the failure escalates; once an escalation about this failure (cause = its seq) was approved,
      // it is due again. While that escalation is open the goal is still failed.
      return { held, counted, phase: escalationApprovedFor(h, held.seq) ? "handled" : "escalation-owed" };
    }
    const reworkRun = reworkRunOf(h, goal, rework, held);
    if (!reworkRun) return { held, counted, rework, phase: "rework-owed" };
    // handled once a run of the rework goal, from the rework run on, ended (a crash is retried, so it isn't an end)
    const ended = h.runs.some(
      (r) => r.goal === rework && r.planned.seq >= reworkRun.planned.seq && r.end !== undefined && r.end.kind !== "crashed",
    );
    return { held, counted, rework, reworkRun, phase: ended ? "handled" : "reworking" };
  }

  for (const g of graph.goals) stateOf(g.name);
  return { history: h, graph, states, upstream: (name) => upstream(name) };
}

/**
 * Whether a goal's own evidence holds at its current versions (NOTES: done on own evidence). Unlike `derive`, it
 * doesn't wait for the goals it requires to hold: an AI goal, a check, an approval or an action needs its latest
 * evidence at the current versions to be ok; a wait needs its latest observed value's state to be `holds`.
 */
export function ownEvidenceHolds(a: Analysis, goal: FlatGoal): boolean {
  const s = a.states.get(goal.name);
  if (!s) return false;
  if (s.state === "holds") return true;
  const h = a.history;
  if (goal.kind === "wait") {
    const o = waitOf(goal);
    const v = latestObserved(h, o.watch);
    return v !== undefined && o.state(v.data.value) === "holds";
  }
  const byName = new Map(a.graph.goals.map((g) => [g.name, g]));
  const made = (name: string): Made | undefined => {
    const g = byName.get(name);
    const t = a.states.get(name);
    return g && t ? madeBy(g, h, t.held?.ok ? t.held : undefined) : undefined;
  };
  const { versions, missing } = currentVersions(goal, h, made);
  if (missing.length > 0) return false;
  const all = evidenceOf(goal, h);
  for (let i = all.length - 1; i >= 0; i--) if (atVersions(all[i]!.versions, versions)) return all[i]!.ok;
  return false;
}
