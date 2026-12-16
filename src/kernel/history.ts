/**
 * One pass over an issue's journal (SPEC §6) into the indexes the kernel reads. Pure.
 * Nothing here decides; it only says what the journal shows.
 */
import { POLICY_LABEL_PREFIX, type Entry, type EntryOf, type FlatGraph } from "../schema/index.ts";

/** What the kernel reads of the world besides the waits' own values (SPEC §12: the tracker, the base, the branch). */
export const OBSERVED = { issue: "issue", base: "base", branch: "branch" } as const;

export type RunEnd =
  | { kind: "ended"; seq: number; at: string; status: "ok" | "waiting" | "stuck"; note?: string; files?: Record<string, string> }
  | { kind: "crashed"; seq: number; at: string }
  | { kind: "stopped"; seq: number; at: string; reason: EntryOf<"run.stopped">["data"]["reason"] };

/** A run as the journal shows it: planned, live, or how it ended. */
export type RunStatus = "planned" | "live" | "ok" | "waiting" | "stuck" | "crashed" | "stopped";

export interface RunInfo {
  run: string;
  /** The goal the run works on (SPEC §6 `run.planned.goal`). */
  goal: string;
  /** The goal whose failure sent it, when another (SPEC §6 `run.planned.from`). */
  from?: string;
  /** Whether it counts against the rework limit (SPEC §7.2). */
  rework: boolean;
  reason: string;
  /** The goal's `by:` name as written, once started (SPEC §3). */
  executor?: string;
  /** When it ended, crashed or was stopped. */
  endedAt?: string;
  /** Each delivered file's sha256, from `run.ended ok` (SPEC §6). */
  files?: Record<string, string>;
  planned: EntryOf<"run.planned">;
  started?: EntryOf<"run.started">;
  end?: RunEnd;
  /** The last `question.asked` this run wrote. */
  question?: EntryOf<"question.asked">;
}

export interface History {
  issue: string;
  entries: readonly Entry[];
  lastSeq: number;
  started?: EntryOf<"issue.started">;
  closed?: EntryOf<"issue.closed">;
  /** The graph the issue runs under: the latest `policy.migrated` or `policy.swapped`, else `issue.started`. */
  pinned?: FlatGraph;
  swapped: EntryOf<"policy.swapped">[];
  /** The latest `observed issue` at which the started issue, idle before it, could run again. */
  returnedFromIdle?: EntryOf<"observed">;
  runs: RunInfo[];
  runById: Map<string, RunInfo>;
  evidence: Map<string, EntryOf<"evidence">[]>;
  actionRequested: Map<string, EntryOf<"action.requested">[]>;
  actionFinished: Map<string, EntryOf<"action.finished">[]>;
  /** By goal; `escalation` included. */
  decided: Map<string, EntryOf<"decided">[]>;
  /** By goal; `escalation` included. */
  waiting: Map<string, EntryOf<"waiting">[]>;
  /** By the `observed` entry's name. */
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
    issue: entries[0]?.issue ?? "",
    entries,
    lastSeq: entries.length === 0 ? 0 : entries[entries.length - 1]!.seq,
    runs: [],
    runById: new Map(),
    evidence: new Map(),
    actionRequested: new Map(),
    actionFinished: new Map(),
    decided: new Map(),
    waiting: new Map(),
    observed: new Map(),
    swapped: [],
    escalated: [],
    answered: [],
    raised: [],
    resolved: [],
  };
  const runOf = (e: Entry): RunInfo | undefined => {
    const id = e.run ?? (e.author.startsWith("agent:") ? e.author.slice(6) : undefined);
    return id === undefined ? undefined : h.runById.get(id);
  };
  // the first end wins: a run ends once (a later end entry for it changes nothing)
  const end = (r: RunInfo | undefined, how: RunEnd): void => {
    if (!r || r.end) return;
    r.end = how;
    r.endedAt = how.at;
  };
  let idle = false;
  const judge = (): void => {
    if (!h.started || !h.pinned) return;
    idle = !runsUnder(latestObserved(h, OBSERVED.issue)?.data.value, h.started.data.owner, h.pinned.policy);
  };
  for (const e of entries) {
    switch (e.kind) {
      case "issue.started":
        h.started = e;
        h.pinned = e.data.graph;
        judge();
        break;
      case "policy.migrated":
        h.pinned = e.data.graph;
        break;
      case "policy.swapped":
        h.pinned = e.data.graph;
        h.swapped.push(e);
        judge();
        break;
      case "issue.closed":
        h.closed = e;
        break;
      case "run.planned": {
        const r: RunInfo = {
          run: e.data.run,
          goal: e.data.goal,
          rework: e.data.rework,
          reason: e.data.reason,
          planned: e,
        };
        if (e.data.from !== undefined) r.from = e.data.from;
        h.runs.push(r);
        h.runById.set(r.run, r);
        break;
      }
      case "run.started": {
        const r = h.runById.get(e.data.run);
        if (r && !r.started) {
          r.started = e;
          r.executor = e.data.executor;
        }
        break;
      }
      case "run.crashed":
        end(h.runById.get(e.data.run), { kind: "crashed", seq: e.seq, at: e.at });
        break;
      case "run.stopped":
        end(h.runById.get(e.data.run), { kind: "stopped", seq: e.seq, at: e.at, reason: e.data.reason });
        break;
      case "run.ended": {
        const how: RunEnd = { kind: "ended", seq: e.seq, at: e.at, status: e.data.status };
        if (e.note !== undefined) how.note = e.note;
        if (e.data.files !== undefined) how.files = e.data.files;
        const r = runOf(e);
        const fresh = r !== undefined && !r.end;
        end(r, how);
        if (fresh && e.data.files !== undefined) r.files = e.data.files;
        break;
      }
      case "question.asked": {
        const r = runOf(e);
        if (r) r.question = e;
        break;
      }
      case "evidence":
        push(h.evidence, e.data.goal, e);
        break;
      case "action.requested":
        push(h.actionRequested, e.data.goal, e);
        break;
      case "action.finished":
        push(h.actionFinished, e.data.goal, e);
        break;
      case "decided":
        push(h.decided, e.data.goal, e);
        break;
      case "waiting":
        push(h.waiting, e.data.goal, e);
        break;
      case "observed": {
        push(h.observed, e.data.name, e);
        if (e.data.name !== OBSERVED.issue) break;
        const wasIdle = idle;
        judge();
        if (wasIdle && !idle) h.returnedFromIdle = e;
        break;
      }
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

/** The latest observed value of a name. */
export function latestObserved(h: History, name: string): EntryOf<"observed"> | undefined {
  return last(h.observed.get(name));
}

/** The `observed issue` value the runtime writes when a known issue is missing from a whole tracker list (SPEC §12 step 1). */
export const UNLISTED = { listed: false } as const;

/** Whether an `observed issue` value says the issue left the tracker's list (`{ listed: false }`). */
export function isUnlisted(value: unknown): boolean {
  return value !== null && typeof value === "object" && !Array.isArray(value) && (value as { listed?: unknown }).listed === false;
}

/** Whether the issue's latest `observed issue` says it left the tracker's list: it closes. */
export function leftTheList(h: History): boolean {
  return isUnlisted(latestObserved(h, OBSERVED.issue)?.data.value);
}

/**
 * Whether an `observed issue` value lets the issue run under `policy`: assigned to `owner`, with that one policy
 * label. A value without labels (`{ listed: false }`, a tracker read that gave none) says nothing against it.
 */
export function runsUnder(value: unknown, owner: string, policy: string): boolean {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return true;
  const { labels, assignee } = value as { labels?: unknown; assignee?: unknown };
  if (!Array.isArray(labels)) return true;
  if (assignee !== owner) return false;
  const policyLabels = labels.filter((l) => typeof l === "string" && l.startsWith(POLICY_LABEL_PREFIX));
  return policyLabels.length === 1 && policyLabels[0] === `${POLICY_LABEL_PREFIX}${policy}`;
}

/**
 * Whether the started issue runs by its latest `observed issue`: assigned to the owner, with the one policy label that
 * names its pinned policy. A label naming another policy is a swap, which the runtime pins before the kernel steps.
 */
export function issueRuns(h: History): boolean {
  if (!h.started || !h.pinned) return false;
  return runsUnder(latestObserved(h, OBSERVED.issue)?.data.value, h.started.data.owner, h.pinned.policy);
}

/**
 * A run's phase as the journal shows it: `planned` (run.planned, nothing after), `live` (run.started, no end),
 * `ended` (run.ended, run.crashed or run.stopped; how is `r.end`). What only the state folder knows about a run (its
 * process still there after its end, a launch refused) is the runtime's, not a phase here.
 */
export type RunPhase = "planned" | "live" | "ended";

export function runPhase(r: RunInfo): RunPhase {
  return r.end ? "ended" : r.started ? "live" : "planned";
}

/** A run's status: its phase, with an ended run named by how it ended. Derived from the same entries as its phase. */
export function runStatus(r: RunInfo): RunStatus {
  if (!r.end) return runPhase(r) as "planned" | "live";
  return r.end.kind === "ended" ? r.end.status : r.end.kind;
}

/** An issue's phase: `new` (no issue.started yet), `open`, `closed`. An open escalation is `openEscalation`. */
export type IssuePhase = "new" | "open" | "closed";

export function issuePhase(h: History): IssuePhase {
  return h.closed ? "closed" : h.started ? "open" : "new";
}

/** The latest run, if it is planned or live (no end yet). One run per issue at a time (SPEC §7.3). */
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
  /**
   * `open` (no answer yet) → `answered` (its goal is owed a retry) → `retried` (a run of its goal was planned after
   * the question's run).
   */
  phase: QuestionPhase;
}

export type QuestionPhase = "open" | "answered" | "retried";

/**
 * Every question, oldest first, each paired with its answer. `answered` names no question (SPEC §6), so each one
 * answers the newest question still open when it was written: the one `flaiwheel answer` names in its reply
 * (NOTES.md, Spec questions). An answer with no open question answers nothing.
 */
export function questions(h: History): Question[] {
  const qs: Question[] = [];
  for (const r of h.runs) {
    if (r.end?.kind === "ended" && r.end.status === "waiting" && r.question) qs.push({ run: r, asked: r.question, endSeq: r.end.seq, phase: "open" });
  }
  qs.sort((a, b) => a.endSeq - b.endSeq);
  for (const a of h.answered) {
    let open: Question | undefined;
    for (const q of qs) if (q.endSeq < a.seq && !q.answer) open = q;
    if (open) open.answer = a;
  }
  for (const q of qs) {
    if (!q.answer) continue;
    const at = h.runs.indexOf(q.run);
    q.phase = h.runs.slice(at + 1).some((x) => x.goal === q.run.goal) ? "retried" : "answered";
  }
  return qs;
}

/** Open questions (no answer yet), newest first. */
export function openQuestions(h: History): Question[] {
  return questions(h)
    .filter((q) => q.phase === "open")
    .reverse();
}

/**
 * The latest escalation's state: `none` (never escalated), `open` (no `decided escalation` after it, no swap;
 * `asked` once its `waiting { goal: escalation }` was written), `approved` (it resets: rework count and wait clocks
 * start again), `rejected` (the issue closes `abandoned`) or `swapped` (a swap answered it, as an approval does).
 */
export type EscalationState =
  | { kind: "none" }
  | { kind: "open"; escalated: EntryOf<"escalated">; asked: boolean }
  | { kind: "approved" | "rejected"; escalated: EntryOf<"escalated">; decided: EntryOf<"decided"> }
  | { kind: "swapped"; escalated: EntryOf<"escalated">; swapped: EntryOf<"policy.swapped"> };

export function escalationState(h: History): EscalationState {
  const e = last(h.escalated);
  if (!e) return { kind: "none" };
  const d = (h.decided.get("escalation") ?? []).find((x) => x.seq > e.seq);
  const s = h.swapped.find((x) => x.seq > e.seq);
  if (d && !(s && s.seq < d.seq)) return { kind: d.data.verdict === "approve" ? "approved" : "rejected", escalated: e, decided: d };
  if (s) return { kind: "swapped", escalated: e, swapped: s };
  const asked = (h.waiting.get("escalation") ?? []).some((w) => w.seq > e.seq);
  return { kind: "open", escalated: e, asked };
}

/** The open escalation: the latest `escalated` with no `decided escalation` after it. */
export function openEscalation(h: History): EntryOf<"escalated"> | undefined {
  const s = escalationState(h);
  return s.kind === "open" ? s.escalated : undefined;
}

/** The decision on the latest escalation, if any. */
export function escalationDecision(h: History): EntryOf<"decided"> | undefined {
  const s = escalationState(h);
  return s.kind === "approved" || s.kind === "rejected" ? s.decided : undefined;
}

/** The last approved escalation. */
export function lastApprovedEscalation(h: History): EntryOf<"decided"> | undefined {
  const list = h.decided.get("escalation") ?? [];
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.data.verdict === "approve") return list[i];
  return undefined;
}

/**
 * Where the rework count and the wait clocks start again: the latest of the last approved escalation, the last swap
 * and the `observed issue` at which an idle issue could run again.
 */
export function countsStartAgainAt(h: History): Entry | undefined {
  const points = [lastApprovedEscalation(h), last(h.swapped), h.returnedFromIdle].filter((e): e is NonNullable<typeof e> => e !== undefined);
  return points.reduce<Entry | undefined>((a, b) => (a === undefined || b.seq > a.seq ? b : a), undefined);
}

/**
 * Runs planned with `rework: true` since the counts start again. A run a rejected approval sent, a crash retry and a retry
 * after an answer are planned with `rework: false`, so they don't count.
 */
export function reworkCount(h: History): number {
  const from = countsStartAgainAt(h)?.seq ?? 0;
  return h.runs.filter((r) => r.rework && r.planned.seq > from).length;
}

/** Whether an `escalated` entry about the entry at `seq` (its `cause`) follows it. */
export function escalatedFor(h: History, seq: number): boolean {
  return h.escalated.some((e) => e.seq > seq && e.cause === seq);
}

/**
 * Whether an escalation about the entry at `seq` was approved: the first `decided escalation` or swap after that
 * `escalated` approves it, a swap answering it as an approval does. While it is open, or after it was rejected, false.
 */
export function escalationApprovedFor(h: History, seq: number): boolean {
  const decided = h.decided.get("escalation") ?? [];
  return h.escalated.some((e) => {
    if (e.seq <= seq || e.cause !== seq) return false;
    const d = decided.find((x) => x.seq > e.seq);
    const s = h.swapped.find((x) => x.seq > e.seq);
    if (s && (!d || s.seq < d.seq)) return true;
    return d?.data.verdict === "approve";
  });
}

export function atMs(e: Entry): number {
  return Date.parse(e.at);
}
