import type { Author, EntryKind, FlatGraph } from "../../src/schema/index.ts";

export const GRAPH: FlatGraph = {
  policy: "triage",
  sources: ["built-in triage"],
  overlays: [],
  goals: [
    { name: "outcome", producer: { kind: "by", name: "decider" }, on: [], needs: [], source: ["triage"] },
    { name: "labelled", producer: { kind: "door", name: "label" }, on: ["outcome"], needs: [], source: ["triage"] },
  ],
  done: ["labelled"],
  limits: { rework: 0, time: 1_800_000, wait: 259_200_000 },
};

/** One valid example per kind: author, data and an optional note. */
export const VALID: Record<EntryKind, { author: Author; data: unknown; note?: string }> = {
  observed: { author: "world", data: { sensor: "issue", key: "1", value: { labels: ["flaiwheel"] } } },
  "subject.started": {
    author: "runtime",
    data: { policy: "triage", graph: GRAPH, issue: 1, title: "Crash on start", owner: "you" },
  },
  "subject.closed": { author: "runtime", data: { reason: "labelled" } },
  "policy.migrated": { author: "owner", data: { graph: GRAPH } },
  "run.planned": {
    author: "runtime",
    data: { run: "issue-1-r1", goal: "outcome", capability: "decider", reason: "due, never produced", rework: false },
  },
  "run.started": {
    author: "runtime",
    data: {
      run: "issue-1-r1",
      capability: "judge/security",
      harness: "scripted",
      model: null,
      runner: "snapshot",
      cwd: "/tmp/x",
      versions: { code: "abc" },
    },
  },
  "run.crashed": { author: "runtime", data: { run: "issue-1-r1" } },
  "run.stopped": { author: "runtime", data: { run: "issue-1-r1", reason: "time" } },
  "run.cost": { author: "runtime", data: { run: "issue-1-r1", tokens: 1200 } },
  "door.requested": {
    author: "runtime",
    data: { door: "open-pr", goal: "pr", key: "issue-1/pr/1", params: { wall: ["X"] } },
  },
  "door.finished": {
    author: "runtime",
    data: { door: "open-pr", goal: "pr", key: "issue-1/pr/1", ok: true, result: { pr: 1 }, replayed: false, versions: { tree: "t1" } },
  },
  evidence: {
    author: "runtime",
    data: { goal: "tests", ok: true, class: "computed", versions: { tree: "t1" }, product: {}, detail: { log: "/x.log" } },
  },
  waiting: { author: "runtime", data: { goal: "spec-approved", who: "owner", versions: { spec: "h1" } } },
  escalated: { author: "runtime", data: { reason: "rework limit 2 reached", goal: "review" } },
  "finding.raised": { author: "agent:issue-1-r3", data: { fid: "F1", blocking: true, title: "bad", diff: "d1" } },
  "finding.resolved": { author: "agent:issue-1-r5", data: { fid: "F1", diff: "d2" } },
  "outcome.recorded": { author: "agent:issue-1-r1", data: { outcome: "accept" }, note: "clear enough" },
  "question.asked": { author: "agent:issue-1-r1", data: { question: "which file?" } },
  "run.ended": { author: "agent:issue-1-r1", data: { status: "ok" } },
  decided: { author: "owner", data: { goal: "spec-approved", verdict: "approve", versions: { spec: "h1" } } },
  answered: { author: "owner", data: { text: "ok.txt" } },
};

/** One invalid data value per kind (author kept valid). */
export const INVALID_DATA: Record<EntryKind, unknown> = {
  observed: { sensor: "issue", key: "1" },
  "subject.started": { policy: "triage", graph: { ...GRAPH, goals: [] }, issue: 1, title: "x", owner: "you" },
  "subject.closed": { reason: "Merged!" },
  "policy.migrated": { graph: {} },
  "run.planned": { run: "issue-1-r1", goal: "outcome", capability: "planner", reason: "x", rework: false },
  "run.started": { run: "is-1-r1", capability: "judge", harness: "scripted", model: null, runner: "s", cwd: "/", versions: {} },
  "run.crashed": { run: "issue-1-r1", extra: 1 },
  "run.stopped": { run: "issue-1-r1", reason: "crash" },
  "run.cost": { run: "issue-1-r1", tokens: -1 },
  "door.requested": { door: "open-pr", goal: "pr", key: "pr-1", params: {} },
  "door.finished": { door: "open-pr", goal: "pr", key: "issue-1/pr/1", ok: true, result: null, versions: {} },
  evidence: { goal: "tests", ok: true, class: "sealed", versions: {}, product: {}, detail: {} },
  waiting: { goal: "spec-approved", who: "approver", versions: {} },
  escalated: { reason: "" },
  "finding.raised": { fid: "1", blocking: true, title: "bad", diff: "d1" },
  "finding.resolved": { fid: "F1" },
  "outcome.recorded": { outcome: "Maybe!" }, // experiment: any kebab name is a value; the agent command checks the goal's
  "question.asked": { question: "" },
  "run.ended": { status: "quiet" },
  decided: { goal: "spec-approved", verdict: "yes", versions: {} },
  answered: {},
};

export function envelope(kind: EntryKind, over: Record<string, unknown> = {}): Record<string, unknown> {
  const v = VALID[kind];
  return {
    v: 1,
    seq: 3,
    id: "issue-1:3",
    at: "2026-12-04T10:00:00.000Z",
    subject: "issue-1",
    author: v.author,
    kind,
    data: v.data,
    ...(v.note !== undefined ? { note: v.note } : {}),
    ...over,
  };
}
