/**
 * One pass over a subject's journal into the indexes the kernel reads. Pure.
 * Nothing here decides; it only says what the journal shows.
 */
import type { CapabilityRef, Entry, EntryOf, FlatGraph } from "../schema/index.ts";

/** Sensors the kernel reads besides the observe goals' own (SPEC §12: the tracker, the base, the branch head). */
export const SENSOR = { issue: "issue", base: "base", branch: "branch" } as const;

export type RunEnd =
  | { kind: "ended"; seq: number; status: "ok" | "waiting" | "stuck"; note?: string }
  | { kind: "crashed"; seq: number }
  | { kind: "stopped"; seq: number };

export interface RunInfo {
  run: string;
  goal: string;
  capability: CapabilityRef;
  rework: boolean;
  reason: string;
  planned: EntryOf<"run.planned">;
  started?: EntryOf<"run.started">;
  end?: RunEnd;
  /** The last `question.asked` this run wrote. */
  question?: EntryOf<"question.asked">;
  /** The run's `outcome.recorded` (decider). */
  outcome?: EntryOf<"outcome.recorded">;
}

export interface History {
  subject: string;
  entries: readonly Entry[];
  lastSeq: number;
  started?: EntryOf<"subject.started">;
  closed?: EntryOf<"subject.closed">;
  /** The graph the subject runs under: the latest `policy.migrated`, else `subject.started`. */
  pinned?: FlatGraph;
  runs: RunInfo[];
  runById: Map<string, RunInfo>;
  evidence: Map<string, EntryOf<"evidence">[]>;
  doorRequested: Map<string, EntryOf<"door.requested">[]>;
  doorFinished: Map<string, EntryOf<"door.finished">[]>;
  /** By goal; `escalation` included. */
  decided: Map<string, EntryOf<"decided">[]>;
  /** By goal; `escalation` included. */
  waiting: Map<string, EntryOf<"waiting">[]>;
  observed: Map<string, EntryOf<"observed">[]>;
  escalated: EntryOf<"escalated">[];
  answered: EntryOf<"answered">[];
  raised: EntryOf<"finding.raised">[];
  resolved: EntryOf<"finding.resolved">[];
}

function push<K, V>(m: Map<K, V[]>, k: K, v: V): void {
  const list = m.get(k);
  if (list) list.push(v);
  else m.set(k, [v]);
}

export function readHistory(entries: readonly Entry[]): History {
  const h: History = {
    subject: entries[0]?.subject ?? "",
    entries,
    lastSeq: entries.length === 0 ? 0 : entries[entries.length - 1]!.seq,
    runs: [],
    runById: new Map(),
    evidence: new Map(),
    doorRequested: new Map(),
    doorFinished: new Map(),
    decided: new Map(),
    waiting: new Map(),
    observed: new Map(),
    escalated: [],
    answered: [],
    raised: [],
    resolved: [],
  };
  const runOf = (e: Entry): RunInfo | undefined => {
    const id = e.run ?? (e.author.startsWith("agent:") ? e.author.slice(6) : undefined);
    return id === undefined ? undefined : h.runById.get(id);
  };
  for (const e of entries) {
    switch (e.kind) {
      case "subject.started":
        h.started = e;
        h.pinned = e.data.graph;
        break;
      case "policy.migrated":
        h.pinned = e.data.graph;
        break;
      case "subject.closed":
        h.closed = e;
        break;
      case "run.planned": {
        const r: RunInfo = {
          run: e.data.run,
          goal: e.data.goal,
          capability: e.data.capability,
          rework: e.data.rework,
          reason: e.data.reason,
          planned: e,
        };
        h.runs.push(r);
        h.runById.set(r.run, r);
        break;
      }
      case "run.started": {
        const r = h.runById.get(e.data.run);
        if (r) r.started = e;
        break;
      }
      case "run.crashed": {
        const r = h.runById.get(e.data.run);
        if (r && !r.end) r.end = { kind: "crashed", seq: e.seq };
        break;
      }
      case "run.stopped": {
        const r = h.runById.get(e.data.run);
        if (r && !r.end) r.end = { kind: "stopped", seq: e.seq };
        break;
      }
      case "run.ended": {
        const r = runOf(e);
        if (r && !r.end) {
          r.end = { kind: "ended", seq: e.seq, status: e.data.status, ...(e.note !== undefined ? { note: e.note } : {}) };
        }
        break;
      }
      case "question.asked": {
        const r = runOf(e);
        if (r) r.question = e;
        break;
      }
      case "outcome.recorded": {
        const r = runOf(e);
        if (r) r.outcome = e;
        break;
      }
      case "evidence":
        push(h.evidence, e.data.goal, e);
        break;
      case "door.requested":
        push(h.doorRequested, e.data.goal, e);
        break;
      case "door.finished":
        push(h.doorFinished, e.data.goal, e);
        break;
      case "decided":
        push(h.decided, e.data.goal, e);
        break;
      case "waiting":
        push(h.waiting, e.data.goal, e);
        break;
      case "observed":
        push(h.observed, e.data.sensor, e);
        break;
      case "escalated":
        h.escalated.push(e);
        break;
      case "answered":
        h.answered.push(e);
        break;
      case "finding.raised":
        h.raised.push(e);
        break;
      case "finding.resolved":
        h.resolved.push(e);
        break;
      case "run.cost":
        break;
    }
  }
  return h;
}

export function last<T>(list: readonly T[] | undefined): T | undefined {
  return list && list.length > 0 ? list[list.length - 1] : undefined;
}

/** The latest observed value of a sensor. */
export function latestObserved(h: History, sensor: string): EntryOf<"observed"> | undefined {
  return last(h.observed.get(sensor));
}

/**
 * A run's phase as the journal shows it: `planned` (run.planned, nothing after), `live` (run.started, no end),
 * `ended` (run.ended, run.crashed or run.stopped; how is `r.end`). What only the home knows about a run (its
 * process still there after its end, a launch refused) is the runtime's, not a phase here.
 */
export type RunPhase = "planned" | "live" | "ended";

export function runPhase(r: RunInfo): RunPhase {
  return r.end ? "ended" : r.started ? "live" : "planned";
}

/** A subject's phase: `new` (no subject.started yet), `open`, `closed`. An open escalation is `openEscalation`. */
export type SubjectPhase = "new" | "open" | "closed";

export function subjectPhase(h: History): SubjectPhase {
  return h.closed ? "closed" : h.started ? "open" : "new";
}

/** The latest run, if it is planned or live (no end yet). One run per subject at a time (SPEC §7.3). */
export function activeRun(h: History): RunInfo | undefined {
  const r = last(h.runs);
  return r && runPhase(r) !== "ended" ? r : undefined;
}

/** A run that ended `waiting` after `question.asked` (SPEC §7.4), and the `answered` that answers it, if any. */
export interface Question {
  run: RunInfo;
  /** The run's last `question.asked`. */
  asked: EntryOf<"question.asked">;
  /** The seq of its `run.ended waiting`: from here on it waits for an answer. */
  endSeq: number;
  answer?: EntryOf<"answered">;
}

/**
 * Every question, oldest first, each paired with its answer. `answered` names no question (SPEC §6), so each one
 * answers the latest question still open when it was written: the one `flaiwheel answer` names in its reply
 * (NOTES.md, Spec questions). An answer with no open question answers nothing.
 */
export function questions(h: History): Question[] {
  const qs: Question[] = [];
  for (const r of h.runs) {
    if (r.end?.kind === "ended" && r.end.status === "waiting" && r.question) qs.push({ run: r, asked: r.question, endSeq: r.end.seq });
  }
  qs.sort((a, b) => a.endSeq - b.endSeq);
  for (const a of h.answered) {
    let open: Question | undefined;
    for (const q of qs) if (q.endSeq < a.seq && !q.answer) open = q;
    if (open) open.answer = a;
  }
  return qs;
}

/** Open questions (no answer yet), newest first. */
export function openQuestions(h: History): Question[] {
  return questions(h)
    .filter((q) => !q.answer)
    .reverse();
}

/** The open escalation: the latest `escalated` with no `decided escalation` after it. */
export function openEscalation(h: History): EntryOf<"escalated"> | undefined {
  const e = last(h.escalated);
  if (!e) return undefined;
  const d = last(h.decided.get("escalation"));
  return d && d.seq > e.seq ? undefined : e;
}

/** The decision on the latest escalation, if any. */
export function escalationDecision(h: History): EntryOf<"decided"> | undefined {
  const e = last(h.escalated);
  const d = last(h.decided.get("escalation"));
  return e && d && d.seq > e.seq ? d : undefined;
}

/** The last approved escalation: rework count and wait clocks start after it (SPEC §7.2, §7.4). */
export function lastApprovedEscalation(h: History): EntryOf<"decided"> | undefined {
  const list = h.decided.get("escalation") ?? [];
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.data.verdict === "approve") return list[i];
  return undefined;
}

/** Runs planned with `rework: true` since the last approved escalation (SPEC §7.2). */
export function reworkCount(h: History): number {
  const from = lastApprovedEscalation(h)?.seq ?? 0;
  return h.runs.filter((r) => r.rework && r.planned.seq > from).length;
}

/** Whether an `escalated` entry about the entry at `seq` (its `cause`) follows it. */
export function escalatedFor(h: History, seq: number): boolean {
  return h.escalated.some((e) => e.seq > seq && e.cause === seq);
}

/**
 * Whether an escalation about the entry at `seq` was approved: the first `decided escalation` after that
 * `escalated` approves it. While it is open, or after it was rejected, false.
 */
export function escalationApprovedFor(h: History, seq: number): boolean {
  const decided = h.decided.get("escalation") ?? [];
  return h.escalated.some((e) => {
    if (e.seq <= seq || e.cause !== seq) return false;
    return decided.find((d) => d.seq > e.seq)?.data.verdict === "approve";
  });
}

export function atMs(e: Entry): number {
  return Date.parse(e.at);
}
