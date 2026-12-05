/**
 * Goal states (SPEC §7.1) and failure handling (SPEC §7.2), derived from the journal on every call. Pure.
 */
import type { CapabilityRef, FlatGoal, FlatGraph, Json, Versions } from "../schema/index.ts";
import { parsePinnedIf, evalIf } from "../loader/expr.ts";
import { OBSERVATIONS, type PredicateInputs } from "../vocab/index.ts";
import {
  escalationApprovedFor,
  last,
  latestObserved,
  questions,
  runPhase,
  SENSOR,
  type History,
  type RunInfo,
} from "./history.ts";
import { atVersions, branchValue, currentVersions, firstChange, productOf, type Product } from "./products.ts";

export type StateName = "off" | "blocked" | "due" | "producing" | "failed" | "holds";

/** A goal's evidence entry, whatever its kind (SPEC §6: what counts as evidence, by producer). */
export interface Held {
  seq: number;
  id: string;
  ok: boolean;
  versions: Versions;
  product?: Record<string, string>;
  /** For a failure: what failed, in words (`F1 open`, `merge conflict: ok.txt`, the owner's note). */
  text: string;
  /** A rejected approval (SPEC §7.2). */
  rejected?: boolean;
}

export interface Failure {
  /** The failure evidence. Each plans at most one rework run (SPEC §7.2). */
  held: Held;
  /** The capability planned for it, if any. */
  rework?: CapabilityRef;
  /** Whether its rework counts against the limit (a rejected approval's doesn't). */
  counted: boolean;
  /** The latest run planned for the goal since the failure. */
  reworkRun?: RunInfo;
  /** Its rework run ended (or, without rework, an escalation followed): the goal is due again. */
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
}

/** What predicates read: the issue's labels, the branch's changed paths and size, the policy. */
export function inputsOf(h: History, graph: FlatGraph): PredicateInputs {
  const inputs: PredicateInputs = { policy: graph.policy, extends: graph.extends ?? [] };
  const issue = latestObserved(h, SENSOR.issue)?.data.value;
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
  const p = goal.producer;
  switch (p.kind) {
    case "by":
    case "run":
      return (h.evidence.get(goal.name) ?? []).map((e) => {
        const open = e.data.detail.open;
        const text =
          jsonText(e.data.detail as Json, "summary") ??
          (Array.isArray(open) && open.length > 0 ? `${open.join(", ")} open` : `${goal.name} failed`);
        return { seq: e.seq, id: e.id, ok: e.data.ok, versions: e.data.versions, product: e.data.product, text };
      });
    case "door":
      return (h.doorFinished.get(goal.name) ?? []).map((e) => ({
        seq: e.seq,
        id: e.id,
        ok: e.data.ok,
        versions: e.data.versions,
        text: jsonText(e.data.result, "error") ?? jsonText(e.data.result, "summary") ?? `${p.name} failed`,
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
      const o = OBSERVATIONS[p.name]!;
      return (h.observed.get(o.sensor) ?? []).map((e) => ({
        seq: e.seq,
        id: e.id,
        ok: o.state(e.data.value) !== "failed",
        versions: {},
        text: o.describe(e.data.key, e.data.value),
      }));
    }
  }
}

/** The capability a rejected approval reworks: the agent producer of the first `on:` target that has one. */
function rejectionRework(goal: FlatGoal, graph: FlatGraph): CapabilityRef | undefined {
  for (const t of goal.on) {
    const g = graph.goals.find((x) => x.name === t);
    if (g?.producer.kind === "by") return g.producer.name;
  }
  return undefined;
}

/** The latest run planned for a goal. */
function latestRunFor(h: History, goal: string): RunInfo | undefined {
  for (let i = h.runs.length - 1; i >= 0; i--) if (h.runs[i]!.goal === goal) return h.runs[i];
  return undefined;
}

function producingOf(goal: FlatGoal, h: History, versions: Versions): Producing | undefined {
  const r = latestRunFor(h, goal.name);
  if (r && runPhase(r) !== "ended") return { kind: "run", run: r };
  if (r && questions(h).some((q) => q.run === r && !q.answer)) return { kind: "question", run: r };
  const req = last(h.doorRequested.get(goal.name));
  if (req && !(h.doorFinished.get(goal.name) ?? []).some((f) => f.data.key === req.data.key)) {
    return { kind: "door", key: req.data.key, seq: req.seq };
  }
  const w = last(h.waiting.get(goal.name));
  if (w) {
    if (w.data.who === "owner") {
      const answered = (h.decided.get(goal.name) ?? []).some((d) => d.seq > w.seq);
      if (!answered && atVersions(w.data.versions, versions)) return { kind: "wait", seq: w.seq, who: "owner", at: w.at };
    } else if (goal.producer.kind === "observe") {
      const sensor = OBSERVATIONS[goal.producer.name]!.sensor;
      const changed = (h.observed.get(sensor) ?? []).some((o) => o.seq > w.seq);
      if (!changed) return { kind: "wait", seq: w.seq, who: "world", at: w.at };
    }
  }
  return undefined;
}

export function analyze(h: History, graph: FlatGraph): Analysis {
  const inputs = inputsOf(h, graph);
  const byName = new Map(graph.goals.map((g) => [g.name, g]));
  const states = new Map<string, GoalState>();
  const visiting = new Set<string>();

  // a target's product, read only once the target holds (consumers are blocked before that)
  const product = (name: string): Product | undefined => {
    const g = byName.get(name);
    const s = stateOf(name);
    return g && s ? productOf(g, h, s.held?.ok ? s.held : undefined) : undefined;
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

    const { versions, missing } = currentVersions(goal, h, product);
    if (missing.length > 0) return { ...base, versions, blockedBy: missing };

    const producing = producingOf(goal, h, versions);
    if (producing) return { ...base, state: "producing", versions, producing };

    const all = evidenceOf(goal, h);
    let held: Held | undefined;
    if (goal.producer.kind === "observe") held = last(all);
    else for (let i = all.length - 1; i >= 0 && !held; i--) if (atVersions(all[i]!.versions, versions)) held = all[i];

    if (held?.ok) {
      if (goal.producer.kind === "observe") {
        const o = OBSERVATIONS[goal.producer.name]!;
        const v = latestObserved(h, o.sensor)!;
        if (o.state(v.data.value) === "pending") return { ...base, state: "due", versions, held, awaitWorld: true, dueReason: "pending" };
      }
      return { ...base, state: "holds", versions, held };
    }

    if (held && !held.ok) {
      const failure = failureOf(goal, held);
      if (!failure.handled) return { ...base, state: "failed", versions, held, failure };
      const reason = failure.reworkRun ? `due again after rework ${failure.reworkRun.run}` : "due again after escalation";
      const s: GoalState = { ...base, state: "due", versions, held, failure, dueReason: reason };
      if (goal.producer.kind === "observe") s.awaitWorld = true;
      return s;
    }

    // no evidence at the current versions
    if (goal.producer.kind === "observe") return { ...base, state: "due", versions, dueReason: "not observed yet" };
    if (goal.producer.kind === "approve") {
      // an off goal is never produced, so like for needs: it counts as holding here
      const first = (goal.peopleLast ?? []).filter((t) => !holds(t) && !off(t));
      if (first.length > 0) return { ...base, versions, blockedBy: first };
    }
    const prev = last(all);
    const change = prev ? firstChange(prev.versions, versions) : undefined;
    const dueReason = !prev
      ? "due, never produced"
      : change
        ? `due, stale (${change.key} changed: ${change.from} → ${change.to})`
        : "due";
    return { ...base, state: "due", versions, dueReason };
  }

  function failureOf(goal: FlatGoal, held: Held): Failure {
    const rework = held.rejected ? rejectionRework(goal, graph) : goal.rework;
    const counted = !held.rejected;
    const runsAfter = h.runs.filter((r) => r.goal === goal.name && r.planned.seq > held.seq);
    const reworkRun = last(runsAfter);
    let handled: boolean;
    if (rework !== undefined) {
      // its rework ran and ended (a crash is retried, so it isn't an end)
      handled = reworkRun?.end !== undefined && reworkRun.end.kind !== "crashed";
    } else {
      // without rework the failure escalates; once an escalation about this failure (cause = its seq) was approved,
      // it is due again. While that escalation is open the goal is still failed.
      handled = escalationApprovedFor(h, held.seq);
    }
    const f: Failure = { held, counted, handled };
    if (rework !== undefined) f.rework = rework;
    if (reworkRun) f.reworkRun = reworkRun;
    return f;
  }

  for (const g of graph.goals) stateOf(g.name);
  return { history: h, graph, states, inputs };
}

/**
 * Whether a goal's own evidence holds at its current versions (fanout-goals §4.1: `done` is judged on the
 * goal's own evidence, not transitively). Unlike `derive`, it doesn't wait for the goal's `needs:`/`on:`
 * targets to hold: a by, run, approve or door goal needs its latest evidence at the current versions to be ok;
 * an observe goal needs its latest observed value's state to be `holds`. An off goal never holds.
 */
export function ownEvidenceHolds(a: Analysis, goal: FlatGoal): boolean {
  const s = a.states.get(goal.name);
  if (!s || s.state === "off") return false;
  if (s.state === "holds") return true;
  const h = a.history;
  if (goal.producer.kind === "observe") {
    const o = OBSERVATIONS[goal.producer.name]!;
    const v = latestObserved(h, o.sensor);
    return v !== undefined && o.state(v.data.value) === "holds";
  }
  const byName = new Map(a.graph.goals.map((g) => [g.name, g]));
  const product = (name: string): Product | undefined => {
    const g = byName.get(name);
    const t = a.states.get(name);
    return g && t ? productOf(g, h, t.held?.ok ? t.held : undefined) : undefined;
  };
  const { versions, missing } = currentVersions(goal, h, product);
  if (missing.length > 0) return false;
  const all = evidenceOf(goal, h);
  for (let i = all.length - 1; i >= 0; i--) if (atVersions(all[i]!.versions, versions)) return all[i]!.ok;
  return false;
}

/** Whether a policy-level `if` is false on the inputs at start (SPEC §4.1: the subject closes `skipped`). */
export function skippedAtStart(h: History, graph: FlatGraph): boolean {
  if (!graph.if || graph.if.length === 0 || !h.started) return false;
  const startSeq = h.started.seq;
  const atStart: History = { ...h, observed: new Map([...h.observed].map(([k, v]) => [k, v.filter((e) => e.seq < startSeq)])) };
  return evalIf(parsePinnedIf(graph.if), inputsOf(atStart, graph)) === false;
}
