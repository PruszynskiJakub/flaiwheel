/**
 * One step (SPEC §7.3) and the fixed behaviour written in no policy (SPEC §7.4). Pure.
 * `step` returns only what the journal does not already show, so calling it twice without
 * executing returns the same list.
 */
import type { Entry, FlatGoal, FlatGraph, Json, Versions } from "../schema/index.ts";
import { codeEvidence, findingsEvidence, textEvidence } from "../vocab/delivered/index.ts";
import { doorKey, undoKey, type EvidenceRule } from "../vocab/index.ts";
import { openBlocking } from "./findings.ts";
import {
  activeRun,
  atMs,
  escalatedFor,
  escalationDecision,
  last,
  lastApprovedEscalation,
  latestObserved,
  leftTheList,
  openEscalation,
  questions,
  readHistory,
  reworkCount,
  runPhase,
  type History,
  type RunInfo,
} from "./history.ts";
import { analyze, ownEvidenceHolds, skippedAtStart, type Analysis, type GoalState } from "./states.ts";
import { pendingUndo, requested } from "./undo.ts";
import { branchValue, doorOf, observationOf, rulesOf, valueText } from "./versions.ts";

export type Action =
  | { kind: "close"; reason: string }
  /** Writes `escalated { reason, goal? }` (with `cause`) and then `waiting { goal: escalation, who: owner }`. */
  | { kind: "escalate"; reason: string; goal?: string; cause?: number }
  /** Writes `waiting { goal, who: owner, versions }`; `goal` may be `escalation`. */
  | { kind: "ask"; goal: string; versions: Versions }
  /** Writes `waiting { goal, who: world, versions }` for an observe goal; `versions` is `{ <observed name>: <value> }`. */
  | { kind: "wait"; goal: string; versions: Versions }
  | { kind: "run_check"; goal: string; check: string; versions: Versions }
  /**
   * Writes `door.requested`, does the effect, writes `door.finished` (SPEC §8). `undo`: the door's undo (SPEC §7.4),
   * keyed `<issue>/<goal>/undo-<n>`; the key alone tells the door's IO half to take its effect back.
   */
  | {
      kind: "cross_door";
      goal: string;
      door: string;
      key: string;
      params: Record<string, Json>;
      versions: Versions;
      touchesWorktree: boolean;
      undo?: true;
    }
  /**
   * Writes `run.planned { run, goal, reason, rework, from? }` (with `cause`): `goal` is the goal the run works on,
   * `from` the goal whose failure sent it, when another.
   */
  | { kind: "plan_run"; run: string; goal: string; reason: string; rework: boolean; from?: string; cause?: number }
  /**
   * Evidence for a run that ended ok (SPEC §7.4), written with `data.run` and `cause` = the `run.ended` seq.
   * `needsTextHash`: a goal that delivers several files and makes text; the runtime fills `version.text` with the
   * §5 combined hash over those files in `out/`, since the kernel reads no files.
   */
  | {
      kind: "record_evidence";
      goal: string;
      run: string;
      ok: boolean;
      versions: Versions;
      version: Record<string, string>;
      detail: Record<string, Json>;
      needsTextHash?: string[];
      cause: number;
    };

export type ActionKind = Action["kind"];

/** A time as a Date, epoch milliseconds or an ISO string. */
export type Now = Date | number | string;

function nowMs(now: Now): number {
  const t = now instanceof Date ? now.getTime() : typeof now === "number" ? now : Date.parse(now);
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

/**
 * The evidence rule for a run of `goal` that ended ok (SPEC §5, §7.4), by what the goal makes:
 * - code (`commits: true`): the branch's diff and tree; failed `nothing committed` with no branch or no diff;
 * - decision (`findings: true`): ok iff no blocking finding is open as of the run's end; detail `{ open, diff }`;
 * - text (`files:` only): `version.text` is the file's sha256 from `run.ended.files` (one file: its bytes' hash,
 *   which is §5's one-file rule); several files need the combined hash, which the runtime fills.
 * Files beside commits or findings go in `detail.files`; the version is then the code's or the decision's.
 */
export function evidenceRule(
  graph: FlatGraph,
  goal: FlatGoal,
  run: RunInfo,
  h: History,
  versions: Versions,
  endSeq: number,
): Pick<Extract<Action, { kind: "record_evidence" }>, "ok" | "version" | "detail" | "needsTextHash"> {
  const names = goal.delivers?.files ?? [];
  const ended = run.files ?? {};
  const hashes: Record<string, string> = {};
  for (const n of names) if (ended[n] !== undefined) hashes[n] = ended[n]!;
  const withFiles = (r: EvidenceRule): EvidenceRule => (names.length > 0 ? { ...r, detail: { ...r.detail, files: hashes } } : r);
  switch (rulesOf(goal).makes) {
    case "code":
      return withFiles(codeEvidence(branchValue(h)));
    case "decision":
      return withFiles(findingsEvidence(openBlocking(h, endSeq), diffOf(graph, goal, versions)));
    default: {
      const one = names.length === 1 ? hashes[names[0]!] : undefined;
      if (one !== undefined) return textEvidence(one);
      // several files: the runtime fills version.text with the combined hash over them (NOTES, kernel readings)
      return { ok: true, version: {}, detail: { files: hashes }, needsTextHash: [...names] };
    }
  }
}

/** The code's diff a findings goal's run saw: the version of its `on:` target that makes code. */
function diffOf(graph: FlatGraph, goal: FlatGoal, versions: Versions): string | undefined {
  for (const t of goal.on) {
    const g = graph.goals.find((x) => x.name === t);
    if (g && rulesOf(g).makes === "code" && versions[t] !== undefined) return versions[t];
  }
  return undefined;
}

/** `record_evidence` for every run that ended ok and has no evidence naming it yet (SPEC §7.4). */
function recordActions(a: Analysis): Action[] {
  const h = a.history;
  const out: Action[] = [];
  const vouched = new Set<string>();
  for (const list of h.evidence.values()) for (const e of list) if (e.data.run !== undefined) vouched.add(e.data.run);
  for (const r of h.runs) {
    if (r.end?.kind !== "ended" || r.end.status !== "ok" || vouched.has(r.run)) continue;
    const goal = a.graph.goals.find((g) => g.name === r.goal);
    if (!goal) continue; // a goal the graph no longer has (after a migration) gets no evidence
    const versions = r.started?.data.versions ?? a.states.get(goal.name)?.versions ?? {};
    const rule = evidenceRule(a.graph, goal, r, h, versions, r.end.seq);
    const action: Extract<Action, { kind: "record_evidence" }> = {
      kind: "record_evidence",
      goal: goal.name,
      run: r.run,
      ok: rule.ok,
      versions,
      version: rule.version,
      detail: rule.detail,
      cause: r.end.seq,
    };
    if (rule.needsTextHash) action.needsTextHash = rule.needsTextHash;
    out.push(action);
  }
  return out;
}

/** Crashes in a row for a goal, not counting those before the last approved escalation. */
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
    if (s.state === "due" && g.keyword === "by") return s;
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

/** The fixed behaviour's escalations, in order; the first that applies (SPEC §7.4). */
function fixedEscalation(a: Analysis, now: number): Action | undefined {
  const h = a.history;
  const limits = a.graph.limits;
  const r = last(h.runs);
  if (r?.end && !escalatedFor(h, r.end.seq)) {
    const end = r.end;
    if (end.kind === "stopped") {
      const t = limits.time !== undefined ? ` (${formatDuration(limits.time, true)})` : "";
      return { kind: "escalate", reason: `run ${r.run} stopped at the time limit${t}`, goal: r.goal, cause: end.seq };
    }
    if (end.kind === "ended" && end.status === "stuck") {
      return { kind: "escalate", reason: `run ${r.run} stuck: ${end.note ?? "no note"}`, goal: r.goal, cause: end.seq };
    }
    if (end.kind === "ended" && end.status === "waiting" && !r.question) {
      return { kind: "escalate", reason: `run ${r.run} ended waiting without a question`, goal: r.goal, cause: end.seq };
    }
    if (end.kind === "crashed" && crashesInARow(h, r.goal) >= 2) {
      return { kind: "escalate", reason: `run ${r.run} crashed twice in a row for ${r.goal}`, goal: r.goal, cause: end.seq };
    }
  }

  // an undo that failed while its goal still doesn't hold (SPEC §7.4): the owner decides; approved, it is tried again
  for (const g of a.graph.goals) {
    const s = a.states.get(g.name)!;
    if (s.state === "holds" || s.state === "off") continue;
    const u = pendingUndo(h, g);
    if (u?.kind !== "failed" || escalatedFor(h, u.finished.seq)) continue;
    const r = u.finished.data.result as Record<string, unknown> | null;
    const text = r && typeof r === "object" && typeof r.error === "string" ? r.error : "failed";
    return { kind: "escalate", reason: `${g.name}: ${doorOf(g).undo!.effect} failed (${text})`, goal: g.name, cause: u.finished.seq };
  }

  for (const g of a.graph.goals) {
    const s = a.states.get(g.name)!;
    if (s.state === "failed" && s.failure && s.failure.rework === undefined) {
      return { kind: "escalate", reason: `${g.name} failed (${s.failure.held.text}), no rework`, goal: g.name, cause: s.failure.held.seq };
    }
  }

  if (limits.wait !== undefined) {
    const approved = lastApprovedEscalation(h);
    for (const g of a.graph.goals) {
      const s = a.states.get(g.name)!;
      if (s.producing?.kind !== "wait") continue;
      const start = Math.max(Date.parse(s.producing.at), approved ? atMs(approved) : -Infinity);
      if (now - start <= limits.wait) continue;
      let reason = `${g.name} waited ${formatDuration(limits.wait)} for ${s.producing.who === "owner" ? "the owner" : "the world"}`;
      if (g.keyword === "observe") {
        const o = observationOf(g);
        const v = latestObserved(h, o.watch);
        if (v) reason += ` (${o.describe(v.data.key, v.data.value)})`;
      }
      return { kind: "escalate", reason, goal: g.name, cause: s.producing.seq };
    }
  }

  if (!activeRun(h)) {
    const c = runCandidate(a);
    if (c?.state === "failed" && reworkLimitReached(a, c)) {
      const f = c.failure!;
      return {
        kind: "escalate",
        reason: `rework limit ${limits.rework} reached: ${c.goal.name} failed (${f.held.text})`,
        goal: c.goal.name,
        cause: f.held.seq,
      };
    }
  }
  return undefined;
}

/** The id of the next run: `<issue>-r<k>`, k counting the issue's runs. */
function nextRun(h: History): string {
  return `${h.issue}-r${h.runs.length + 1}`;
}

/** A crashed run is planned again; an answered question plans its goal again (SPEC §7.4). */
function replanAction(a: Analysis): Action | undefined {
  const h = a.history;
  if (activeRun(h)) return undefined;
  const r = last(h.runs);
  if (r?.end?.kind === "crashed") {
    return { kind: "plan_run", run: nextRun(h), goal: r.goal, reason: `retry after crash of ${r.run}`, rework: false, cause: r.end.seq };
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
      kind: "plan_run",
      run: nextRun(h),
      goal: q.goal,
      reason: `retry after the owner answered ${q.run}`,
      rework: false,
      cause: answer.seq,
    };
  }
  return undefined;
}

/** Step 3: every due goal that isn't a `by:` goal, in graph order (SPEC §7.3). */
function nonAgentActions(a: Analysis): Action[] {
  const h = a.history;
  // live: started, not ended (SPEC §7.3 step 3); a run only planned has no worktree in use yet
  const r = activeRun(h);
  const live = r !== undefined && runPhase(r) === "live";
  const out: Action[] = [];
  let doorTaken = false;
  for (const g of a.graph.goals) {
    const s = a.states.get(g.name)!;
    if (s.state !== "due") continue;
    switch (g.keyword) {
      case "check":
        out.push({ kind: "run_check", goal: g.name, check: g.target, versions: s.versions });
        break;
      case "door": {
        const d = doorOf(g);
        if (doorTaken || (d.touchesWorktree && live)) break;
        doorTaken = true;
        out.push({
          kind: "cross_door",
          goal: g.name,
          door: g.target,
          key: doorKey(h.issue, g.name, requested(h, g.name, false) + 1),
          params: (g.with ?? {}) as Record<string, Json>,
          versions: s.versions,
          touchesWorktree: d.touchesWorktree,
        });
        break;
      }
      case "approve":
        out.push({ kind: "ask", goal: g.name, versions: s.versions });
        break;
      case "observe": {
        if (!s.awaitWorld) break;
        const o = observationOf(g);
        const v = latestObserved(h, o.watch);
        if (!v) break;
        out.push({ kind: "wait", goal: g.name, versions: { [o.watch]: valueText(v.data.value) } });
        break;
      }
      case "by":
        break;
    }
  }
  return out;
}

/**
 * What calls for an undo (SPEC §7.4, ruling R20): a goal in the door goal's needs closure (what it needs or is `on:`,
 * directly or through others) stopped holding (due, stale included; producing; blocked; or failed; `off` doesn't
 * count), or a rework run is planned or live for one of them. A base move under a ready PR is one: the PR goes to
 * draft before the catch-up and the tests.
 */
function undoCalledFor(a: Analysis, goal: string): boolean {
  const up = a.upstream(goal);
  for (const n of up) {
    const st = a.states.get(n)?.state;
    if (st !== undefined && st !== "holds" && st !== "off") return true;
  }
  const r = activeRun(a.history);
  return r !== undefined && up.has(r.goal) && (r.rework || r.from !== undefined);
}

/**
 * Fixed behaviour (SPEC §7.4): a door goal whose last crossing went through and was not undone, and which no longer
 * holds because a goal in its needs closure stopped holding or is being reworked (`undoCalledFor`), has its effect taken back
 * by its module's undo. One per step, in graph order. It goes before an open escalation: it takes an effect back, it
 * doesn't go on.
 */
function undoAction(a: Analysis): Action | undefined {
  const h = a.history;
  const r = activeRun(h);
  const live = r !== undefined && runPhase(r) === "live";
  for (const g of a.graph.goals) {
    const s = a.states.get(g.name)!;
    if (s.state === "holds" || s.state === "producing" || s.state === "off") continue;
    if (pendingUndo(h, g)?.kind !== "owed" || !undoCalledFor(a, g.name)) continue;
    const d = doorOf(g);
    if (d.touchesWorktree && live) continue;
    return {
      kind: "cross_door",
      goal: g.name,
      door: g.target,
      key: undoKey(h.issue, g.name, requested(h, g.name, true) + 1),
      params: (g.with ?? {}) as Record<string, Json>,
      versions: s.versions,
      touchesWorktree: d.touchesWorktree,
      undo: true,
    };
  }
  return undefined;
}

/** Step 4: plan one run, if none is planned or live (SPEC §7.3). */
function planAction(a: Analysis): Action | undefined {
  const h = a.history;
  if (activeRun(h)) return undefined;
  const c = runCandidate(a);
  if (!c) return undefined;
  const run = nextRun(h);
  if (c.state === "due") {
    return { kind: "plan_run", run, goal: c.goal.name, reason: c.dueReason ?? "due", rework: false };
  }
  const f = c.failure!;
  const target = f.rework!;
  const from = target === c.goal.name ? {} : { from: c.goal.name };
  if (!f.counted) {
    // a rejected approval: a failure whose rework doesn't count against the limit (SPEC §7.2)
    return {
      kind: "plan_run",
      run,
      goal: target,
      ...from,
      reason: `rejected (${JSON.stringify(f.held.text)}), rework not counted`,
      rework: false,
      cause: f.held.seq,
    };
  }
  const limit = a.graph.limits.rework;
  const k = reworkCount(h) + 1;
  return {
    kind: "plan_run",
    run,
    goal: target,
    ...from,
    reason: `failed (${f.held.text}), rework ${k}${limit !== undefined ? ` of ${limit}` : ""}`,
    rework: true,
    cause: f.held.seq,
  };
}

/** `step(entries, graph, now) → actions` (SPEC §7.3). */
export function step(entries: readonly Entry[], graph: FlatGraph, now: Now): Action[] {
  const h = readHistory(entries);
  if (h.closed) return [];
  if (skippedAtStart(h, graph)) return [{ kind: "close", reason: "skipped" }];
  const a = analyze(h, graph);

  // 1. a done goal holds, judged on its own evidence (NOTES: done on own evidence): a done goal whose evidence holds
  // at the current versions closes even while a goal it stands on went stale (merging moves the base)
  for (const d of graph.done) {
    const g = graph.goals.find((x) => x.name === d);
    if (g && ownEvidenceHolds(a, g)) return [{ kind: "close", reason: d }];
  }

  // the issue left the tracker's list (closed or unassigned on GitHub, its file gone): after a done goal, so a merge
  // whose `Closes #<n>` closed the issue still closes by the done goal; before an escalation and fixed behaviour (rebuild-rulings R18)
  if (leftTheList(h)) return [{ kind: "close", reason: "withdrawn" }];

  // an escalation decided: rejected closes; approved resets (derived from the journal)
  if (escalationDecision(h)?.data.verdict === "reject") return [{ kind: "close", reason: "abandoned" }];

  // 2. fixed behaviour
  const records = recordActions(a);
  if (records.length > 0) return records;
  const undo = undoAction(a);
  if (undo) return [undo];
  const open = openEscalation(h);
  if (open) {
    // while one is open nothing else is planned or crossed; its wait is written once
    const asked = (h.waiting.get("escalation") ?? []).some((w) => w.seq > open.seq);
    return asked ? [] : [{ kind: "ask", goal: "escalation", versions: {} }];
  }
  const esc = fixedEscalation(a, nowMs(now));
  // the runtime executes `escalate` as both `escalated` and `waiting { goal: escalation }` (SPEC §7.4)
  if (esc) return [esc];
  const replan = replanAction(a);
  if (replan) return [replan];

  // 3. goals that aren't by: goals; 4. one run
  const actions = nonAgentActions(a);
  const plan = planAction(a);
  if (plan) actions.push(plan);
  return actions;
}

/** Goal states for a journal under a graph (SPEC §7.1), for status, `why` and the runtime's observations. */
export function deriveStates(entries: readonly Entry[], graph: FlatGraph, _now?: Now): Map<string, GoalState> {
  return analyze(readHistory(entries), graph).states;
}

/** The same as `deriveStates`, without a time. */
export function goalStates(entries: readonly Entry[], graph: FlatGraph): Map<string, GoalState> {
  return deriveStates(entries, graph);
}
