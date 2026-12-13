/**
 * The kernel's lifecycles that are named as types (src/kernel/history.ts, src/kernel/states.ts): why a goal is due,
 * where a failure is in its handling, a run's status, the latest escalation's state and a question's phase. Each
 * test walks one lifecycle through its transitions on a journal.
 */
import { describe, expect, test } from "bun:test";
import {
  dueText,
  escalationState,
  questions,
  readHistory,
  runStatus,
  type Due,
  type GoalState,
} from "../../src/kernel/index.ts";
import { policyGraph, Sim, storyGraph } from "../helpers/kernel-sim.ts";

function planned(s: Sim, run: string, goal = "spec"): void {
  s.add("run.planned", "runtime", { run, goal, reason: "due", rework: false });
}
function started(s: Sim, run: string, goal = "spec"): void {
  s.add("run.started", "runtime", { run, goal, executor: "writer", harness: "scripted", model: null, workspace: "copy", cwd: "/tmp/x", versions: {} });
}

describe("Due and dueText", () => {
  test("every reason says the words the run.planned reason, status and why have always used", () => {
    const cases: [Due, string][] = [
      [{ why: "never-produced" }, "due, never produced"],
      [{ why: "again-after-undo" }, "due again after undo"],
      [{ why: "stale", key: "$change", from: "T1", to: "T5" }, "due, stale (code changed: T1 → T5)"],
      [{ why: "stale", key: "spec-approved", from: "issue-1:9", to: "issue-1:14" }, "due, stale (spec-approved changed: issue-1:9 → issue-1:14)"],
      [{ why: "changed" }, "due"],
      [{ why: "after-rework", run: "issue-1-r5" }, "due again after rework issue-1-r5"],
      [{ why: "after-escalation" }, "due again after escalation"],
      [{ why: "pending" }, "pending"],
      [{ why: "not-observed" }, "not observed yet"],
    ];
    for (const [due, text] of cases) expect(dueText(due)).toBe(text);
  });

  test("a goal that holds, is blocked or producing has no reason", () => {
    const s = new Sim(storyGraph());
    s.start();
    s.settle(); // spec planned: producing; the rest blocked
    for (const st of s.states().values()) expect(st.due).toBeUndefined();
  });
});

describe("FailurePhase", () => {
  /** One AI goal that raises findings and reworks itself; rework limit 0, so the first failure escalates. */
  function selfReview(): Sim {
    const s = new Sim(
      policyGraph("review", [{ name: "review", kind: "ai", target: "reviewer", make: ["$findings"], ifFails: "review" }], ["review"], { rework: 0 }),
    );
    s.agents.review = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
    ];
    return s;
  }
  const failure = (s: Sim): GoalState["failure"] => s.states().get("review")!.failure;

  test("rework-owed → reworking (its rework run crashed) → the retry is planned", () => {
    const s = selfReview();
    s.start();
    s.tick(); // r1 raises F1: review fails; the rework limit (0) is reached: escalated
    expect(s.state("review")).toBe("failed");
    expect(failure(s)).toMatchObject({ phase: "rework-owed", rework: "review" });
    expect(escalationState(readHistory(s.entries)).kind).toBe("open");

    s.approve("escalation");
    s.settle(); // the approval lets this failure's rework go ahead: r2 planned
    expect(s.states().get("review")!.producing).toMatchObject({ kind: "run", run: { run: "issue-1-r2" } });

    started(s, "issue-1-r2", "review");
    s.add("run.crashed", "runtime", { run: "issue-1-r2" });
    // a crash is retried, so it isn't the rework's end: still failed, its rework under way
    expect(s.state("review")).toBe("failed");
    expect(failure(s)).toMatchObject({ phase: "reworking", reworkRun: { run: "issue-1-r2" } });
    expect(s.step()).toEqual([{ kind: "plan_run", run: "issue-1-r3", goal: "review", reason: "retry after crash of issue-1-r2", rework: false, cause: s.entries.length }]);
  });

  test("escalation-owed (no rework named) → handled once the escalation about it is approved", () => {
    const s = new Sim(
      policyGraph(
        "notes",
        [
          { name: "notes", kind: "ai", target: "writer", make: ["notes.md"] },
          { name: "lint", kind: "check", target: "lint", requires: ["notes"], redoWhen: ["notes"] },
        ],
        ["lint"],
      ),
    );
    s.checkOk = () => false;
    s.branch = { diff: "D1", tree: "T1" }; // the simulator's checks run at the branch's tree
    s.start();
    s.tick(); // notes written; lint fails with no rework: escalated
    expect(s.state("lint")).toBe("failed");
    expect(s.states().get("lint")!.failure).toMatchObject({ phase: "escalation-owed" });
    expect(s.step()).toEqual([]); // the escalation is open and asked
    s.approve("escalation");
    const st = s.states().get("lint")!;
    expect(st).toMatchObject({ state: "due", failure: { phase: "handled" }, due: { why: "after-escalation" } });
  });
});

describe("runStatus", () => {
  test("the first end of a run wins: a later end entry for it changes nothing", () => {
    const s = new Sim(storyGraph());
    s.start();
    planned(s, "issue-1-r1");
    started(s, "issue-1-r1");
    s.add("run.crashed", "runtime", { run: "issue-1-r1" });
    s.agentEnd("issue-1-r1", "stuck", "late");
    const r = readHistory(s.entries).runById.get("issue-1-r1")!;
    expect(runStatus(r)).toBe("crashed");
    expect(r.end?.kind).toBe("crashed");
  });

  test("a run ended by its agent is named by the status it ended with", () => {
    for (const status of ["ok", "waiting", "stuck"] as const) {
      const s = new Sim(storyGraph());
      s.start();
      planned(s, "issue-1-r1");
      started(s, "issue-1-r1");
      s.agentEnd("issue-1-r1", status, status === "stuck" ? "why" : undefined);
      expect(runStatus(readHistory(s.entries).runById.get("issue-1-r1")!)).toBe(status);
    }
  });
});

describe("escalationState", () => {
  test("none → open → open and asked → approved; a second escalation → rejected", () => {
    const s = new Sim(storyGraph());
    s.start();
    const state = () => escalationState(readHistory(s.entries));
    expect(state()).toEqual({ kind: "none" });

    s.add("escalated", "runtime", { reason: "first" });
    expect(state()).toMatchObject({ kind: "open", asked: false, escalated: { data: { reason: "first" } } });
    expect(s.step()).toEqual([{ kind: "ask", goal: "escalation", versions: {} }]);

    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    expect(state()).toMatchObject({ kind: "open", asked: true });
    expect(s.step()).toEqual([]);

    s.approve("escalation");
    expect(state()).toMatchObject({ kind: "approved", decided: { data: { verdict: "approve" } } });

    s.add("escalated", "runtime", { reason: "second" });
    expect(state()).toMatchObject({ kind: "open", asked: false, escalated: { data: { reason: "second" } } });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.reject("escalation", "no");
    expect(state()).toMatchObject({ kind: "rejected", escalated: { data: { reason: "second" } } });
    expect(s.step()).toEqual([{ kind: "close", reason: "abandoned" }]);
  });

  test("a wait written before the latest escalation doesn't count as asking it", () => {
    const s = new Sim(storyGraph());
    s.start();
    s.add("escalated", "runtime", { reason: "first" });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.approve("escalation");
    s.add("escalated", "runtime", { reason: "second" });
    expect(escalationState(readHistory(s.entries))).toMatchObject({ kind: "open", asked: false });
  });
});

describe("QuestionPhase", () => {
  test("open → answered → retried", () => {
    const s = new Sim(storyGraph());
    s.start();
    planned(s, "issue-1-r1");
    started(s, "issue-1-r1");
    s.agentQuestion("issue-1-r1", "which file?");
    s.agentEnd("issue-1-r1", "waiting");
    const phase = () => questions(readHistory(s.entries)).map((q) => q.phase);
    expect(phase()).toEqual(["open"]);
    expect(s.states().get("spec")!.producing).toMatchObject({ kind: "question" });

    s.answer("notes.md");
    expect(phase()).toEqual(["answered"]);
    expect(s.step()).toMatchObject([{ kind: "plan_run", run: "issue-1-r2", goal: "spec", reason: "retry after the owner answered issue-1-r1" }]);

    planned(s, "issue-1-r2");
    expect(phase()).toEqual(["retried"]);
    expect(s.step()).toEqual([]);
  });

  test("a run of another goal after the question doesn't retry it", () => {
    const s = new Sim(storyGraph());
    s.start();
    planned(s, "issue-1-r1");
    started(s, "issue-1-r1");
    s.agentQuestion("issue-1-r1", "q?");
    s.agentEnd("issue-1-r1", "waiting");
    s.answer("a");
    planned(s, "issue-1-r2", "code");
    expect(questions(readHistory(s.entries)).map((q) => q.phase)).toEqual(["answered"]);
  });
});
