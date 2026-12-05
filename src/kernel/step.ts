/**
 * One step (SPEC §7.3) and the fixed behaviour written in no policy (SPEC §7.4). Pure.
 * `step` returns only what the journal does not already show, so calling it twice without
 * executing returns the same list.
 */
import type { CapabilityRef, Entry, FlatGoal, FlatGraph, Json, Versions } from "../schema/index.ts";
import { capabilityOf } from "../schema/index.ts";
import { DOORS, OBSERVATIONS } from "../vocab/index.ts";
import { openBlocking } from "./findings.ts";
import {
  activeRun,
  atMs,
  escalatedFor,
  escalationDecision,
  last,
  lastApprovedEscalation,
  latestObserved,
  openEscalation,
  questions,
  readHistory,
  reworkCount,
  type History,
  type RunInfo,
} from "./history.ts";
import { branchValue, valueText } from "./products.ts";
import { analyze, ownEvidenceHolds, skippedAtStart, type Analysis, type GoalState } from "./states.ts";

export type Action =
  | { type: "close"; reason: string }
  /** Writes `escalated { reason, goal? }` (with `cause`) and then `waiting { goal: escalation, who: owner }`. */
  | { type: "escalate"; reason: string; goal?: string; cause?: number }
  /** Writes `waiting { goal, who: owner, versions }`; `goal` may be `escalation`. */
  | { type: "ask"; goal: string; versions: Versions }
  /** Writes `waiting { goal, who: world, versions }` for an observe goal. */
  | { type: "wait"; goal: string; sensor: string; versions: Versions }
  | { type: "run_check"; goal: string; check: string; versions: Versions }
  | {
      type: "cross_door";
      goal: string;
      door: string;
      key: string;
      params: Record<string, Json>;
      versions: Versions;
      touchesWorktree: boolean;
    }
  | { type: "plan_run"; run: string; goal: string; capability: CapabilityRef; reason: string; rework: boolean; cause?: number }
  /**
   * Evidence for a run that ended ok. `fill: "text"` (a writer): the runtime hashes `spec.md` into
   * `product.text`, since the kernel reads no files.
   */
  | {
      type: "record_evidence";
      run: string;
      goal: string;
      ok: boolean;
      class: "attested";
      versions: Versions;
      product: Record<string, string>;
      detail: Record<string, Json>;
      fill?: "text";
      cause: number;
    };

export type ActionType = Action["type"];

/** A time as epoch milliseconds or an ISO string. */
export type Now = number | string;

function nowMs(now: Now): number {
  const t = typeof now === "number" ? now : Date.parse(now);
  if (Number.isNaN(t)) throw new Error(`now is not a time: ${String(now)}`);
  return t;
}

const UNITS: [number, string][] = [
  [86_400_000, "d"],
  [3_600_000, "h"],
  [60_000, "m"],
  [1000, "s"],
];

/** `3d`, `60m`, `2s`; spaced: `2 s` (the goldens' time-limit form). */
export function formatDuration(ms: number, spaced = false): string {
  for (const [size, unit] of UNITS) {
    if (ms >= size && ms % size === 0) return `${ms / size}${spaced ? " " : ""}${unit}`;
  }
  return `${ms}${spaced ? " " : ""}ms`;
}

/** The goal a run's evidence is for: its planned goal, or the nearest goal upstream that its capability produces. */
export function producedGoalOf(run: Pick<RunInfo, "goal" | "capability">, graph: FlatGraph): FlatGoal | undefined {
  const byName = new Map(graph.goals.map((g) => [g.name, g]));
  const own = byName.get(run.goal);
  if (own?.producer.kind === "by" && own.producer.name === run.capability) return own;
  const up = new Set<string>();
  const queue = own ? [...own.on, ...own.needs] : [];
  while (queue.length > 0) {
    const n = queue.shift()!;
    if (up.has(n) || !byName.has(n)) continue;
    up.add(n);
    queue.push(...byName.get(n)!.on, ...byName.get(n)!.needs);
  }
  for (let i = graph.goals.length - 1; i >= 0; i--) {
    const g = graph.goals[i]!;
    if (up.has(g.name) && g.producer.kind === "by" && g.producer.name === run.capability) return g;
  }
  return undefined;
}

/** `record_evidence` for every run that ended ok and has no attested evidence yet (SPEC §7.4). */
function recordActions(a: Analysis): Action[] {
  const h = a.history;
  const out: Action[] = [];
  for (const r of h.runs) {
    if (r.end?.kind !== "ended" || r.end.status !== "ok") continue;
    const recorded = [...h.evidence.values()].some((list) => list.some((e) => e.data.class === "attested" && e.data.run === r.run));
    if (recorded) continue;
    const goal = producedGoalOf(r, a.graph);
    const goalName = goal?.name ?? r.goal;
    const versions = r.started?.data.versions ?? a.states.get(goalName)?.versions ?? {};
    const base = { type: "record_evidence" as const, run: r.run, goal: goalName, class: "attested" as const, versions, cause: r.end.seq };
    switch (capabilityOf(r.capability)) {
      case "writer":
        out.push({ ...base, ok: true, product: {}, detail: {}, fill: "text" });
        break;
      case "builder": {
        const b = branchValue(h);
        if (!b || b.diff === null) out.push({ ...base, ok: false, product: {}, detail: { summary: "nothing committed" } });
        else out.push({ ...base, ok: true, product: { diff: b.diff, tree: b.tree }, detail: {} });
        break;
      }
      case "judge": {
        const open = openBlocking(h, r.end.seq);
        const detail: Record<string, Json> = { open };
        if (versions.code !== undefined) detail.diff = versions.code;
        out.push({ ...base, ok: open.length === 0, product: {}, detail });
        break;
      }
      case "decider": {
        const o = r.outcome?.data.outcome;
        if (o === undefined) out.push({ ...base, ok: false, product: {}, detail: { summary: "no outcome recorded" } });
        else out.push({ ...base, ok: true, product: { outcome: o }, detail: {} });
        break;
      }
    }
  }
  return out;
}

/** Crashes in a row for the latest run's goal, not counting those before the last approved escalation. */
function crashesInARow(h: History, goal: string): number {
  const from = lastApprovedEscalation(h)?.seq ?? 0;
  let n = 0;
  for (let i = h.runs.length - 1; i >= 0; i--) {
    const r = h.runs[i]!;
    if (r.goal !== goal) continue;
    if (r.end?.kind !== "crashed" || r.end.seq <= from) break;
    n++;
  }
  return n;
}

/** The step-4 candidate: the first goal due with `by:`, or failed with rework and none yet for that failure. */
function runCandidate(a: Analysis): GoalState | undefined {
  for (const g of a.graph.goals) {
    const s = a.states.get(g.name)!;
    if (s.state === "due" && g.producer.kind === "by") return s;
    if (s.state === "failed" && s.failure?.rework !== undefined && !s.failure.reworkRun) return s;
  }
  return undefined;
}

/** Whether the last approved escalation was about exactly this failure: its approval lets the rework go ahead. */
function approvedFor(h: History, failureSeq: number): boolean {
  const d = lastApprovedEscalation(h);
  if (!d) return false;
  const esc = [...h.escalated].reverse().find((e) => e.seq < d.seq);
  return esc?.cause === failureSeq;
}

function reworkLimitReached(a: Analysis, s: GoalState): boolean {
  const limit = a.graph.limits.rework;
  if (limit === undefined || !s.failure?.counted) return false;
  return reworkCount(a.history) >= limit && !approvedFor(a.history, s.failure.held.seq);
}

/** An observe goal whose observation waits on flaiwheel's own subjects: no `limits.wait` (fanout-goals §4.6). */
export function waitsOnSubjects(g: FlatGoal): boolean {
  return g.producer.kind === "observe" && OBSERVATIONS[g.producer.name]?.waitsOnSubjects === true;
}

/** The fixed behaviour's escalations, in order; the first that applies (SPEC §7.4). */
function fixedEscalation(a: Analysis, now: number): Action | undefined {
  const h = a.history;
  const limits = a.graph.limits;
  const r = last(h.runs);
  if (r?.end && !escalatedFor(h, r.end.seq)) {
    const end = r.end;
    if (end.kind === "stopped") {
      const t = limits.time !== undefined ? ` (${formatDuration(limits.time, true)})` : "";
      return { type: "escalate", reason: `run ${r.run} stopped at the time limit${t}`, goal: r.goal, cause: end.seq };
    }
    if (end.kind === "ended" && end.status === "stuck") {
      return { type: "escalate", reason: `run ${r.run} stuck: ${end.note ?? "no note"}`, goal: r.goal, cause: end.seq };
    }
    if (end.kind === "ended" && end.status === "waiting" && !r.question) {
      return { type: "escalate", reason: `run ${r.run} ended waiting without a question`, goal: r.goal, cause: end.seq };
    }
    if (end.kind === "crashed" && crashesInARow(h, r.goal) >= 2) {
      return { type: "escalate", reason: `run ${r.run} crashed twice in a row for ${r.goal}`, goal: r.goal, cause: end.seq };
    }
  }

  for (const g of a.graph.goals) {
    const s = a.states.get(g.name)!;
    if (s.state === "failed" && s.failure && s.failure.rework === undefined) {
      return { type: "escalate", reason: `${g.name} failed (${s.failure.held.text}), no rework`, goal: g.name, cause: s.failure.held.seq };
    }
  }

  if (limits.wait !== undefined) {
    const approved = lastApprovedEscalation(h);
    for (const g of a.graph.goals) {
      const s = a.states.get(g.name)!;
      if (s.producing?.kind !== "wait") continue;
      if (waitsOnSubjects(g)) continue;
      const start = Math.max(Date.parse(s.producing.at), approved ? atMs(approved) : -Infinity);
      if (now - start <= limits.wait) continue;
      let reason = `${g.name} waited ${formatDuration(limits.wait)} for ${s.producing.who === "owner" ? "the owner" : "the world"}`;
      if (g.producer.kind === "observe") {
        const o = OBSERVATIONS[g.producer.name]!;
        const v = latestObserved(h, o.sensor);
        if (v) reason += ` (${o.describe(v.data.key, v.data.value)})`;
      }
      return { type: "escalate", reason, goal: g.name, cause: s.producing.seq };
    }
  }

  if (!activeRun(h)) {
    const c = runCandidate(a);
    if (c?.state === "failed" && reworkLimitReached(a, c)) {
      const f = c.failure!;
      return {
        type: "escalate",
        reason: `rework limit ${limits.rework} reached: ${c.goal.name} failed (${f.held.text})`,
        goal: c.goal.name,
        cause: f.held.seq,
      };
    }
  }
  return undefined;
}

/** A crashed run is planned again; an answered question plans its goal again (SPEC §7.4). */
function replanAction(a: Analysis): Action | undefined {
  const h = a.history;
  if (activeRun(h)) return undefined;
  const next = `${h.subject}-r${h.runs.length + 1}`;
  const r = last(h.runs);
  if (r?.end?.kind === "crashed") {
    return { type: "plan_run", run: next, goal: r.goal, capability: r.capability, reason: `retry after crash of ${r.run}`, rework: false, cause: r.end.seq };
  }
  // A question's run need not be the latest: step 4 may plan an independent goal while the owner hasn't answered.
  // The retry is still owed while no later run was planned for the question's goal. Each answer answers one
  // question (history.ts, `questions`); the newest answered question is retried first.
  const qs = questions(h);
  for (let i = qs.length - 1; i >= 0; i--) {
    const { run: q, answer } = qs[i]!;
    if (!answer) continue;
    const at = h.runs.indexOf(q);
    if (h.runs.slice(at + 1).some((x) => x.goal === q.goal)) continue;
    return {
      type: "plan_run",
      run: next,
      goal: q.goal,
      capability: q.capability,
      reason: `retry after the owner answered ${q.run}`,
      rework: false,
      cause: answer.seq,
    };
  }
  return undefined;
}

/** Step 3: every due goal not produced by an agent, in graph order (SPEC §7.3). */
function nonAgentActions(a: Analysis): Action[] {
  const h = a.history;
  const live = activeRun(h) !== undefined;
  const out: Action[] = [];
  let doorTaken = false;
  for (const g of a.graph.goals) {
    const s = a.states.get(g.name)!;
    if (s.state !== "due") continue;
    const p = g.producer;
    switch (p.kind) {
      case "run":
        out.push({ type: "run_check", goal: g.name, check: p.name, versions: s.versions });
        break;
      case "door": {
        const d = DOORS[p.name]!;
        if (doorTaken || (d.touchesWorktree && live)) break;
        doorTaken = true;
        const n = (h.doorRequested.get(g.name)?.length ?? 0) + 1;
        out.push({
          type: "cross_door",
          goal: g.name,
          door: p.name,
          key: `${h.subject}/${g.name}/${n}`,
          params: (g.with ?? {}) as Record<string, Json>,
          versions: s.versions,
          touchesWorktree: d.touchesWorktree,
        });
        break;
      }
      case "approve":
        out.push({ type: "ask", goal: g.name, versions: s.versions });
        break;
      case "observe": {
        if (!s.awaitWorld) break;
        const o = OBSERVATIONS[p.name]!;
        const v = latestObserved(h, o.sensor);
        if (!v) break;
        out.push({ type: "wait", goal: g.name, sensor: o.sensor, versions: { [o.sensor]: valueText(v.data.value) } });
        break;
      }
      case "by":
        break;
    }
  }
  return out;
}

/** Step 4: plan one run, if none is planned or live (SPEC §7.3). */
function planAction(a: Analysis): Action | undefined {
  const h = a.history;
  if (activeRun(h)) return undefined;
  const c = runCandidate(a);
  if (!c) return undefined;
  const run = `${h.subject}-r${h.runs.length + 1}`;
  if (c.state === "due") {
    return { type: "plan_run", run, goal: c.goal.name, capability: c.goal.producer.name, reason: c.dueReason ?? "due", rework: false };
  }
  const f = c.failure!;
  if (!f.counted) {
    return {
      type: "plan_run",
      run,
      goal: c.goal.name,
      capability: f.rework!,
      reason: `rejected (${JSON.stringify(f.held.text)}), rework not counted`,
      rework: false,
      cause: f.held.seq,
    };
  }
  const limit = a.graph.limits.rework;
  const k = reworkCount(h) + 1;
  return {
    type: "plan_run",
    run,
    goal: c.goal.name,
    capability: f.rework!,
    reason: `failed (${f.held.text}), rework ${k}${limit !== undefined ? ` of ${limit}` : ""}`,
    rework: true,
    cause: f.held.seq,
  };
}

/** `step(entries, graph, now) → actions` (SPEC §7.3). */
export function step(entries: readonly Entry[], graph: FlatGraph, now: Now): Action[] {
  const h = readHistory(entries);
  if (h.closed) return [];
  if (skippedAtStart(h, graph)) return [{ type: "close", reason: "skipped" }];
  const a = analyze(h, graph);

  // 1. a done goal holds, judged on its own evidence (fanout-goals §4.1): a done goal whose evidence holds at
  // the current versions closes even while a goal it stands on went stale (merging moves the base)
  for (const d of graph.done) {
    const g = graph.goals.find((x) => x.name === d);
    if (g && ownEvidenceHolds(a, g)) return [{ type: "close", reason: d }];
  }

  // an escalation decided: rejected closes; approved resets (derived from the journal)
  if (escalationDecision(h)?.data.verdict === "reject") return [{ type: "close", reason: "abandoned" }];

  // 2. fixed behaviour
  const records = recordActions(a);
  if (records.length > 0) return records;
  const open = openEscalation(h);
  if (open) {
    // while one is open nothing else is planned or crossed; its wait is written once
    const asked = (h.waiting.get("escalation") ?? []).some((w) => w.seq > open.seq);
    return asked ? [] : [{ type: "ask", goal: "escalation", versions: {} }];
  }
  const esc = fixedEscalation(a, nowMs(now));
  // the runtime executes `escalate` as both `escalated` and `waiting { goal: escalation }` (SPEC §7.4)
  if (esc) return [esc];
  const replan = replanAction(a);
  if (replan) return [replan];

  // 3. non-agent goals; 4. one run
  const actions = nonAgentActions(a);
  const plan = planAction(a);
  if (plan) actions.push(plan);
  return actions;
}

/** Goal states for a journal under a graph (for status, `why` and the runtime's observations). */
export function goalStates(entries: readonly Entry[], graph: FlatGraph): Map<string, GoalState> {
  return analyze(readHistory(entries), graph).states;
}
