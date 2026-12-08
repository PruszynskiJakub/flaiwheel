/**
 * Goal states (SPEC §7.1) and failure handling (SPEC §7.2), derived from the journal on every call. Pure.
 */
import type { EntryOf, FlatGoal, FlatGraph, Json, Versions } from "../schema/index.ts";
import { evalIf, parsePinnedIf } from "../loader/expr.ts";
import type { PredicateInputs } from "../vocab/index.ts";
import {
  escalationApprovedFor,
  last,
  isUnlisted,
  latestObserved,
  questions,
  runPhase,
  OBSERVED,
  type History,
  type RunInfo,
} from "./history.ts";
import { crossings, lastUndone, undoneSince } from "./undo.ts";
import { atVersions, branchValue, currentVersions, firstChange, madeBy, observationOf, type Made } from "./versions.ts";

export type StateName = "off" | "blocked" | "due" | "producing" | "failed" | "holds";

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

export interface Failure {
  /** The failure evidence. Each plans at most one rework run (SPEC §7.2). */
  held: Held;
  /** The goal planned for it, if any: the goal's `rework:`, or for a rejected approval the goal it is `on:`. */
  rework?: string;
  /** Whether its rework counts against the limit (a rejected approval's doesn't). */
  counted: boolean;
  /** The run planned for this failure, if one was. */
  reworkRun?: RunInfo;
  /** Its rework ran and ended (or, without rework, an escalation about it was approved): the goal is due again. */
  handled: boolean;
}

export type Producing =
  | { kind: "run"; run: RunInfo }
  | { kind: "question"; run: RunInfo }
  | { kind: "door"; key: string; seq: number }
  | { kind: "wait"; seq: number; who: "owner" | "world"; at: string };

export interface GoalState {
  goal: FlatGoal;
  state: StateName;
  /** Current versions; partial when something they read has no id yet (then the goal is blocked). */
  versions: Versions;
  /** What it waits for when blocked: goals it needs or is `on:` that don't hold, people-last goals, `base`. */
  blockedBy: string[];
  /** Its evidence at the current versions, if any. */
  held?: Held;
  failure?: Failure;
  producing?: Producing;
  /** Why it is due, for a `run.planned` reason. */
  dueReason?: string;
  /** An observe goal that is due waits for the world (pending, or failed with its rework done). */
  awaitWorld?: boolean;
}

export interface Analysis {
  history: History;
  graph: FlatGraph;
  states: Map<string, GoalState>;
  inputs: PredicateInputs;
  /** The goals a goal needs or is `on:`, directly or through others (its needs closure). */
  upstream: (name: string) => ReadonlySet<string>;
}

/** What `if:` conditions read: the issue's labels, the branch's changed paths and size, the policy. */
export function inputsOf(h: History, graph: FlatGraph): PredicateInputs {
  const inputs: PredicateInputs = { policy: graph.policy, extends: graph.extends ?? [] };
  // the latest value with the issue's fields: `{ listed: false }` (it left the list) carries none
  const issue = [...(h.observed.get(OBSERVED.issue) ?? [])].reverse().find((e) => !isUnlisted(e.data.value))?.data.value;
  if (issue !== null && typeof issue === "object" && !Array.isArray(issue)) {
    const labels = (issue as Record<string, unknown>).labels;
    if (Array.isArray(labels) && labels.every((l) => typeof l === "string")) inputs.labels = labels as string[];
  }
  const b = branchValue(h);
  if (b?.paths) inputs.paths = b.paths;
  if (b?.size !== undefined) inputs.size = b.size;
  return inputs;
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
  switch (goal.keyword) {
    case "by":
    case "check":
      return (h.evidence.get(goal.name) ?? []).map((e) => {
        const open = e.data.detail.open;
        const text =
          jsonText(e.data.detail as Json, "summary") ??
          (Array.isArray(open) && open.length > 0 ? `${open.join(", ")} open` : `${goal.name} failed`);
        return { seq: e.seq, id: e.id, ok: e.data.ok, versions: e.data.versions, version: e.data.version, text };
      });
    case "door":
      // its crossings since its last undo that went through (SPEC §7.4): an undo is never evidence
      return crossings(h, goal.name).map((e) => ({
        seq: e.seq,
        id: e.id,
        ok: e.data.ok,
        versions: e.data.versions,
        text: jsonText(e.data.result as Json, "error") ?? jsonText(e.data.result as Json, "summary") ?? `${goal.target} failed`,
      }));
    case "approve":
      return (h.decided.get(goal.name) ?? []).map((e) => ({
        seq: e.seq,
        id: e.id,
        ok: e.data.verdict === "approve",
        versions: e.data.versions,
        text: e.note ?? e.data.verdict,
        ...(e.data.verdict === "reject" ? { rejected: true } : {}),
      }));
    case "observe": {
      const o = observationOf(goal);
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

/**
 * The goal a rejected approval reworks (SPEC §7.2): the goal that makes what it is `on:`, i.e. its first `on:`
 * target that is a goal (`spec-approved` rejected → `spec`).
 */
export function rejectionRework(graph: FlatGraph, approveGoal: FlatGoal): string | undefined {
  for (const t of approveGoal.on) if (t !== "base" && graph.goals.some((g) => g.name === t)) return t;
  return undefined;
}

/** The latest run planned for a goal. */
function latestRunFor(h: History, goal: string): RunInfo | undefined {
  for (let i = h.runs.length - 1; i >= 0; i--) if (h.runs[i]!.goal === goal) return h.runs[i];
  return undefined;
}

/**
 * What a goal is producing, if anything (SPEC §7.1). `closed(wait)`: whether a goal it needs or is `on:`, directly
 * or through others, stopped holding since the wait was written (SPEC §7.1, §7.4: an undo of one went through, or,
 * for a world wait, one has newer evidence); the wait is then asked again once they hold, its clock from then.
 */
function producingOf(goal: FlatGoal, h: History, versions: Versions, closed: (w: EntryOf<"waiting">) => boolean): Producing | undefined {
  if (goal.keyword === "by") {
    const r = latestRunFor(h, goal.name);
    if (r && runPhase(r) !== "ended") return { kind: "run", run: r };
    if (r && questions(h).some((q) => q.run === r && !q.answer)) return { kind: "question", run: r };
  }
  const req = last(h.doorRequested.get(goal.name));
  if (req && !(h.doorFinished.get(goal.name) ?? []).some((f) => f.data.key === req.data.key)) {
    return { kind: "door", key: req.data.key, seq: req.seq };
  }
  const w = last(h.waiting.get(goal.name));
  if (w && !closed(w)) {
    if (w.data.who === "owner") {
      const answered = (h.decided.get(goal.name) ?? []).some((d) => d.seq > w.seq);
      if (!answered && atVersions(w.data.versions, versions)) return { kind: "wait", seq: w.seq, who: "owner", at: w.at };
    } else if (goal.keyword === "observe") {
      const changed = (h.observed.get(observationOf(goal).watch) ?? []).some((o) => o.seq > w.seq);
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
  const inputs = inputsOf(h, graph);
  const byName = new Map(graph.goals.map((g) => [g.name, g]));
  const states = new Map<string, GoalState>();
  const visiting = new Set<string>();

  // what a target made, read only once the target holds (readers are blocked before that)
  const made = (name: string): Made | undefined => {
    const g = byName.get(name);
    const s = stateOf(name);
    return g && s ? madeBy(g, h, s.held?.ok ? s.held : undefined) : undefined;
  };

  // the goals each goal needs or is on:, transitively (for waits an undo closes)
  const upstreamOf = new Map<string, Set<string>>();
  const upstream = (name: string, seen = new Set<string>()): Set<string> => {
    const known = upstreamOf.get(name);
    if (known) return known;
    const out = new Set<string>();
    if (seen.has(name)) return out;
    seen.add(name);
    const g = byName.get(name);
    for (const t of [...(g?.needs ?? []), ...(g?.on ?? [])]) {
      if (t === "base" || !byName.has(t)) continue;
      out.add(t);
      for (const u of upstream(t, seen)) out.add(u);
    }
    upstreamOf.set(name, out);
    return out;
  };

  const holds = (name: string): boolean => stateOf(name)?.state === "holds";
  const off = (name: string): boolean => stateOf(name)?.state === "off";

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
    if (goal.if && goal.if.length > 0 && evalIf(parsePinnedIf(goal.if), inputs) === false) {
      return { ...base, state: "off" };
    }
    const blockedBy: string[] = [];
    for (const t of goal.needs) if (!holds(t) && !off(t)) blockedBy.push(t);
    for (const t of goal.on) if (t !== "base" && !holds(t) && !blockedBy.includes(t)) blockedBy.push(t);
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
    if (goal.keyword === "observe") held = last(all);
    else for (let i = all.length - 1; i >= 0 && !held; i--) if (atVersions(all[i]!.versions, versions)) held = all[i];

    if (held?.ok) {
      if (goal.keyword === "observe") {
        const o = observationOf(goal);
        const v = latestObserved(h, o.watch)!;
        if (o.state(v.data.value) === "pending") return { ...base, state: "due", versions, held, awaitWorld: true, dueReason: "pending" };
      }
      return { ...base, state: "holds", versions, held };
    }

    if (held && !held.ok) {
      const failure = failureOf(goal, held);
      if (!failure.handled) return { ...base, state: "failed", versions, held, failure };
      const reason = failure.reworkRun ? `due again after rework ${failure.reworkRun.run}` : "due again after escalation";
      const s: GoalState = { ...base, state: "due", versions, held, failure, dueReason: reason };
      if (goal.keyword === "observe") s.awaitWorld = true;
      return s;
    }

    // no evidence at the current versions
    if (goal.keyword === "observe") return { ...base, state: "due", versions, dueReason: "not observed yet" };
    if (goal.keyword === "approve") {
      // an off goal is never made true, so as for needs: it counts as holding here
      const first = (goal.peopleLast ?? []).filter((t) => !holds(t) && !off(t));
      if (first.length > 0) return { ...base, versions, blockedBy: first };
    }
    const prev = last(all);
    const change = prev ? firstChange(prev.versions, versions) : undefined;
    const dueReason = !prev
      ? goal.keyword === "door" && lastUndone(h, goal.name)
        ? "due again after undo"
        : "due, never produced"
      : change
        ? `due, stale (${change.key} changed: ${change.from} → ${change.to})`
        : "due";
    return { ...base, state: "due", versions, dueReason };
  }

  function failureOf(goal: FlatGoal, held: Held): Failure {
    const rework = held.rejected ? rejectionRework(graph, goal) : goal.rework;
    const counted = !held.rejected;
    const f: Failure = { held, counted, handled: false };
    if (rework === undefined) {
      // without rework the failure escalates; once an escalation about this failure (cause = its seq) was approved,
      // it is due again. While that escalation is open the goal is still failed.
      f.handled = escalationApprovedFor(h, held.seq);
      return f;
    }
    f.rework = rework;
    const reworkRun = reworkRunOf(h, goal, rework, held);
    if (!reworkRun) return f;
    f.reworkRun = reworkRun;
    // handled once a run of the rework goal, from the rework run on, ended (a crash is retried, so it isn't an end)
    f.handled = h.runs.some(
      (r) => r.goal === rework && r.planned.seq >= reworkRun.planned.seq && r.end !== undefined && r.end.kind !== "crashed",
    );
    return f;
  }

  for (const g of graph.goals) stateOf(g.name);
  return { history: h, graph, states, inputs, upstream: (name) => upstream(name) };
}

/**
 * Whether a goal's own evidence holds at its current versions (NOTES: done on own evidence). Unlike `derive`, it
 * doesn't wait for the goal's `needs:`/`on:` targets to hold: a by, check, approve or door goal needs its latest
 * evidence at the current versions to be ok; an observe goal needs its latest observed value's state to be `holds`.
 * An off goal never holds.
 */
export function ownEvidenceHolds(a: Analysis, goal: FlatGoal): boolean {
  const s = a.states.get(goal.name);
  if (!s || s.state === "off") return false;
  if (s.state === "holds") return true;
  const h = a.history;
  if (goal.keyword === "observe") {
    const o = observationOf(goal);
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

/** Whether a policy-level `if` is false on the inputs at start (SPEC §4.1: the issue closes `skipped`). */
export function skippedAtStart(h: History, graph: FlatGraph): boolean {
  if (!graph.if || graph.if.length === 0 || !h.started) return false;
  const startSeq = h.started.seq;
  const atStart: History = { ...h, observed: new Map([...h.observed].map(([k, v]) => [k, v.filter((e) => e.seq < startSeq)])) };
  return evalIf(parsePinnedIf(graph.if), inputsOf(atStart, graph)) === false;
}
