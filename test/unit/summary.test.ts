/**
 * The printed line of each journal entry (SPEC §12, GOLDENS.md transcripts): `<issue>:<seq> <author> <kind> <summary>`.
 * Journals are built by hand from the GOLDENS lines, with the goldens' normalised ids written in raw.
 */
import { describe, expect, test } from "bun:test";
import { entryLine, type SummaryContext } from "../../src/runtime/summary.ts";
import { validateEntry, type Author, type Entry, type EntryKind, type FlatGraph } from "../../src/schema/index.ts";
import { storyGraph, triageGraph } from "../helpers/kernel-sim.ts";

class J {
  entries: Entry[] = [];
  constructor(
    readonly issue = "issue-1",
    readonly ctx: SummaryContext = { treeOfCommit: (sha) => (sha === "C0" ? "T0" : undefined) },
  ) {}
  add(kind: EntryKind, author: Author, data: unknown, opts: { note?: string; run?: string; cause?: number } = {}): string {
    const seq = this.entries.length + 1;
    const raw: Record<string, unknown> = { v: 1, seq, id: `${this.issue}:${seq}`, at: "2026-12-04T10:00:00.000Z", issue: this.issue, author, kind, data };
    if (opts.note !== undefined) raw.note = opts.note;
    if (opts.run !== undefined) raw.run = opts.run;
    if (opts.cause !== undefined) raw.cause = opts.cause;
    const r = validateEntry(raw);
    if (!r.ok) throw new Error(`invalid ${kind}: ${r.error}`);
    this.entries.push(r.entry);
    return entryLine(this.entries, r.entry, this.ctx);
  }
  started(graph: FlatGraph, title: string, number = 1): string {
    return this.add("issue.started", "runtime", { policy: graph.policy, graph, number, title, owner: "you" });
  }
}

describe("story-happy (GOLDENS 1)", () => {
  test("every line of the first ticks", () => {
    const j = new J();
    const g = storyGraph();
    expect(j.add("observed", "world", { name: "issue", key: "1", value: { labels: ["flaiwheel"], assignee: "you" } })).toBe(
      "issue-1:1 world observed issue #1 (labels flaiwheel, assignee you)",
    );
    expect(j.started(g, "Add ok file")).toBe('issue-1:2 runtime issue.started story "Add ok file" (issue #1, 12 goals pinned)');
    expect(j.add("observed", "world", { name: "base", key: "main", value: "C0" })).toBe("issue-1:3 world observed base main C0");
    expect(j.add("run.planned", "runtime", { run: "issue-1-r1", goal: "spec", reason: "due, never produced", rework: false })).toBe(
      "issue-1:4 runtime run.planned issue-1-r1 spec: due, never produced",
    );
    const started = { goal: "spec", executor: "writer", harness: "scripted", model: null, workspace: "copy", cwd: "/c", versions: {} };
    expect(j.add("run.started", "runtime", { run: "issue-1-r1", ...started })).toBe(
      "issue-1:5 runtime run.started issue-1-r1 spec by writer (scripted, copy at T0)",
    );
    expect(j.add("run.ended", "agent:issue-1-r1", { status: "ok", files: { "spec.md": "a".repeat(64) } })).toBe("issue-1:6 agent:issue-1-r1 run.ended ok");
    expect(
      j.add("evidence", "runtime", { goal: "spec", ok: true, versions: {}, version: { text: "H1" }, detail: {}, run: "issue-1-r1" }, { cause: 6 }),
    ).toBe("issue-1:7 runtime evidence spec ok · text H1 (issue-1-r1)");
    expect(j.add("waiting", "runtime", { goal: "spec-approved", who: "owner", versions: { spec: "H1" } })).toBe(
      "issue-1:8 runtime waiting spec-approved for owner · spec H1",
    );
    j.add("decided", "owner", { goal: "spec-approved", verdict: "approve", versions: { spec: "H1" } });
    j.add("run.planned", "runtime", { run: "issue-1-r2", goal: "code", reason: "due, never produced", rework: false });
    expect(
      j.add("run.started", "runtime", { ...started, run: "issue-1-r2", goal: "code", executor: "coder", workspace: "worktree", versions: { "spec-approved": "issue-1:9" } }),
    ).toBe("issue-1:11 runtime run.started issue-1-r2 code by coder (scripted, worktree at T0)");
    // a check the agent asked for: the envelope names the run, the data doesn't
    expect(
      j.add("evidence", "runtime", { goal: "tests", ok: true, versions: { $files: "T1" }, version: {}, detail: { log: "/l" } }, { run: "issue-1-r2" }),
    ).toBe("issue-1:12 runtime evidence tests ok · tree T1 (asked by issue-1-r2)");
    j.add("run.ended", "agent:issue-1-r2", { status: "ok" });
    expect(j.add("observed", "world", { name: "branch", key: "story/issue-1", value: { diff: "D1", tree: "T1", head: "C1", paths: ["ok.txt"], size: 1 } })).toBe(
      "issue-1:14 world observed branch story/issue-1 · D1 T1",
    );
    expect(
      j.add("evidence", "runtime", { goal: "code", ok: true, versions: { "spec-approved": "issue-1:9" }, version: { diff: "D1", tree: "T1", head: "C1" }, detail: {}, run: "issue-1-r2" }),
    ).toBe("issue-1:15 runtime evidence code ok · D1 T1 (issue-1-r2)");
    j.add("run.planned", "runtime", { run: "issue-1-r3", goal: "review", reason: "due, never produced", rework: false });
    // a copy after the branch exists is at the branch's tree
    expect(j.add("run.started", "runtime", { ...started, run: "issue-1-r3", goal: "review", executor: "reviewer", versions: { $change: "D1" } })).toBe(
      "issue-1:17 runtime run.started issue-1-r3 review by reviewer (scripted, copy at T1)",
    );
    j.add("run.ended", "agent:issue-1-r3", { status: "ok" });
    expect(
      j.add("evidence", "runtime", { goal: "review", ok: true, versions: { $change: "D1" }, version: {}, detail: { diff: "D1", open: [] }, run: "issue-1-r3" }),
    ).toBe("issue-1:19 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)");
    // a check the policy ran itself: no `asked by`
    expect(j.add("evidence", "runtime", { goal: "tests", ok: true, versions: { $files: "T2" }, version: {}, detail: { log: "/l" } })).toBe(
      "issue-1:20 runtime evidence tests ok · tree T2",
    );
  });

  test("actions, observations of the PR, waits and the close", () => {
    const j = new J();
    j.started(storyGraph(), "Add ok file");
    expect(j.add("action.requested", "runtime", { action: "open-pr", goal: "pr", key: "issue-1/pr/1", params: {} })).toBe(
      "issue-1:2 runtime action.requested open-pr issue-1/pr/1",
    );
    expect(
      j.add("action.finished", "runtime", { action: "open-pr", goal: "pr", key: "issue-1/pr/1", ok: true, result: { summary: "PR #1 (draft) at T1" }, replayed: false, versions: {} }),
    ).toBe("issue-1:3 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1");
    expect(
      j.add("action.finished", "runtime", { action: "open-pr", goal: "pr", key: "issue-1/pr/1", ok: true, result: { summary: "PR #1 (draft) at T1" }, replayed: true, versions: {} }),
    ).toBe("issue-1:4 runtime action.finished open-pr issue-1/pr/1 ok · PR #1 (draft) at T1 (replayed)");
    expect(
      j.add("action.finished", "runtime", {
        action: "open-pr",
        goal: "pr",
        key: "issue-1/pr/1",
        ok: false,
        result: { error: 'forbidden word "INTERNAL-ONLY" in notes.txt' },
        replayed: false,
        versions: {},
      }),
    ).toBe('issue-1:5 runtime action.finished open-pr issue-1/pr/1 failed · forbidden word "INTERNAL-ONLY" in notes.txt');
    expect(j.add("observed", "world", { name: "pr-comments", key: "1", value: { open: [] } })).toBe("issue-1:6 world observed pr-comments #1 · 0 open");
    expect(j.add("observed", "world", { name: "pr-comments", key: "1", value: { open: ["c1"] } })).toBe("issue-1:7 world observed pr-comments #1 · 1 open (c1)");
    expect(j.add("waiting", "runtime", { goal: "comments", who: "world", versions: { "pr-comments": JSON.stringify({ open: ["c1"] }) } })).toBe(
      "issue-1:8 runtime waiting comments for world · c1 open",
    );
    expect(j.add("observed", "world", { name: "pr-merged", key: "1", value: "open" })).toBe("issue-1:9 world observed pr-merged #1 · open");
    expect(j.add("waiting", "runtime", { goal: "merged", who: "world", versions: { "pr-merged": "open" } })).toBe("issue-1:10 runtime waiting merged for world · PR #1");
    expect(j.add("waiting", "runtime", { goal: "ready-approved", who: "owner", versions: { $change: "D1" } })).toBe(
      "issue-1:11 runtime waiting ready-approved for owner · diff D1",
    );
    expect(j.add("escalated", "runtime", { reason: "rework limit 1 reached: review failed (F1 open)" })).toBe(
      "issue-1:12 runtime escalated rework limit 1 reached: review failed (F1 open)",
    );
    expect(j.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} })).toBe("issue-1:13 runtime waiting escalation for owner");
    expect(j.add("issue.closed", "runtime", { reason: "merged" })).toBe("issue-1:14 runtime issue.closed merged");
  });

  test("CI at the PR's head (GOLDENS 19): failed names, no CI yet, pending names, how many passed", () => {
    const j = new J();
    j.started(storyGraph(), "Add ok file");
    const ci = (runs: { name: string; state: string }[]) => ({ head: "C1", runs });
    expect(j.add("observed", "world", { name: "pr-ci", key: "1", value: ci([]) })).toBe("issue-1:2 world observed pr-ci #1 · no CI yet at C1");
    expect(j.add("waiting", "runtime", { goal: "ci", who: "world", versions: { "pr-ci": JSON.stringify(ci([])) } })).toBe(
      "issue-1:3 runtime waiting ci for world · no CI yet at C1",
    );
    expect(j.add("observed", "world", { name: "pr-ci", key: "1", value: ci([{ name: "e2e", state: "pending" }, { name: "lint", state: "passed" }]) })).toBe(
      "issue-1:4 world observed pr-ci #1 · e2e pending at C1",
    );
    expect(
      j.add("observed", "world", { name: "pr-ci", key: "1", value: ci([{ name: "e2e", state: "failed" }, { name: "unit", state: "failed" }, { name: "lint", state: "pending" }]) }),
    ).toBe("issue-1:5 world observed pr-ci #1 · e2e, unit failed at C1");
    expect(j.add("observed", "world", { name: "pr-ci", key: "1", value: ci([{ name: "e2e", state: "passed" }, { name: "lint", state: "passed" }]) })).toBe(
      "issue-1:6 world observed pr-ci #1 · 2 passed at C1",
    );
    // a value of another shape prints as it is
    expect(j.add("observed", "world", { name: "pr-ci", key: "1", value: "odd" })).toBe("issue-1:7 world observed pr-ci 1 · odd");
  });

  test("findings, a failed review, rework runs, crash, stop", () => {
    const j = new J();
    j.started(storyGraph(), "Add ok file");
    expect(j.add("finding.raised", "agent:issue-1-r3", { fid: "F1", blocking: true, title: "ok.txt has no trailing newline check", diff: "D1" })).toBe(
      'issue-1:2 agent:issue-1-r3 finding.raised F1 blocking "ok.txt has no trailing newline check" at D1',
    );
    expect(j.add("finding.raised", "agent:issue-1-r3", { fid: "F2", blocking: false, title: "a note", diff: "D1" })).toBe(
      'issue-1:3 agent:issue-1-r3 finding.raised F2 note "a note" at D1',
    );
    expect(
      j.add("evidence", "runtime", { goal: "review", ok: false, versions: { $change: "D1" }, version: {}, detail: { diff: "D1", open: ["F1"] }, run: "issue-1-r3" }),
    ).toBe("issue-1:4 runtime evidence review failed · diff D1, 1 open blocking finding: F1 (issue-1-r3)");
    expect(j.add("run.planned", "runtime", { run: "issue-1-r4", goal: "code", reason: "failed (F1 open), rework 1 of 2", rework: true, from: "review" })).toBe(
      "issue-1:5 runtime run.planned issue-1-r4 code from review: failed (F1 open), rework 1 of 2",
    );
    expect(j.add("finding.resolved", "agent:issue-1-r5", { fid: "F1", diff: "D2" })).toBe("issue-1:6 agent:issue-1-r5 finding.resolved F1 at D2");
    expect(j.add("run.crashed", "runtime", { run: "issue-1-r2" })).toBe("issue-1:7 runtime run.crashed issue-1-r2");
    expect(j.add("run.stopped", "runtime", { run: "issue-1-r2", reason: "time" })).toBe("issue-1:8 runtime run.stopped issue-1-r2 time");
    // run.ended: its status only, no note and no file hashes
    expect(j.add("run.ended", "agent:issue-1-r6", { status: "stuck" }, { note: "cannot build" })).toBe("issue-1:9 agent:issue-1-r6 run.ended stuck");
    expect(j.add("run.ended", "agent:issue-1-r7", { status: "waiting" })).toBe("issue-1:10 agent:issue-1-r7 run.ended waiting");
    // R18: the issue left the tracker's list; a live run stops with the close
    expect(j.add("observed", "world", { name: "issue", key: "1", value: { listed: false } })).toBe("issue-1:11 world observed issue #1 (left the list)");
    expect(j.add("run.stopped", "runtime", { run: "issue-1-r8", reason: "closed" })).toBe("issue-1:12 runtime run.stopped issue-1-r8 closed");
    expect(j.add("issue.closed", "runtime", { reason: "withdrawn" })).toBe("issue-1:13 runtime issue.closed withdrawn");
  });
});

describe("triage (GOLDENS 10)", () => {
  test("a triage issue answered from a copy at the base and posted as one comment", () => {
    // no `on: base` goal: no base is observed and there is no branch, so the copy's tree is the base ref's now
    const j = new J("issue-2", { treeOfCommit: () => undefined, baseTree: () => "T0" });
    expect(j.add("observed", "world", { name: "issue", key: "2", value: { labels: [], assignee: null } })).toBe("issue-2:1 world observed issue #2 (no labels, no assignee)");
    expect(j.started(triageGraph(), "Make it purple", 2)).toBe('issue-2:2 runtime issue.started triage "Make it purple" (issue #2, 2 goals pinned)');
    expect(
      j.add("run.planned", "runtime", { run: "issue-2-r1", goal: "answer", reason: "due, never produced", rework: false }),
    ).toBe("issue-2:3 runtime run.planned issue-2-r1 answer: due, never produced");
    expect(
      j.add("run.started", "runtime", { run: "issue-2-r1", goal: "answer", executor: "writer", harness: "scripted", model: null, workspace: "copy", cwd: "/c", versions: {} }),
    ).toBe("issue-2:4 runtime run.started issue-2-r1 answer by writer (scripted, copy at T0)");
    expect(
      j.add("action.finished", "runtime", { action: "comment", goal: "comment", key: "issue-2/comment/1", ok: true, result: { summary: "1 comment" }, replayed: false, versions: {} }),
    ).toBe("issue-2:5 runtime action.finished comment issue-2/comment/1 ok · 1 comment");
    expect(j.add("issue.closed", "runtime", { reason: "comment" })).toBe("issue-2:6 runtime issue.closed comment");
  });

  test("an observed base wins over the base ref's tree now", () => {
    const j = new J("issue-1", { treeOfCommit: (sha) => (sha === "C0" ? "T0" : undefined), baseTree: () => "T9" });
    j.started(triageGraph(), "Crash on start");
    j.add("observed", "world", { name: "base", key: "main", value: "C0" });
    expect(
      j.add("run.started", "runtime", { run: "issue-1-r1", goal: "answer", executor: "writer", harness: "scripted", model: null, workspace: "copy", cwd: "/c", versions: {} }),
    ).toBe("issue-1:3 runtime run.started issue-1-r1 answer by writer (scripted, copy at T0)");
  });

  test("no base, no branch and no base tree prints ?", () => {
    const j = new J("issue-1", {});
    j.started(triageGraph(), "Crash on start");
    expect(
      j.add("run.started", "runtime", { run: "issue-1-r1", goal: "answer", executor: "writer", harness: "scripted", model: null, workspace: "copy", cwd: "/c", versions: {} }),
    ).toBe("issue-1:2 runtime run.started issue-1-r1 answer by writer (scripted, copy at ?)");
  });

  test("a model follows the harness", () => {
    const j = new J();
    j.started(triageGraph(), "Crash on start");
    j.add("observed", "world", { name: "base", key: "main", value: "C0" });
    expect(
      j.add("run.started", "runtime", { run: "issue-1-r1", goal: "answer", executor: "writer", harness: "claude", model: "opus", workspace: "copy", cwd: "/c", versions: {} }),
    ).toBe("issue-1:3 runtime run.started issue-1-r1 answer by writer (claude opus, copy at T0)");
  });
  test("a findings evidence with only notes open says so; with none open, 0 open findings", () => {
    const j = new J();
    j.started(storyGraph(), "Add ok file");
    j.add("finding.raised", "agent:issue-1-r3", { fid: "F1", blocking: false, title: "a note", diff: "D1" });
    j.add("finding.raised", "agent:issue-1-r3", { fid: "F2", blocking: false, title: "another note", diff: "D1" });
    j.add("finding.raised", "agent:issue-1-r3", { fid: "F3", blocking: true, title: "a blocker", diff: "D1" });
    j.add("finding.resolved", "agent:issue-1-r3", { fid: "F3", diff: "D1" });
    const review = (open: string[]) => ({ goal: "review", ok: open.length === 0, versions: { $change: "D1" }, version: {}, detail: { diff: "D1", open }, run: "issue-1-r3" });
    expect(j.add("evidence", "runtime", review([]))).toBe("issue-1:6 runtime evidence review ok · diff D1, 0 open blocking findings, 2 notes (issue-1-r3)");
    j.add("finding.resolved", "agent:issue-1-r4", { fid: "F1", diff: "D2" });
    expect(j.add("evidence", "runtime", review([]))).toBe("issue-1:8 runtime evidence review ok · diff D1, 0 open blocking findings, 1 note (issue-1-r3)");
    j.add("finding.raised", "agent:issue-1-r4", { fid: "F4", blocking: true, title: "a blocker", diff: "D2" });
    // a blocking finding open: the text is the module's, notes or not
    expect(j.add("evidence", "runtime", review(["F4"]))).toBe("issue-1:10 runtime evidence review failed · diff D1, 1 open blocking finding: F4 (issue-1-r3)");
    j.add("finding.resolved", "agent:issue-1-r5", { fid: "F2", diff: "D3" });
    j.add("finding.resolved", "agent:issue-1-r5", { fid: "F4", diff: "D3" });
    expect(j.add("evidence", "runtime", review([]))).toBe("issue-1:13 runtime evidence review ok · diff D1, 0 open findings (issue-1-r3)");
  });
});
