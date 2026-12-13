import { describe, expect, test } from "bun:test";
import {
  authorRun,
  compareIssues,
  ENTRY_AUTHOR,
  ENTRY_KINDS,
  IssueId,
  isIssueId,
  issueNumber,
  RunId,
  runIssue,
  runOrdinal,
  validateEntry,
  type Author,
} from "../../src/schema/index.ts";
import { envelope, INVALID_DATA, VALID } from "../helpers/fixtures.ts";

const AUTHORS: Record<string, Author> = {
  runtime: "runtime",
  world: "world",
  owner: "owner",
  agent: "agent:issue-1-r1",
};

describe("every kind of SPEC §6", () => {
  test("the kind list is exactly the spec's", () => {
    expect<string[]>([...ENTRY_KINDS].sort()).toEqual(
      [
        "observed", "issue.started", "issue.closed", "policy.migrated", "run.planned", "run.started",
        "run.crashed", "run.stopped", "run.cost", "action.requested", "action.finished", "evidence", "waiting",
        "escalated", "finding.raised", "finding.resolved", "question.asked", "run.ended", "decided", "answered",
      ].sort(),
    );
  });

  test("the author of each kind is the spec's", () => {
    expect(ENTRY_AUTHOR).toEqual({
      observed: "world",
      "issue.started": "runtime",
      "issue.closed": "runtime",
      "policy.migrated": "owner",
      "run.planned": "runtime",
      "run.started": "runtime",
      "run.crashed": "runtime",
      "run.stopped": "runtime",
      "run.cost": "runtime",
      "action.requested": "runtime",
      "action.finished": "runtime",
      evidence: "runtime",
      waiting: "runtime",
      escalated: "runtime",
      "finding.raised": "agent",
      "finding.resolved": "agent",
      "question.asked": "agent",
      "run.ended": "agent",
      decided: "owner",
      answered: "owner",
    });
  });

  for (const kind of ENTRY_KINDS) {
    describe(kind, () => {
      test("valid example passes", () => {
        const r = validateEntry(envelope(kind));
        if (!r.ok) throw new Error(r.error);
        expect(r.entry.kind).toBe(kind);
      });

      test("invalid data fails", () => {
        const r = validateEntry(envelope(kind, { data: INVALID_DATA[kind] }));
        expect(r.ok).toBe(false);
      });

      test("an unknown data key fails", () => {
        const data = { ...(VALID[kind].data as object), surprise: 1 };
        expect(validateEntry(envelope(kind, { data })).ok).toBe(false);
      });

      test(`only ${ENTRY_AUTHOR[kind]} may write it`, () => {
        for (const [cls, author] of Object.entries(AUTHORS)) {
          const r = validateEntry(envelope(kind, { author }));
          if (cls === ENTRY_AUTHOR[kind]) {
            if (!r.ok) throw new Error(`${author}: ${r.error}`);
          } else {
            expect(r.ok).toBe(false);
            if (!r.ok) expect(r.error).toContain("author must be");
          }
        }
      });
    });
  }

  test("old kinds and fields are gone", () => {
    for (const kind of ["subject.started", "subject.closed", "outcome.recorded"]) {
      expect(validateEntry(envelope("answered", { kind })).ok).toBe(false);
    }
    const planned = VALID["run.planned"].data as object;
    expect(validateEntry(envelope("run.planned", { data: { ...planned, capability: "x" } })).ok).toBe(false);
    const started = VALID["run.started"].data as object;
    for (const extra of ["capability", "runner", "skills"]) {
      expect(validateEntry(envelope("run.started", { data: { ...started, [extra]: "x" } })).ok).toBe(false);
    }
    const ev = VALID.evidence.data as object;
    expect(validateEntry(envelope("evidence", { data: { ...ev, class: "computed" } })).ok).toBe(false);
    expect(validateEntry(envelope("evidence", { data: { ...ev, product: {} } })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { data: { status: "ok", handoff: "h.md" } })).ok).toBe(false);
    const obs = VALID.observed.data as Record<string, unknown>;
    expect(validateEntry(envelope("observed", { data: { watch: "issue", key: obs.key, value: obs.value } })).ok).toBe(false);
  });
});

describe("envelope", () => {
  test("unknown envelope key fails; subject is not an envelope key", () => {
    expect(validateEntry(envelope("answered", { extra: true })).ok).toBe(false);
    expect(validateEntry(envelope("answered", { subject: "issue-1" })).ok).toBe(false);
  });
  test("id must be issue:seq", () => {
    expect(validateEntry(envelope("answered", { id: "issue-1:4" })).ok).toBe(false);
  });
  test("v must be 2", () => {
    expect(validateEntry(envelope("answered", { v: 1 })).ok).toBe(false);
    expect(validateEntry(envelope("answered", { v: 3 })).ok).toBe(false);
  });
  test("issue must be issue-<n>", () => {
    expect(validateEntry(envelope("answered", { issue: "is-1", id: "is-1:3" })).ok).toBe(false);
    expect(validateEntry(envelope("answered", { issue: "issue-1-s1", id: "issue-1-s1:3" })).ok).toBe(false);
  });
  test("unknown kind fails", () => {
    expect(validateEntry(envelope("answered", { kind: "want.publish" })).ok).toBe(false);
  });
  test("at must be an ISO time", () => {
    expect(validateEntry(envelope("answered", { at: "yesterday" })).ok).toBe(false);
  });
  test("cause must be earlier", () => {
    expect(validateEntry(envelope("answered", { cause: 2 })).ok).toBe(true);
    expect(validateEntry(envelope("answered", { cause: 3 })).ok).toBe(false);
  });
  test("malformed agent author fails", () => {
    expect(validateEntry(envelope("run.ended", { author: "agent:" })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { author: "agent:is-1-r1" })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { author: "agent:issue-1-s1-r1" })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { author: "planner" })).ok).toBe(false);
  });
  test("an agent author's run belongs to the issue", () => {
    expect(validateEntry(envelope("run.ended", { author: "agent:issue-2-r1" })).ok).toBe(false);
  });
  test("envelope run must equal the agent author's run", () => {
    expect(validateEntry(envelope("run.ended", { run: "issue-1-r1" })).ok).toBe(true);
    expect(validateEntry(envelope("run.ended", { run: "issue-1-r2" })).ok).toBe(false);
  });
  test("a runtime entry may carry an envelope run (a check an agent asked for)", () => {
    expect(validateEntry(envelope("evidence", { run: "issue-1-r2" })).ok).toBe(true);
    expect(validateEntry(envelope("evidence", { run: "issue-2-r2" })).ok).toBe(false);
  });
  test("a data run of another issue fails", () => {
    expect(validateEntry(envelope("run.crashed", { data: { run: "issue-2-r1" } })).ok).toBe(false);
  });
});

describe("ids", () => {
  test("issue ids", () => {
    for (const ok of ["issue-1", "issue-12", "issue-907"]) expect(IssueId.safeParse(ok).success).toBe(true);
    for (const bad of ["issue-0", "issue-01", "issue-1-s1", "issue-1-r2", "issue-", "Issue-1", "issue-1/../x", ""]) {
      expect(IssueId.safeParse(bad).success).toBe(false);
      expect(isIssueId(bad)).toBe(false);
    }
    expect(issueNumber("issue-12")).toBe(12);
    expect(() => issueNumber("issue-1-s1")).toThrow(/not an issue id/);
  });
  test("run ids", () => {
    expect(RunId.safeParse("issue-12-r3").success).toBe(true);
    for (const bad of ["issue-12-r0", "issue-12-r", "issue-1-s1-r3", "issue-1-r2-r3", "issue-12", "r3"]) {
      expect(RunId.safeParse(bad).success).toBe(false);
    }
    expect(runIssue("issue-12-r3")).toBe("issue-12");
    expect(runOrdinal("issue-12-r3")).toBe(3);
    expect(runOrdinal("issue-1-r10")).toBe(10);
    expect(() => runIssue("issue-12")).toThrow(/not a run id/);
    expect(() => runOrdinal("x")).toThrow(/not a run id/);
    expect(authorRun("agent:issue-3-r2")).toBe("issue-3-r2");
    expect(authorRun("owner")).toBeNull();
  });
  test("issue order is numeric", () => {
    expect(["issue-10", "issue-2", "issue-1"].sort(compareIssues)).toEqual(["issue-1", "issue-2", "issue-10"]);
  });
});

describe("cross-field rules", () => {
  test("run.ended stuck needs a note", () => {
    const stuck = { status: "stuck" };
    const r = validateEntry(envelope("run.ended", { data: stuck }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toContain("stuck run needs a note");
    expect(validateEntry(envelope("run.ended", { data: stuck, note: "cannot reproduce" })).ok).toBe(true);
  });
  test("run.ended waiting and ok need no note; files only on ok, sha256 per plain file name", () => {
    expect(validateEntry(envelope("run.ended", { data: { status: "waiting" } })).ok).toBe(true);
    expect(validateEntry(envelope("run.ended", { data: { status: "ok" } })).ok).toBe(true);
    const files = (VALID["run.ended"].data as { files: Record<string, string> }).files;
    expect(validateEntry(envelope("run.ended", { data: { status: "waiting", files } })).ok).toBe(false);
    const sha = Object.values(files)[0]!;
    expect(validateEntry(envelope("run.ended", { data: { status: "ok", files: { "pr.md": "abc" } } })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { data: { status: "ok", files: { "pr.md": sha.toUpperCase() } } })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { data: { status: "ok", files: { "../pr.md": sha } } })).ok).toBe(false);
    expect(validateEntry(envelope("run.ended", { data: { status: "ok", files: { "pr.md": sha, "spec.md": sha } } })).ok).toBe(true);
  });
  test("decided reject needs a note", () => {
    const data = { goal: "escalation", verdict: "reject", versions: {} };
    expect(validateEntry(envelope("decided", { data })).ok).toBe(false);
    expect(validateEntry(envelope("decided", { data, note: "not worth it" })).ok).toBe(true);
  });
  test("action key must be <issue>/<goal>/<n>", () => {
    const base = VALID["action.requested"].data as Record<string, unknown>;
    expect(validateEntry(envelope("action.requested", { data: { ...base, key: "issue-1/review/1" } })).ok).toBe(false);
    expect(validateEntry(envelope("action.requested", { data: { ...base, key: "issue-2/pr/1" } })).ok).toBe(false);
    expect(validateEntry(envelope("action.requested", { data: { ...base, key: "issue-1/pr/0" } })).ok).toBe(false);
    expect(validateEntry(envelope("action.requested", { data: { ...base, key: "issue-1/pr/2" } })).ok).toBe(true);
  });
  test("an undo's action key is <issue>/<goal>/undo-<n> (SPEC §6, §8)", () => {
    const base = VALID["action.requested"].data as Record<string, unknown>;
    const fin = VALID["action.finished"].data as Record<string, unknown>;
    expect(validateEntry(envelope("action.requested", { data: { ...base, key: "issue-1/pr/undo-1" } })).ok).toBe(true);
    expect(validateEntry(envelope("action.finished", { data: { ...fin, key: "issue-1/pr/undo-12" } })).ok).toBe(true);
    for (const key of ["issue-1/pr/undo-0", "issue-1/pr/undo-", "issue-1/pr/undo1", "issue-1/pr/redo-1", "issue-1/review/undo-1"]) {
      expect(validateEntry(envelope("action.requested", { data: { ...base, key } })).ok).toBe(false);
    }
    // no other field: the key alone tells an undo, and the schemas stay strict
    expect(validateEntry(envelope("action.requested", { data: { ...base, key: "issue-1/pr/undo-1", undo: true } })).ok).toBe(false);
  });
  test("an escalation waits for the owner", () => {
    const data = { goal: "escalation", who: "world", versions: {} };
    expect(validateEntry(envelope("waiting", { data })).ok).toBe(false);
    expect(validateEntry(envelope("waiting", { data: { ...data, who: "owner" } })).ok).toBe(true);
  });
  test("a finding title is one line; a finding's diff may be empty (a findings goal not on code)", () => {
    const base = VALID["finding.raised"].data as Record<string, unknown>;
    for (const title of ["a\nb", "a\r\nb", "trailing\n", ""]) {
      expect(validateEntry(envelope("finding.raised", { data: { ...base, title } })).ok).toBe(false);
    }
    expect(validateEntry(envelope("finding.raised", { data: { ...base, diff: "" } })).ok).toBe(true);
    expect(validateEntry(envelope("finding.resolved", { data: { fid: "F2", diff: "" } })).ok).toBe(true);
    expect(validateEntry(envelope("finding.resolved", { data: { fid: "F0", diff: "d" } })).ok).toBe(false);
  });
  test("run.planned: from names a goal; rework is a boolean", () => {
    const base = VALID["run.planned"].data as Record<string, unknown>;
    expect(validateEntry(envelope("run.planned", { data: { ...base, goal: "spec", from: "spec-approved" } })).ok).toBe(true);
    expect(validateEntry(envelope("run.planned", { data: { ...base, from: "" } })).ok).toBe(false);
  });
  test("run.started: workspace is worktree or copy; model may be null", () => {
    const base = VALID["run.started"].data as Record<string, unknown>;
    expect(validateEntry(envelope("run.started", { data: { ...base, workspace: "worktree", model: "opus" } })).ok).toBe(true);
    expect(validateEntry(envelope("run.started", { data: { ...base, model: "" } })).ok).toBe(false);
    const { executor: _, ...noExecutor } = base;
    expect(validateEntry(envelope("run.started", { data: noExecutor })).ok).toBe(false);
  });
  test("evidence: version is a map of ids; run is optional", () => {
    const base = VALID.evidence.data as Record<string, unknown>;
    const agent = { ...base, goal: "description", versions: { $change: "d1" }, version: { text: "h1" }, run: "issue-1-r4" };
    expect(validateEntry(envelope("evidence", { data: agent })).ok).toBe(true);
    expect(validateEntry(envelope("evidence", { data: { ...base, version: { text: 1 } } })).ok).toBe(false);
  });
});
