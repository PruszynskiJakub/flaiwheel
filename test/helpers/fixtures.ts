import type { Author, EntryKind, FlatGraph } from "../../src/schema/index.ts";

/** The built-in triage policy, flattened (SPEC §4.3). */
export const GRAPH: FlatGraph = {
  policy: "triage",
  source: "built-in triage",
  goals: [
    { name: "answer", kind: "ai", target: "writer", make: ["comment.md"], requires: [], redoWhen: [] },
    { name: "comment", kind: "action", target: "comment", requires: ["answer"], redoWhen: ["answer"] },
  ],
  done: ["comment"],
  limits: { rework: 0, time: 1_800_000 },
};

const SHA = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

/** One valid example per kind: author, data and an optional note. */
export const VALID: Record<EntryKind, { author: Author; data: unknown; note?: string }> = {
  observed: { author: "world", data: { name: "issue", key: "1", value: { labels: [], assignee: null } } },
  "issue.started": {
    author: "runtime",
    data: { policy: "triage", graph: GRAPH, number: 1, title: "Crash on start", owner: "you" },
  },
  "issue.closed": { author: "runtime", data: { reason: "comment" } },
  "policy.migrated": { author: "owner", data: { graph: GRAPH } },
  "policy.swapped": { author: "runtime", data: { from: "story", to: "triage", graph: GRAPH } },
  "run.planned": {
    author: "runtime",
    data: { run: "issue-1-r1", goal: "answer", reason: "due, never produced", rework: false },
  },
  "run.started": {
    author: "runtime",
    data: {
      run: "issue-1-r1",
      goal: "answer",
      executor: "writer",
      harness: "scripted",
      model: null,
      workspace: "copy",
      cwd: "/tmp/x",
      versions: {},
    },
  },
  "run.crashed": { author: "runtime", data: { run: "issue-1-r1" } },
  "run.stopped": { author: "runtime", data: { run: "issue-1-r1", reason: "time" } },
  "run.cost": { author: "runtime", data: { run: "issue-1-r1", tokens: 1200 } },
  "action.requested": {
    author: "runtime",
    data: { action: "open-pr", goal: "pr", key: "issue-1/pr/1", params: { forbid: ["X"] } },
  },
  "action.finished": {
    author: "runtime",
    data: {
      action: "open-pr",
      goal: "pr",
      key: "issue-1/pr/1",
      ok: true,
      result: { summary: "PR #1" },
      replayed: false,
      versions: { description: "h1", $branch: "c1" },
    },
  },
  evidence: {
    author: "runtime",
    data: { goal: "tests", ok: true, versions: { $files: "t1" }, version: {}, detail: { log: "/x.log" } },
  },
  waiting: { author: "runtime", data: { goal: "spec-approved", who: "owner", versions: { spec: "h1" } } },
  escalated: { author: "runtime", data: { reason: "rework limit 2 reached", goal: "review" } },
  "finding.raised": { author: "agent:issue-1-r1", data: { fid: "F1", blocking: true, title: "bad", diff: "d1" } },
  "finding.resolved": { author: "agent:issue-1-r1", data: { fid: "F1", diff: "d2" } },
  "question.asked": { author: "agent:issue-1-r1", data: { question: "which file?" } },
  "run.ended": { author: "agent:issue-1-r1", data: { status: "ok", files: { "comment.md": SHA } } },
  decided: { author: "owner", data: { goal: "spec-approved", verdict: "approve", versions: { spec: "h1" } } },
  answered: { author: "owner", data: { text: "ok.txt" } },
};

/** One invalid data value per kind (author kept valid). */
export const INVALID_DATA: Record<EntryKind, unknown> = {
  observed: { name: "issue", key: "1" },
  "issue.started": { policy: "triage", graph: { ...GRAPH, goals: [] }, number: 1, title: "x", owner: "you" },
  "issue.closed": { reason: "Merged!" },
  "policy.migrated": { graph: {} },
  "policy.swapped": { from: "story", graph: GRAPH },
  "run.planned": { run: "issue-1-r1", goal: "answer", reason: "x", rework: "no" },
  "run.started": { run: "issue-1-r1", goal: "answer", executor: "writer", harness: "scripted", model: null, workspace: "home", cwd: "/", versions: {} },
  "run.crashed": { run: "issue-1-r1", extra: 1 },
  "run.stopped": { run: "issue-1-r1", reason: "crash" },
  "run.cost": { run: "issue-1-r1", tokens: -1 },
  "action.requested": { action: "open-pr", goal: "pr", key: "pr-1", params: {} },
  "action.finished": { action: "open-pr", goal: "pr", key: "issue-1/pr/1", ok: true, result: null, versions: {} },
  evidence: { goal: "tests", ok: true, versions: {}, detail: {} },
  waiting: { goal: "spec-approved", who: "approver", versions: {} },
  escalated: { reason: "" },
  "finding.raised": { fid: "1", blocking: true, title: "bad", diff: "d1" },
  "finding.resolved": { fid: "F1" },
  "question.asked": { question: "" },
  "run.ended": { status: "quiet" },
  decided: { goal: "spec-approved", verdict: "yes", versions: {} },
  answered: {},
};

/** A raw entry of `kind` at seq 3 of issue-1, from VALID, with `over` laid on top. */
export function envelope(kind: EntryKind, over: Record<string, unknown> = {}): Record<string, unknown> {
  const v = VALID[kind];
  return {
    v: 1,
    seq: 3,
    id: "issue-1:3",
    at: "2026-12-04T10:00:00.000Z",
    issue: "issue-1",
    author: v.author,
    kind,
    data: v.data,
    ...(v.note !== undefined ? { note: v.note } : {}),
    ...over,
  };
}
