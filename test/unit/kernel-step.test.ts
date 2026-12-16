/**
 * Kernel tables (SPEC §7): hand-built journals fed through `step`, one rule per test.
 * Journals are built with the simulator's `add` (validated entries) or played up to a point and then edited.
 */
import { describe, expect, test } from "bun:test";
import {
  dueText,
  escalationState,
  finishedPolicy,
  isIdle,
  openEscalation,
  formatDuration,
  openBlocking,
  questions,
  readHistory,
  rejectionRework,
  reworkCount,
  step,
  targetVersion,
  type Move,
} from "../../src/kernel/index.ts";
import type { FlatGraph } from "../../src/schema/index.ts";
import { bare, DAY, hotfixGraph, kinds, MIN, policyGraph, Sim, storyGraph, triageGraph, withGoals } from "../helpers/kernel-sim.ts";

const story = () => storyGraph();

/** The SPEC §4.3 example home policy: an approval for migrations, before `ready`. */
const migrations = () =>
  withGoals(story(), [
    { name: "migration-approved", kind: "approval", target: "$owner", requires: ["code"], redoWhen: ["$change"], peopleLast: ["tests", "review", "description"] },
    { name: "ready", kind: "action", target: "mark-ready", requires: ["ready-approved", "up-to-date", "comments", "migration-approved"] },
  ]);

/** A second review behind `ready-approved` (people last). */
function secReview(): FlatGraph {
  const g = withGoals(story(), [
    { name: "ready", kind: "action", target: "mark-ready", requires: ["ready-approved", "up-to-date", "comments", "sec-review"] },
    {
      name: "ready-approved",
      kind: "approval",
      target: "$owner",
      requires: ["pr"],
      redoWhen: ["$change"],
      peopleLast: ["tests", "review", "description", "sec-review"],
    },
  ]);
  const sec = withGoals(story(), [
    { name: "sec-review", kind: "ai", target: "reviewer", make: ["$findings"], requires: ["tests"], redoWhen: ["$change"], ifFails: "code" },
  ]).goals.at(-1)!;
  const at = g.goals.findIndex((x) => x.name === "ready-approved") + 1;
  return { ...g, goals: [...g.goals.slice(0, at), sec, ...g.goals.slice(at)] };
}

function names(actions: Move[]): string[] {
  return actions.map((a) => `${a.kind}${"goal" in a ? ` ${a.goal}` : a.kind === "close" ? ` ${a.reason}` : ""}`);
}

/** Played up to `waiting ready-approved`, as story-happy: spec, code, review, then the PR body's writer. */
function atReadyApproved(graph = story()): Sim {
  const s = new Sim(graph);
  s.start();
  s.tick();
  s.tick();
  s.approve("spec-approved");
  s.tick();
  s.tick();
  s.tick();
  return s;
}

/** Played up to the coder's run ending: code holds at D1 T1, tests asked by the coder; review planned. */
function atCode(graph = story()): Sim {
  const s = new Sim(graph);
  s.start();
  s.tick();
  s.approve("spec-approved");
  s.tick();
  return s;
}

/** Played up to `ready` taken ok and `merged` waiting for the world. */
function atReadyCrossed(): Sim {
  const s = atReadyApproved();
  s.approve("ready-approved");
  s.tick();
  return s;
}

function started(s: Sim, run: string, goal: string, versions: Record<string, string> = {}): void {
  const g = s.goal(goal);
  s.add("run.started", "runtime", {
    run,
    goal,
    executor: g.target,
    harness: "scripted",
    model: null,
    workspace: g.make?.includes("$code") ? "worktree" : "copy",
    cwd: "/x",
    versions,
  });
}

const HEX = (c: string) => c.repeat(64);

describe("§7.1 goal states", () => {
  test("a fresh issue: the first goal is due, everything after it blocked", () => {
    const s = new Sim(story());
    s.start();
    s.observe();
    const st = s.states();
    expect(st.get("spec")!.state).toBe("due");
    expect(st.get("spec")!.due).toEqual({ why: "never-produced" });
    expect(st.get("spec-approved")!).toMatchObject({ state: "blocked", blockedBy: ["spec"] });
    expect(st.get("up-to-date")!.blockedBy).toEqual(["pr"]);
  });

  test("$main is blocked until the base is observed", () => {
    const s = atReadyApproved();
    const at = s.entries.findIndex((e) => e.kind === "observed" && e.data.name === "base");
    s.entries.splice(at, 1);
    expect(s.states().get("up-to-date")!).toMatchObject({ state: "blocked", blockedBy: ["$main"] });
  });

  test("producing: a planned run, an open wait, an action requested and not finished", () => {
    const s = new Sim(story());
    s.start();
    s.settle();
    expect(s.states().get("spec")!.producing).toMatchObject({ kind: "run", run: { run: "issue-1-r1" } });
    const a = atReadyApproved();
    expect(a.states().get("ready-approved")!.producing).toMatchObject({ kind: "wait", who: "owner" });
    const d = atCode();
    d.tick(); // review
    d.tick(); // the PR body's writer, then pr taken
    d.entries.splice(d.entries.findIndex((e) => e.kind === "action.finished"));
    expect(d.states().get("pr")!.producing).toMatchObject({ kind: "action", key: "issue-1/pr/1" });
    expect(names(d.step())).toEqual([]);
  });

  test("failed: the latest evidence at the current versions is a failure", () => {
    const s = atCode(); // review issue-1-r3 is planned
    started(s, "issue-1-r3", "review", { $change: "D1" });
    s.agentFinding("issue-1-r3", "F1");
    s.agentEnd("issue-1-r3");
    expect(s.state("review")).toBe("due"); // the run ended: no evidence until it is recorded
    s.exec(s.step()[0]!);
    expect(s.state("review")).toBe("failed");
    expect(s.states().get("review")!.failure).toMatchObject({ rework: "code", counted: true, phase: "rework-owed", held: { text: "F1 open" } });
  });

  test("holds is transitive: evidence at the current versions, but a needed goal is stale, is blocked", () => {
    const s = atReadyApproved();
    s.branch = { diff: "D1", tree: "T9" }; // the branch moved without changing the diff
    s.observe();
    const st = s.states();
    expect(st.get("tests")!.state).toBe("due");
    expect(st.get("review")!).toMatchObject({ state: "blocked", blockedBy: ["tests"] });
    expect(st.get("ready")!.state).toBe("blocked");
  });

  test("people last: an approval is due only once the checks and AI goals sharing its redo-when hold", () => {
    const s = new Sim(migrations());
    s.agents.code = [
      ({ sim, run }) => {
        sim.agentCommit();
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.tick();
    s.settle();
    // code holds; tests ran by policy; review is planned, not run
    expect(s.states().get("migration-approved")!).toMatchObject({ state: "blocked", blockedBy: ["review", "description"] });
    expect(s.entries.some((e) => e.kind === "waiting" && e.data.goal === "migration-approved")).toBe(false);
    s.tick(); // review
    expect(s.states().get("migration-approved")!).toMatchObject({ state: "blocked", blockedBy: ["description"] });
    s.tick(); // the PR body's writer
    const w = s.entries.findIndex((e) => e.kind === "waiting" && e.data.goal === "migration-approved");
    const r = s.entries.findIndex((e) => e.kind === "evidence" && e.data.goal === "description");
    expect(w).toBeGreaterThan(r);
  });

  test("people last: an AI goal behind an approval keeps it blocked until it holds", () => {
    const s = new Sim(secReview());
    s.agents.code = [
      ({ sim, run }) => {
        sim.agentCommit();
        sim.agentCheck(run);
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.tick(); // code
    s.tick(); // review
    s.tick(); // the PR body's writer
    expect(s.states().get("ready-approved")!).toMatchObject({ state: "blocked", blockedBy: ["sec-review"] });
    s.tick(); // sec-review
    expect(s.states().get("sec-review")!.state).toBe("holds");
    expect(s.entries.some((e) => e.kind === "waiting" && e.data.goal === "ready-approved")).toBe(true);
  });
});

describe("§5 versions and staleness", () => {
  test("code is the latest branch value; review and approval read the diff, checks the tree", () => {
    const s = atReadyApproved();
    s.branch = { diff: "D1", tree: "T5" };
    s.observe();
    const st = s.states();
    expect(st.get("tests")!.versions).toEqual({ $files: "T5" });
    expect(st.get("tests")!.due).toMatchObject({ why: "stale", from: "T1", to: "T5" });
    expect(dueText(st.get("tests")!.due!)).toBe("due, stale (code changed: T1 → T5)");
    expect(st.get("review")!.state).toBe("blocked"); // needs tests
    s.settle(); // the check runs at T5: review holds again at D1, without a run
    expect(s.state("review")).toBe("holds");
    expect(s.states().get("ready-approved")!.producing).toMatchObject({ kind: "wait" });
  });

  test("text: an approval is bound to the spec's hash (version.text of its latest ok evidence)", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.approve("spec-approved");
    expect(s.state("spec-approved")).toBe("holds");
    s.add("evidence", "runtime", { goal: "spec", ok: true, versions: {}, version: { text: HEX("9") }, detail: {}, run: "issue-1-r1" });
    expect(s.states().get("spec-approved")!).toMatchObject({ state: "due", versions: { spec: HEX("9") } });
    expect(names(s.step())).toEqual(["ask spec-approved"]);
  });

  test("a decision's version is its entry: code is recorded at spec-approved's decided id", () => {
    const s = atCode();
    expect(s.states().get("code")!.versions).toEqual({ "spec-approved": "issue-1:9" });
  });

  test("receipts: open-pr is stale when the branch head changes ($branch), up-to-date when the base or tree does", () => {
    const s = atReadyApproved();
    const ev = s.entries.find((e) => e.kind === "evidence" && e.data.goal === "description")!;
    const text = ev.kind === "evidence" ? ev.data.version.text : undefined;
    expect(s.states().get("pr")!.versions).toEqual({ description: text!, $branch: s.branch!.head! });
    expect(s.states().get("up-to-date")!.versions).toEqual({ $main: "C0", $files: "T1" });
    s.base = "C7";
    s.observe();
    expect(s.state("up-to-date")).toBe("due");
    expect(s.state("pr")).toBe("holds");
  });

  test("open-pr's $branch is the head commit, so a new commit at an earlier tree is pushed again (GOLDENS 12)", () => {
    const s = atReadyApproved();
    // a new commit with the same diff and tree (a resolution that brings the tree back): checks and review hold
    s.branch = { diff: s.branch!.diff, tree: s.branch!.tree };
    s.observe();
    expect(s.state("tests")).toBe("holds");
    expect(s.state("review")).toBe("holds");
    expect(s.state("pr")).toBe("due");
    s.settle();
    const fin = s.entries.findLast((e) => e.kind === "action.finished" && e.data.goal === "pr")!;
    expect(fin.data).toMatchObject({ key: "issue-1/pr/2", ok: true, versions: { $branch: s.branch!.head } });
    expect(s.state("pr")).toBe("holds");
  });

  test("the latest evidence at the current versions counts: a revert makes older evidence current again", () => {
    const s = atReadyApproved();
    const head = s.branch!.head;
    s.branch = { diff: "D4", tree: "T4" };
    s.observe();
    s.add("evidence", "runtime", { goal: "tests", ok: true, versions: { $files: "T4" }, version: {}, detail: {} });
    expect(s.state("review")).toBe("due");
    s.branch = { diff: "D1", tree: "T1", head }; // the branch reset to the earlier commit
    s.observe();
    expect(s.state("review")).toBe("holds");
    expect(s.step()).toEqual([]);
  });

  test("a check is not run again when an agent's check is at the current tree", () => {
    const s = atCode();
    expect(s.entries.filter((e) => e.kind === "evidence" && e.data.goal === "tests").length).toBe(1);
    expect(s.state("tests")).toBe("holds");
  });
});

describe("§7.2 failure and rework", () => {
  test("rework names a goal: the run is of that goal, from the failed one, counted", () => {
    const s = atCode();
    s.agents.review = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
    ];
    s.settle();
    s.tick();
    const planned = s.entries.findLast((e) => e.kind === "run.planned")!;
    expect(planned.data).toEqual({ run: "issue-1-r4", goal: "code", from: "review", reason: "failed (F1 open), rework 1 of 2", rework: true });
    expect(s.states().get("review")!).toMatchObject({ state: "blocked", blockedBy: ["tests"] }); // tests requires code, which is producing
    expect(s.states().get("code")!.producing).toMatchObject({ kind: "run", run: { run: "issue-1-r4" } });
  });

  test("each failure evidence plans at most one rework run; after it ends an action is due again", () => {
    const s = atCode();
    s.failAction.pr = 'forbidden word "INTERNAL-ONLY" in notes.txt';
    s.agents.code = [
      () => undefined, // played already
      ({ sim, run }) => sim.agentEnd(run), // commits nothing: code evidence again at D1 T1
    ];
    s.tick(); // review
    s.tick(); // the PR body's writer; pr fails; code planned
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r5 code from pr: failed \(forbidden word "INTERNAL-ONLY" in notes.txt\), rework 1 of 2$/);
    expect(s.entries.at(-1)).toMatchObject({ cause: s.entries.length - 1 });
    expect(names(s.step())).toEqual([]);
    s.tick(); // the rework ends without a commit: the action is due again, taken under key /2
    expect(s.entries.filter((e) => e.kind === "action.requested" && e.data.goal === "pr").map((e) => (e.data as { key: string }).key)).toEqual([
      "issue-1/pr/1",
      "issue-1/pr/2",
    ]);
    expect(s.entries.filter((e) => e.kind === "run.planned" && e.data.rework).length).toBe(1);
  });

  test("a failed goal whose rework ended and moved nothing is due again after rework", () => {
    const s = atCode();
    s.failAction.pr = "boom";
    s.agents.code = [() => undefined, ({ sim, run }) => sim.agentEnd(run)];
    s.tick();
    s.tick();
    s.settle();
    // execute the rework by hand so the action's due state can be read before it is taken
    started(s, "issue-1-r5", "code", { "spec-approved": "issue-1:9" });
    s.agentEnd("issue-1-r5");
    s.exec(s.step()[0]!); // record_evidence code
    s.failAction.pr = "again";
    const st = s.states().get("pr")!;
    expect(st).toMatchObject({ state: "due", due: { why: "after-rework", run: "issue-1-r5" } });
  });

  test("a failed check reworks code once; when the rework ends the check runs again", () => {
    const s = atReadyApproved();
    // someone moves the branch; tests fail at the new tree
    s.checkOk = (t) => t !== "T2";
    s.branch = { diff: "D2", tree: "T2" };
    s.agents.code = [() => undefined, ({ sim, run }) => sim.agentEnd(run)];
    s.settle();
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r5 code from tests: failed \(tests failed\), rework 1 of 2$/);
    s.tick(); // code ends ok, nothing new: code evidence again at D2 T2, tests due again
    const checks = s.entries.filter((e) => e.kind === "evidence" && e.data.goal === "tests" && e.run === undefined);
    expect(checks.length).toBe(2);
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r6 code from tests: failed \(tests failed\), rework 2 of 2$/);
  });

  test("a crashed rework run is retried, and the failure is handled once the retry ends", () => {
    const s = atCode();
    s.failAction.pr = "boom";
    s.agents.code = [() => undefined, () => "crash", ({ sim, run }) => sim.agentEnd(run)];
    s.tick();
    s.tick(); // pr fails; code planned from pr
    s.tick(); // the rework crashes; retried (no from, not counted)
    expect(kinds(s.log, "run.planned").slice(-2)).toEqual([
      "run.planned issue-1-r5 code from pr: failed (boom), rework 1 of 2",
      "run.planned issue-1-r6 code: retry after crash of issue-1-r5",
    ]);
    expect(s.state("pr")).toBe("blocked"); // review is on code, which is producing again
    s.tick(); // the retry ends: pr is due again and taken under /2
    expect(s.entries.filter((e) => e.kind === "action.requested" && e.data.goal === "pr").length).toBe(2);
    expect(s.entries.filter((e) => e.kind === "run.planned" && e.data.rework).length).toBe(1);
  });

  test("a failed goal without rework escalates; after approval it is due again", () => {
    const s = atReadyApproved();
    s.failAction.ready = "the forge said no";
    s.approve("ready-approved");
    s.settle();
    expect(s.log.slice(-4)).toEqual([
      "31 action.requested issue-1/ready/1",
      "32 action.finished issue-1/ready/1 failed",
      "33 escalated ready failed (the forge said no), no rework",
      "34 waiting escalation for owner",
    ]);
    expect(s.states().get("ready")!).toMatchObject({ state: "failed", failure: { phase: "escalation-owed" } });
    expect(s.step()).toEqual([]);
    s.approve("escalation");
    expect(s.states().get("ready")!).toMatchObject({ state: "due", due: { why: "after-escalation" } });
    const actions = s.step();
    expect(actions).toMatchObject([{ kind: "take_action", goal: "ready", key: "issue-1/ready/2" }]);
  });

  test("a failure without rework is handled only by an escalation about it (cause), not by any later escalation", () => {
    const s = atReadyApproved();
    s.failAction.ready = "the forge said no";
    s.approve("ready-approved");
    for (let i = 0; i < 10; i++) {
      s.observe();
      const acts = s.step();
      if (acts[0]?.kind === "escalate") break;
      for (const a of acts) s.exec(a);
    }
    const failed = s.entries.at(-1)!;
    expect(failed).toMatchObject({ kind: "action.finished", data: { ok: false } });
    s.add("escalated", "runtime", { reason: "run issue-1-r4 stuck: unrelated" }, { cause: failed.seq - 1 });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.approve("escalation");
    expect(s.state("ready")).toBe("failed");
    expect(s.step()).toEqual([{ kind: "escalate", reason: "ready failed (the forge said no), no rework", goal: "ready", cause: failed.seq }]);
  });

  test("a failure without rework whose escalation is rejected closes abandoned", () => {
    const s = atReadyApproved();
    s.failAction.ready = "the forge said no";
    s.approve("ready-approved");
    s.settle();
    s.reject("escalation", "not worth it");
    expect(s.state("ready")).toBe("failed");
    expect(s.step()).toEqual([{ kind: "close", reason: "abandoned" }]);
  });

  test("a wait with its rework done stays producing until its value changes", () => {
    const s = atReadyApproved();
    s.comment("c1");
    s.ticks(3);
    expect(s.state("comments")).toBe("producing");
    s.comment("c2");
    s.observe();
    // a new value is a new failure: one more rework of code
    expect(s.step()).toMatchObject([{ kind: "plan_run", goal: "code", from: "comments", rework: true }]);
  });

  test("a rejected approval reworks the goal it is on: spec from spec-approved, not counted", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.reject("spec-approved", "also handle an empty file");
    expect(rejectionRework(s.graph, s.goal("spec-approved"))).toBe("spec");
    expect(s.states().get("spec-approved")!.failure).toMatchObject({ rework: "spec", counted: false });
    expect(s.step()).toEqual([
      {
        kind: "plan_run",
        run: "issue-1-r2",
        goal: "spec",
        from: "spec-approved",
        reason: 'rejected ("also handle an empty file"), rework not counted',
        rework: false,
        cause: 9,
      },
    ]);
  });

  test("a rejected ready-approved reworks code (the goal it is on)", () => {
    const s = atReadyApproved();
    s.reject("ready-approved", "rename the file");
    expect(s.step()).toEqual([
      { kind: "plan_run", run: "issue-1-r5", goal: "code", from: "ready-approved", reason: 'rejected ("rename the file"), rework not counted', rework: false, cause: 30 },
    ]);
  });

  test("a rejected approval on no goal escalates", () => {
    const s = new Sim(
      policyGraph(
        "signoff",
        [
          { name: "t", kind: "ai", target: "writer", make: ["t.md"] },
          { name: "ok", kind: "approval", target: "$owner", requires: ["t"] },
        ],
        ["ok"],
      ),
    );
    s.start();
    s.tick();
    s.reject("ok", "no");
    expect(s.step()).toEqual([{ kind: "escalate", reason: "ok failed (no), no rework", goal: "ok", cause: s.entries.length }]);
  });

  test("a rejected approval with several redo-when targets reworks the goal behind the first as written", () => {
    const graph = (redoWhen: string[]) =>
      policyGraph(
        "mixed",
        [
          { name: "code", kind: "ai", target: "coder", make: ["$code"] },
          { name: "w", kind: "ai", target: "writer", make: ["w.md"], requires: ["code"] },
          { name: "ok", kind: "approval", target: "$owner", requires: ["code", "w"], redoWhen },
        ],
        ["ok"],
      );
    const first = graph(["w", "$change"]);
    expect(rejectionRework(first, first.goals.find((g) => g.name === "ok")!)).toBe("w");
    const second = graph(["$change", "w"]);
    expect(rejectionRework(second, second.goals.find((g) => g.name === "ok")!)).toBe("code");
  });

  test("a policy without a rework limit never escalates for it", () => {
    const s = new Sim({ ...story(), limits: {} });
    s.agents.review = Array.from({ length: 6 }, () => ({ sim, run }: { sim: Sim; run: string }) => {
      if (!sim.entries.some((e) => e.kind === "finding.raised")) sim.agentFinding(run, "F1");
      sim.agentEnd(run);
    });
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.ticks(9);
    expect(s.entries.some((e) => e.kind === "escalated")).toBe(false);
    expect(s.entries.filter((e) => e.kind === "run.planned" && e.data.rework).length).toBeGreaterThan(3);
    expect(s.log.some((l) => l.endsWith("rework 4"))).toBe(true);
  });
});

describe("§7.3 one step", () => {
  test("a done goal holding finishes the policy: no move, the issue stays open", () => {
    const s = atReadyCrossed();
    s.merge(false);
    s.observe();
    expect(s.step()).toEqual([]);
    expect(finishedPolicy(s.entries, s.graph)).toBe("merged");
    expect(readHistory(s.entries).closed).toBeUndefined();
  });

  test("finished, the issue leaves the list: it closes by the done goal; a closed issue steps to nothing", () => {
    const s = atReadyCrossed();
    s.merge(false);
    s.observe();
    s.unlisted = true;
    s.observe();
    expect(s.step()).toEqual([{ kind: "close", reason: "merged" }]);
    s.exec(s.step()[0]!);
    expect(s.step()).toEqual([]);
  });

  test("finished while a run is live: the run stops as idle; once stopped, nothing more", () => {
    const g: FlatGraph = { ...triageGraph(), done: ["answer"] };
    const s = new Sim(g);
    s.start();
    s.tick();
    expect(finishedPolicy(s.entries, g)).toBe("answer");
    s.add("run.planned", "runtime", { run: "issue-1-r2", goal: "answer", reason: "x", rework: false });
    started(s, "issue-1-r2", "answer");
    expect(s.step()).toEqual([{ kind: "stop_run", run: "issue-1-r2" }]);
    s.exec(s.step()[0]!);
    expect(s.step()).toEqual([]);
  });

  test("a run stopped as idle is no time-limit stop: nothing escalates for it", () => {
    const s = new Sim(story());
    s.start();
    s.observe();
    s.add("run.planned", "runtime", { run: "issue-1-r1", goal: "spec", reason: "x", rework: false });
    started(s, "issue-1-r1", "spec");
    s.add("run.stopped", "runtime", { run: "issue-1-r1", reason: "idle" });
    expect(s.step().some((a) => a.kind === "escalate")).toBe(false);
  });

  test("idempotent: twice without executing gives the same; executing removes what the journal now shows", () => {
    const s = new Sim(story());
    s.start();
    s.observe();
    const a1 = s.step();
    expect(s.step()).toEqual(a1);
    expect(a1).toEqual([{ kind: "plan_run", run: "issue-1-r1", goal: "spec", reason: "due, never produced", rework: false }]);
    s.exec(a1[0]!);
    expect(s.step()).toEqual([]);
  });

  test("actions, approvals and world waits are returned together, in graph order", () => {
    const s = new Sim(migrations());
    s.agents.code = [
      ({ sim, run }) => {
        sim.agentCommit();
        sim.agentCheck(run);
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.tick();
    started(s, "issue-1-r3", "review", { $change: "D1" });
    s.agentEnd("issue-1-r3");
    s.exec(s.step()[0]!);
    s.exec(s.step()[0]!); // plan the PR body's writer
    started(s, "issue-1-r4", "description", { $change: "D1" });
    s.agentEnd("issue-1-r4");
    s.exec(s.step()[0]!);
    expect(names(s.step())).toEqual(["take_action pr", "ask migration-approved"]);
    const w = atReadyApproved();
    w.approve("ready-approved");
    w.settle();
    expect(names(w.step())).toEqual([]);
    expect(w.log.slice(-2)).toEqual(["33 observed pr-merged open", "34 waiting merged for world"]);
  });

  test("one action per step", () => {
    const g = policyGraph(
      "two",
      [
        { name: "answer", kind: "ai", target: "writer", make: ["comment.md"] },
        { name: "a", kind: "action", target: "comment", requires: ["answer"], redoWhen: ["answer"] },
        { name: "b", kind: "action", target: "comment", requires: ["answer"], redoWhen: ["answer"] },
        { name: "end", kind: "action", target: "mark-ready", requires: ["a", "b"] },
      ],
      ["end"],
    );
    const s = new Sim(g);
    s.pr = { number: 1, state: "open", ready: false, comments: [], tree: "T0" };
    s.start();
    s.settle();
    started(s, "issue-1-r1", "answer");
    s.agentEnd("issue-1-r1");
    s.exec(s.step()[0]!);
    expect(names(s.step())).toEqual(["take_action a"]);
    s.settle();
    expect(s.entries.filter((e) => e.kind === "action.requested").map((e) => (e.data as { goal: string }).goal)).toEqual(["a", "b", "end"]);
  });

  test("an action that touches the worktree waits while a run is live", () => {
    const s = atReadyApproved();
    s.base = "C2";
    s.observe();
    expect(names(s.step())).toEqual(["take_action up-to-date"]);
    s.add("run.planned", "runtime", { run: "issue-1-r5", goal: "review", reason: "x", rework: false });
    started(s, "issue-1-r5", "review");
    expect(names(s.step())).toEqual([]);
    s.add("run.ended", "agent:issue-1-r5", { status: "stuck" }, { note: "no idea" });
    expect(names(s.step())).toEqual(["escalate review"]);
  });

  test("a worktree action waits only while a run is live: planned takes it, started waits, ended takes it (SPEC §7.3 step 3)", () => {
    // `side` is independent of `up`, so its run never blocks the action through the graph: only the run's phase can
    const g = policyGraph(
      "w",
      [
        { name: "code", kind: "ai", target: "coder", make: ["$code"] },
        { name: "up", kind: "action", target: "update-branch", requires: ["code"], redoWhen: ["$main", "$files"] },
        { name: "side", kind: "ai", target: "writer", make: ["x.md"] },
        { name: "end", kind: "action", target: "mark-ready", requires: ["up", "side"] },
      ],
      ["end"],
    );
    const table: [string, (s: Sim) => void, string[]][] = [
      ["planned", () => {}, ["take_action up"]],
      ["live", (s) => started(s, "issue-1-r2", "side"), []],
      [
        "ended",
        (s) => {
          started(s, "issue-1-r2", "side");
          s.agentEnd("issue-1-r2");
          s.exec(s.step()[0]!); // record_evidence side
        },
        ["take_action up"],
      ],
    ];
    for (const [phase, then, want] of table) {
      const s = new Sim(g);
      s.start();
      s.observe();
      s.exec(s.step()[0]!); // plan_run code
      started(s, "issue-1-r1", "code");
      s.agentCommit();
      s.agentEnd("issue-1-r1");
      s.observe();
      s.exec(s.step()[0]!); // record_evidence code
      s.add("run.planned", "runtime", { run: "issue-1-r2", goal: "side", reason: "due", rework: false });
      then(s);
      const actions = names(s.step()).filter((n) => n.startsWith("take_action"));
      expect([phase, actions]).toEqual([phase, want]);
    }
  });

  test("plans a run only when none is planned or live", () => {
    const s = new Sim(story());
    s.start();
    s.add("run.planned", "runtime", { run: "issue-1-r1", goal: "spec", reason: "due, never produced", rework: false });
    expect(s.step()).toEqual([]);
    started(s, "issue-1-r1", "spec");
    expect(s.step()).toEqual([]);
  });
});

describe("§7.3 withdrawn: the issue left the tracker's list (rebuild-rulings R18)", () => {
  const unlisted = (s: Sim) => s.add("observed", "world", { name: "issue", key: "1", value: { listed: false } });

  test("observed issue { listed: false } closes withdrawn, mid-story; closed, it steps to nothing", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.tick();
    expect(names(s.step())).toEqual([]); // waiting spec-approved
    unlisted(s);
    expect(s.step()).toEqual([{ kind: "close", reason: "withdrawn" }]);
    s.exec(s.step()[0]!);
    expect(s.step()).toEqual([]);
  });

  test("withdrawn while a run is live: the close alone (the runtime stops the run)", () => {
    const s = atCode();
    started(s, "issue-1-r9", "review");
    unlisted(s);
    expect(s.step()).toEqual([{ kind: "close", reason: "withdrawn" }]);
  });

  test("withdrawn closes while an escalation is open, before a rejected one closes abandoned", () => {
    const s = atReadyApproved();
    s.failAction.ready = "the forge said no";
    s.approve("ready-approved");
    s.settle();
    expect(names(s.step())).toEqual([]); // escalation open
    unlisted(s);
    expect(s.step()).toEqual([{ kind: "close", reason: "withdrawn" }]);
    s.reject("escalation", "not worth it");
    expect(s.step()).toEqual([{ kind: "close", reason: "withdrawn" }]);
  });

  test("a done goal holding wins: a merge whose `Closes #1` took the issue off the list closes merged", () => {
    const s = atReadyCrossed();
    s.merge();
    unlisted(s);
    s.observe();
    expect(s.step()).toEqual([{ kind: "close", reason: "merged" }]);
  });

  test("not without the fact: a known issue whose labels or assignee changed (or a list that wasn't whole) doesn't close", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.add("observed", "world", { name: "issue", key: "1", value: { labels: ["flaiwheel"], assignee: "bob" } });
    expect(s.step().some((a) => a.kind === "close")).toBe(false);
  });

  test("listed again before the close: the latest value counts, nothing closes", () => {
    const s = new Sim(hotfixGraph());
    s.start();
    unlisted(s);
    expect(s.step()).toEqual([{ kind: "close", reason: "withdrawn" }]);
    s.add("observed", "world", { name: "issue", key: "1", value: { labels: ["flaiwheel", "policy:hotfix"], assignee: "you" } });
    expect(names(s.step())).toEqual(["plan_run code"]);
  });
});

describe("§7.4 record_evidence: what each delivered key makes", () => {
  test("files only: version.text is the file's hash from run.ended.files; agent evidence names its run", () => {
    const s = new Sim(story());
    s.start();
    s.observe();
    s.exec(s.step()[0]!);
    started(s, "issue-1-r1", "spec");
    s.agentEnd("issue-1-r1", "ok", undefined, { "spec.md": HEX("a") });
    expect(s.step()).toEqual([
      { kind: "record_evidence", goal: "spec", run: "issue-1-r1", ok: true, versions: {}, version: { text: HEX("a") }, detail: {}, cause: 6 },
    ]);
  });

  test("several files: the runtime fills the combined hash (needsTextHash), each file's hash in detail", () => {
    const g = policyGraph("notes", [{ name: "notes", kind: "ai", target: "writer", make: ["a.md", "b.png"] }], ["notes"]);
    const s = new Sim(g);
    s.start();
    s.observe();
    s.exec(s.step()[0]!);
    started(s, "issue-1-r1", "notes");
    s.agentEnd("issue-1-r1", "ok", undefined, { "a.md": HEX("a"), "b.png": HEX("b") });
    expect(s.step()).toEqual([
      {
        kind: "record_evidence",
        goal: "notes",
        run: "issue-1-r1",
        ok: true,
        versions: {},
        version: {},
        detail: { files: { "a.md": HEX("a"), "b.png": HEX("b") } },
        needsTextHash: ["a.md", "b.png"],
        cause: 5,
      },
    ]);
  });

  test("commits: the branch's diff and tree at the run's start versions", () => {
    const s = atCode();
    const ev = s.entries.find((e) => e.kind === "evidence" && e.data.goal === "code")!;
    expect(ev).toMatchObject({ cause: 13, data: { ok: true, versions: { "spec-approved": "issue-1:9" }, version: { diff: "D1", tree: "T1" }, detail: {}, run: "issue-1-r2" } });
  });

  test("commits with nothing committed: failed `nothing committed`; code has no rework, so it escalates", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.agents.code = [({ sim, run }) => sim.agentEnd(run)];
    s.tick();
    const ev = s.entries.find((e) => e.kind === "evidence" && e.data.goal === "code")!;
    expect(ev.data).toMatchObject({ ok: false, version: {}, detail: { summary: "nothing committed" }, versions: { "spec-approved": "issue-1:9" } });
    expect(kinds(s.log, "escalated")).toEqual(["escalated code failed (nothing committed), no rework"]);
  });

  test("commits beside files: the version is the code's; the files' hashes go in detail", () => {
    const g = withGoals(story(), [
      { name: "code", kind: "ai", target: "coder", make: ["$code", "notes.md"], requires: ["spec-approved"], redoWhen: ["spec-approved"] },
    ]);
    const s = new Sim(g);
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.agents.code = [
      ({ sim, run }) => {
        sim.agentCommit();
        sim.agentEnd(run, "ok", undefined, { "notes.md": HEX("c") });
      },
    ];
    s.tick();
    const ev = s.entries.find((e) => e.kind === "evidence" && e.data.goal === "code")!;
    expect(ev.data).toMatchObject({ ok: true, version: { diff: "D1", tree: "T1" }, detail: { files: { "notes.md": HEX("c") } } });
  });

  test("findings: ok iff no blocking finding is open as of the run's end; detail { open, diff }; non-blocking ones don't block", () => {
    const s = atCode();
    s.agents.review = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1", false, "style");
        sim.agentEnd(run);
      },
    ];
    s.tick();
    expect(s.entries.find((e) => e.kind === "evidence" && e.data.goal === "review")!.data).toMatchObject({
      ok: true,
      versions: { $change: "D1" },
      version: {},
      detail: { open: [], diff: "D1" },
      run: "issue-1-r3",
    });
  });

  test("findings: a blocking finding left open fails, listing it", () => {
    const s = atCode();
    s.agents.review = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentFinding(run, "F2", false);
        sim.agentEnd(run);
      },
    ];
    s.tick();
    expect(s.entries.find((e) => e.kind === "evidence" && e.data.goal === "review")!.data).toMatchObject({ ok: false, detail: { open: ["F1"], diff: "D1" } });
  });

  test("findings beside files: the version is the decision's; the files' hashes go in detail", () => {
    const g = withGoals(story(), [
      { name: "review", kind: "ai", target: "reviewer", make: ["$findings", "log.txt"], requires: ["tests", "code"], redoWhen: ["$change"], ifFails: "code" },
    ]);
    const s = atCode(g);
    s.agents.review = [({ sim, run }) => sim.agentEnd(run, "ok", undefined, { "log.txt": HEX("d") })];
    s.tick();
    expect(s.entries.find((e) => e.kind === "evidence" && e.data.goal === "review")!.data).toMatchObject({
      ok: true,
      version: {},
      detail: { open: [], diff: "D1", files: { "log.txt": HEX("d") } },
    });
  });

  test("a run already vouched for gets no second evidence; a goal the graph no longer has gets none", () => {
    const s = atCode();
    expect(names(s.step()).filter((n) => n.startsWith("record_evidence"))).toEqual([]);
    const t = new Sim(story());
    t.start();
    t.add("run.planned", "runtime", { run: "issue-1-r1", goal: "spec", reason: "x", rework: false });
    t.add("run.ended", "agent:issue-1-r1", { status: "ok" });
    const g = { ...story(), goals: story().goals.filter((x) => x.name !== "spec" && x.name !== "spec-approved") };
    g.goals = g.goals.map((x) => (x.name === "code" ? { ...x, redoWhen: [], requires: [] } : x));
    expect(names(step(t.entries, g, t.now)).filter((n) => n.startsWith("record_evidence"))).toEqual([]);
  });
});

describe("§7.4 fixed behaviour", () => {
  test("a crash plans the same goal again, not as rework; the second crash in a row escalates; approval retries", () => {
    const s = new Sim(story());
    s.agents.code = [() => "crash", () => "crash"];
    s.start();
    s.tick();
    s.approve("spec-approved");
    expect(s.tick()).toEqual([
      "10 run.planned issue-1-r2 code: due, never produced",
      "11 run.started issue-1-r2",
      "12 run.crashed issue-1-r2",
      "13 run.planned issue-1-r3 code: retry after crash of issue-1-r2",
    ]);
    expect(s.entries[12]).toMatchObject({ cause: 12, data: { rework: false } });
    expect(s.tick()).toEqual([
      "14 run.started issue-1-r3",
      "15 run.crashed issue-1-r3",
      "16 escalated run issue-1-r3 crashed twice in a row for code",
      "17 waiting escalation for owner",
    ]);
    s.approve("escalation");
    expect(s.tick()[0]).toBe("19 run.planned issue-1-r4 code: retry after crash of issue-1-r3");
    expect(s.state("code")).toBe("holds");
  });

  test("a stuck run escalates with its note", () => {
    const s = new Sim(story());
    s.agents.spec = [({ sim, run }) => sim.agentEnd(run, "stuck", "the issue is empty")];
    s.start();
    expect(s.tick().slice(-2)).toEqual(["7 escalated run issue-1-r1 stuck: the issue is empty", "8 waiting escalation for owner"]);
  });

  test("a stopped run escalates at the time limit", () => {
    const s = new Sim(triageGraph());
    s.agents.answer = [() => "stop"];
    s.start();
    expect(s.tick().slice(-2)).toEqual(["6 escalated run issue-1-r1 stopped at the time limit (30 m)", "7 waiting escalation for owner"]);
  });

  test("a question: the goal waits for the answer, then is planned again", () => {
    const s = new Sim(story());
    s.agents.spec = [
      ({ sim, run }) => {
        sim.agentQuestion(run, "which file?");
        sim.agentEnd(run, "waiting");
      },
    ];
    s.start();
    s.tick();
    expect(s.states().get("spec")!.producing).toMatchObject({ kind: "question" });
    expect(s.step()).toEqual([]);
    s.answer("ok.txt");
    expect(s.step()).toEqual([
      { kind: "plan_run", run: "issue-1-r2", goal: "spec", reason: "retry after the owner answered issue-1-r1", rework: false, cause: 8 },
    ]);
  });

  const twoAgents = () =>
    policyGraph(
      "odd",
      [
        { name: "a", kind: "ai", target: "writer", make: ["a.md"] },
        { name: "b", kind: "ai", target: "writer", make: ["b.md"] },
        { name: "x", kind: "approval", target: "$owner", requires: ["b", "a"], redoWhen: ["a"] },
      ],
      ["x"],
    );
  const asks = (q: string) => ({ sim, run }: { sim: Sim; run: string }) => {
    sim.agentQuestion(run, q);
    sim.agentEnd(run, "waiting");
  };

  test("an answered question is retried even when another goal's run was planned while it waited", () => {
    const s = new Sim(twoAgents());
    s.agents.a = [asks("which file?")];
    s.start();
    s.tick(); // a asks and ends waiting; b, independent, is planned meanwhile
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r2 b: due, never produced$/);
    s.tick(); // b runs
    s.answer("ok.txt");
    const ans = s.entries.at(-1)!.seq;
    expect(s.step()).toEqual([{ kind: "plan_run", run: "issue-1-r3", goal: "a", reason: "retry after the owner answered issue-1-r1", rework: false, cause: ans }]);
  });

  test("one answer answers one question: the newest open one; the other stays open", () => {
    const s = new Sim(twoAgents());
    s.agents.a = [asks("which file?")];
    s.agents.b = [asks("which label?")];
    s.start();
    s.tick(); // a asks; b planned
    s.tick(); // b asks
    expect(s.states().get("a")!.producing).toMatchObject({ kind: "question", run: { run: "issue-1-r1" } });
    expect(s.states().get("b")!.producing).toMatchObject({ kind: "question", run: { run: "issue-1-r2" } });
    expect(s.step()).toEqual([]);

    s.answer("bug");
    const first = s.entries.at(-1)!.seq;
    expect(s.states().get("a")!.producing).toMatchObject({ kind: "question" });
    expect(s.states().get("b")!.producing).toBeUndefined();
    expect(s.step()).toEqual([{ kind: "plan_run", run: "issue-1-r3", goal: "b", reason: "retry after the owner answered issue-1-r2", rework: false, cause: first }]);

    s.answer("ok.txt");
    const second = s.entries.at(-1)!.seq;
    expect(questions(readHistory(s.entries)).map((q) => [q.run.run, q.answer?.seq])).toEqual([
      ["issue-1-r1", second],
      ["issue-1-r2", first],
    ]);
    expect(s.states().get("a")!.producing).toBeUndefined();
  });

  test("ending waiting without a question escalates", () => {
    const s = new Sim(story());
    s.agents.spec = [({ sim, run }) => sim.agentEnd(run, "waiting")];
    s.start();
    expect(s.tick().slice(-2)[0]).toBe("7 escalated run issue-1-r1 ended waiting without a question");
  });

  test("the rework limit escalates instead of planning (hotfix: rework 1)", () => {
    const s = new Sim(hotfixGraph());
    s.agents.review = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
      ({ sim, run }) => sim.agentEnd(run),
    ];
    s.start();
    s.ticks(4);
    expect(kinds(s.log, "escalated")).toEqual(["escalated rework limit 1 reached: review failed (F1 open)"]);
    expect(s.entries.filter((e) => e.kind === "run.planned" && e.data.rework).length).toBe(1);
  });

  test("a rejection doesn't count against the limit, even at rework 0", () => {
    const g = { ...story(), limits: { rework: 0 } };
    const s = new Sim(g);
    s.start();
    s.tick();
    s.reject("spec-approved", "again");
    expect(s.step()).toMatchObject([{ kind: "plan_run", goal: "spec", from: "spec-approved", rework: false }]);
  });

  test("a wait for the owner past limits.wait escalates, counted from its waiting entry", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.advance(3 * DAY);
    expect(s.step()).toEqual([]); // exactly the limit is not longer than it
    s.advance(1);
    expect(s.step()).toEqual([{ kind: "escalate", reason: "spec-approved waited 3d for the owner", goal: "spec-approved", cause: 8 }]);
  });

  test("now may be a Date, epoch milliseconds or an ISO string", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    const t = s.now + 3 * DAY + 1;
    const want = step(s.entries, s.graph, t);
    expect(names(want)).toEqual(["escalate spec-approved"]);
    expect(step(s.entries, s.graph, new Date(t))).toEqual(want);
    expect(step(s.entries, s.graph, new Date(t).toISOString())).toEqual(want);
  });

  test("the wait clock counts from the later of its waiting entry and the last approved escalation", () => {
    const s = new Sim(story());
    s.agents.spec = [({ sim, run }) => sim.agentEnd(run, "stuck", "x")];
    s.start();
    s.tick(); // stuck: escalated
    s.advance(2 * DAY);
    s.approve("escalation");
    s.tick(); // spec again, ends ok; waiting spec-approved now
    s.advance(DAY);
    expect(s.step()).toEqual([]);
    s.advance(2 * DAY + 1);
    expect(names(s.step())).toEqual(["escalate spec-approved"]);
  });

  test("no wait limit (triage has none): never escalates", () => {
    const s = new Sim({ ...story(), limits: { rework: 2 } });
    s.start();
    s.tick();
    s.advance(400 * DAY);
    expect(s.step()).toEqual([]);
  });

  test("while an escalation is open nothing else is planned or taken", () => {
    const s = atReadyApproved();
    s.add("escalated", "runtime", { reason: "something" });
    s.base = "C2";
    s.observe();
    expect(s.step()).toEqual([{ kind: "ask", goal: "escalation", versions: {} }]);
    s.exec(s.step()[0]!);
    expect(s.step()).toEqual([]);
    s.approve("escalation");
    expect(names(s.step())).toEqual(["take_action up-to-date"]);
  });

  test("a run that ends during an open escalation still gets its evidence", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.add("run.planned", "runtime", { run: "issue-1-r2", goal: "spec", reason: "x", rework: false });
    s.add("escalated", "runtime", { reason: "x" });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.add("run.ended", "agent:issue-1-r2", { status: "ok", files: { "spec.md": HEX("e") } });
    expect(names(s.step())).toEqual(["record_evidence spec"]);
  });

  test("escalation rejected closes abandoned", () => {
    const s = atReadyApproved();
    s.add("escalated", "runtime", { reason: "x" });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.reject("escalation", "stop");
    expect(s.step()).toEqual([{ kind: "close", reason: "abandoned" }]);
  });

  test("approving an escalation raised by a failed action with no rework retries it once", () => {
    const s = atReadyApproved();
    s.failAction.ready = "the forge said no";
    s.approve("ready-approved");
    s.settle();
    s.approve("escalation");
    s.settle();
    expect(kinds(s.log, "escalated")).toEqual(["escalated ready failed (the forge said no), no rework"]);
    expect(s.entries.findLast((e) => e.kind === "action.finished")!.data).toMatchObject({ key: "issue-1/ready/2", ok: true });
  });
});

describe("findings", () => {
  test("open blocking = raised minus resolved, by any findings goal; non-blocking ones don't block", () => {
    const s = new Sim(story());
    s.start();
    s.add("run.planned", "runtime", { run: "issue-1-r1", goal: "review", reason: "x", rework: false });
    s.add("finding.raised", "agent:issue-1-r1", { fid: "F1", blocking: true, title: "a", diff: "D1" });
    s.add("finding.raised", "agent:issue-1-r1", { fid: "F2", blocking: false, title: "b", diff: "D1" });
    s.add("finding.raised", "agent:issue-1-r1", { fid: "F3", blocking: true, title: "c", diff: "D1" });
    s.add("run.planned", "runtime", { run: "issue-1-r2", goal: "review", reason: "x", rework: false });
    s.add("finding.resolved", "agent:issue-1-r2", { fid: "F1", diff: "D2" });
    const h = readHistory(s.entries);
    expect(openBlocking(h)).toEqual(["F3"]);
    expect(openBlocking(h, 6)).toEqual(["F1", "F3"]);
  });
});

describe("done on own evidence (NOTES, kernel readings)", () => {
  test("merged observed holds while up-to-date is stale after an observed base move", () => {
    const s = atReadyCrossed();
    s.merge(false);
    s.observe();
    s.pushBase(); // merging moves the base, as a real forge would
    s.observe();
    const st = s.states();
    expect(st.get("up-to-date")!.state).toBe("due");
    expect(st.get("merged")!.state).toBe("blocked");
    expect(finishedPolicy(s.entries, s.graph)).toBe("merged");
    expect(s.step()).toEqual([]);
  });

  test("a done action with ok current evidence finishes even when an upstream goal went stale", () => {
    const s = atReadyCrossed();
    s.pushBase();
    s.observe();
    const g = { ...story(), done: ["ready"] };
    expect(s.states().get("ready")!.state).toBe("blocked"); // holding stays transitive for states
    expect(finishedPolicy(s.entries, g)).toBe("ready");
    expect(step(s.entries, g, s.now)).toEqual([]);
  });
});

describe("§7.4 undo: back to draft (rulings R8, R14, R20)", () => {
  /** A conflicting base move after ready was taken; the coder's rework merges the base. */
  function conflictAfterReady(): { s: Sim; from: number } {
    const s = atReadyCrossed();
    const from = s.log.length;
    s.agents.code = [undefined as never, ({ sim, run }) => (sim.agentMergeBase(), sim.agentEnd(run))];
    s.pushBase(["ok.txt"]);
    return { s, from };
  }

  test("ready held, then up-to-date goes stale: the undo, alone, before update-branch (R20)", () => {
    const { s } = conflictAfterReady();
    expect(s.state("ready")).toBe("holds");
    s.observe();
    expect(s.state("up-to-date")).toBe("due");
    expect(s.step()).toEqual([
      { kind: "take_action", goal: "ready", action: "mark-ready", key: "issue-1/ready/undo-1", params: {}, versions: {}, touchesWorktree: false, undo: true },
    ]);
  });

  test("a goal in the closure producing (a run live, not a rework) calls for the undo (R20)", () => {
    const s = atReadyCrossed();
    s.add("run.planned", "runtime", { run: "issue-1-r5", goal: "description", reason: "by hand", rework: false });
    started(s, "issue-1-r5", "description");
    expect(s.state("description")).toBe("producing");
    expect(s.step()).toEqual([
      { kind: "take_action", goal: "ready", action: "mark-ready", key: "issue-1/ready/undo-1", params: {}, versions: {}, touchesWorktree: false, undo: true },
    ]);
  });

  test("no undo while every goal in the closure holds, tick after tick (comments has no on:)", () => {
    const s = atReadyCrossed();
    for (let i = 0; i < 3; i++) {
      s.advance(DAY / 4);
      expect(s.tick().some((l) => l.includes("/undo-"))).toBe(false);
    }
    expect(s.state("comments")).toBe("holds");
    expect(s.pr!.ready).toBe(true);
  });

  test("no undo before ready is first taken: a base move under the draft PR", () => {
    const s = atReadyApproved();
    s.pushBase();
    s.observe();
    expect(s.state("up-to-date")).toBe("due");
    expect(s.step().some((a) => a.kind === "take_action" && a.undo)).toBe(false);
  });

  test("one undo only: once undone, no second undo while the goals still don't hold", () => {
    const s = atReadyCrossed();
    s.pushBase();
    s.observe();
    s.exec(s.step()[0]!); // the undo
    expect(s.pr!.ready).toBe(false);
    s.observe();
    expect(s.step()).toMatchObject([{ kind: "take_action", goal: "up-to-date", key: "issue-1/up-to-date/2" }]);
  });

  test("a clean base move under a ready PR: draft first, merge, retest, ready taken again with no question (R20)", () => {
    const s = atReadyCrossed();
    const from = s.log.length;
    const firstWait = s.entries.findLast((e) => e.kind === "waiting" && e.data.goal === "merged")!;
    s.pushBase();
    s.tick();
    expect(kinds(s.log.slice(from), "action.requested", "action.finished", "evidence", "waiting")).toEqual([
      "action.requested issue-1/ready/undo-1",
      "action.finished issue-1/ready/undo-1 ok",
      "action.requested issue-1/up-to-date/2",
      "action.finished issue-1/up-to-date/2 ok",
      'evidence tests ok {"$files":"T2"}',
      "action.requested issue-1/pr/2", // the head moved to the merge commit
      "action.finished issue-1/pr/2 ok",
      "action.requested issue-1/ready/2", // ready-approved still holds: the diff did not change
      "action.finished issue-1/ready/2 ok",
      "waiting merged for world", // asked anew: the undo closed the wait before it
    ]);
    expect(s.log.slice(from).some((l) => l.includes("waiting ready-approved"))).toBe(false);
    expect(s.entries.some((e) => e.kind === "run.planned" && e.seq > firstWait.seq)).toBe(false);
    expect(s.pr!.ready).toBe(true);
    expect(s.state("ready")).toBe("holds");
    const st = s.states().get("merged")!;
    expect(st.producing).toMatchObject({ kind: "wait", who: "world" });
    expect((st.producing as { seq: number }).seq).toBeGreaterThan(firstWait.seq);
    s.merge();
    expect(bare(s.tick()).slice(-1)).toEqual(["issue.closed merged"]);
  });

  test("merged's wait does not count while ready isn't holding; once it holds again its clock starts anew", () => {
    const s = atReadyCrossed();
    s.advance(2 * DAY);
    s.pushBase();
    s.observe(); // up-to-date stale: ready and merged blocked
    expect(s.states().get("merged")!).toMatchObject({ state: "blocked", blockedBy: ["ready"] });
    expect(s.states().get("merged")!.producing).toBeUndefined();
    s.advance(2 * DAY); // 4 days since the first wait, longer than limits.wait
    expect(s.step().some((a) => a.kind === "escalate")).toBe(false);
    s.settle();
    expect(s.entries.some((e) => e.kind === "escalated")).toBe(false);
    s.advance(2 * DAY); // 2 days since the new wait
    expect(s.step()).toEqual([]);
    s.advance(2 * DAY);
    expect(s.step()[0]).toMatchObject({ kind: "escalate", goal: "merged" });
  });

  test("a policy whose ready has redo-when: code: after a clean base move, the undo, then ready taken again", () => {
    const g = withGoals(story(), [{ name: "ready", kind: "action", target: "mark-ready", requires: ["ready-approved", "up-to-date", "comments", "code"], redoWhen: ["code"] }]);
    const s = atReadyApproved(g);
    s.approve("ready-approved");
    s.tick();
    const from = s.log.length;
    s.pushBase();
    s.tick();
    const actions = kinds(s.log.slice(from), "action.finished");
    expect(actions[0]).toBe("action.finished issue-1/ready/undo-1 ok");
    expect(actions).toContain("action.finished issue-1/ready/2 ok");
    expect(actions.filter((l) => l.includes("/undo-"))).toHaveLength(1);
    expect(s.state("ready")).toBe("holds");
  });

  test("a conflicting base move: the undo first, then update-branch fails, then the rework with no second undo", () => {
    const { s } = conflictAfterReady();
    s.observe();
    expect(s.step()).toEqual([
      { kind: "take_action", goal: "ready", action: "mark-ready", key: "issue-1/ready/undo-1", params: {}, versions: {}, touchesWorktree: false, undo: true },
    ]);
    s.exec(s.step()[0]!); // the undo
    s.exec(s.step()[0]!); // update-branch, failed
    expect(s.state("up-to-date")).toBe("failed");
    expect(s.step()).toMatchObject([{ kind: "plan_run", goal: "code", from: "up-to-date" }]);
  });

  test("undo, the conflict's rework, approval again, ready taken again, merged closes (the live case)", () => {
    const { s, from } = conflictAfterReady();
    s.tick(); // update-branch fails, undo, the coder merges the base
    s.tick(); // review
    s.tick(); // the PR body, pr pushed, up-to-date ok, ready-approved asked at D2
    expect(s.states().get("ready")!).toMatchObject({ state: "blocked", blockedBy: ["ready-approved"] });
    s.approve("ready-approved");
    s.tick();
    s.merge();
    s.tick();
    expect(kinds(s.log.slice(from), "action.requested", "action.finished", "waiting", "issue.closed", "run.planned")).toEqual([
      "action.requested issue-1/ready/undo-1",
      "action.finished issue-1/ready/undo-1 ok",
      "action.requested issue-1/up-to-date/2",
      "action.finished issue-1/up-to-date/2 failed",
      "run.planned issue-1-r5 code from up-to-date: failed (merge conflict: ok.txt), rework 1 of 2",
      "run.planned issue-1-r6 review: due, stale (code changed: D1 → D2)",
      "run.planned issue-1-r7 description: due, stale (code changed: D1 → D2)",
      "action.requested issue-1/pr/2",
      "action.finished issue-1/pr/2 ok",
      "action.requested issue-1/up-to-date/3",
      "action.finished issue-1/up-to-date/3 ok",
      "waiting ready-approved for owner",
      "action.requested issue-1/ready/2", // takings count without undos
      "action.finished issue-1/ready/2 ok",
      "waiting merged for world", // asked again: the wait before the undo is closed
      "issue.closed merged",
    ]);
  });

  test("red tests at the merged tree: the undo, then the rework", () => {
    const s = atReadyCrossed();
    const from = s.log.length;
    s.checkOk = (tree) => tree !== "T2"; // the merge's tree fails the tests
    s.pushBase();
    s.tick();
    expect(kinds(s.log.slice(from), "action.finished", "evidence", "run.planned").slice(0, 4)).toEqual([
      "action.finished issue-1/ready/undo-1 ok",
      "action.finished issue-1/up-to-date/2 ok",
      'evidence tests failed {"$files":"T2"}',
      "run.planned issue-1-r5 code from tests: failed (tests failed), rework 1 of 2",
    ]);
    expect(s.pr!.ready).toBe(false);
  });

  test("an open review thread fails comments: the undo", () => {
    const s = atReadyCrossed();
    s.comment("c1");
    s.observe();
    expect(s.state("comments")).toBe("failed");
    expect(s.step()).toMatchObject([{ kind: "take_action", goal: "ready", key: "issue-1/ready/undo-1", undo: true }]);
  });

  test("a rework run planned for a goal in the requires closure calls for the undo, even with no failure held", () => {
    const s = atReadyCrossed();
    s.add("run.planned", "runtime", { run: "issue-1-r5", goal: "code", reason: "by hand", rework: true });
    expect(s.state("comments")).not.toBe("failed");
    expect(s.step()[0]).toMatchObject({ kind: "take_action", goal: "ready", undo: true });
  });

  test("after an undo the goal has no evidence: what it requires holding again at the same versions makes it due, taken anew", () => {
    const s = atReadyCrossed();
    s.comment("c1");
    s.observe(); // comments failed: ready no longer holds
    expect(names(s.step())).toEqual(["take_action ready"]);
    s.exec(s.step()[0]!);
    s.resolveComment("c1"); // the world resolves it before any rework ran
    s.observe();
    const st = s.states().get("ready")!;
    expect(st).toMatchObject({ state: "due", due: { why: "again-after-undo" }, versions: {} });
    expect(st.held).toBeUndefined();
    expect(s.step().find((a) => a.kind === "take_action")).toMatchObject({ key: "issue-1/ready/2", action: "mark-ready" });
    expect(s.step().find((a) => a.kind === "take_action")).not.toHaveProperty("undo");
  });

  test("the merged wait is closed by the undo; once ready holds again it is asked anew, its clock from then", () => {
    const { s } = conflictAfterReady();
    const firstWait = s.entries.findLast((e) => e.kind === "waiting" && e.data.goal === "merged")!;
    s.settle();
    expect(s.states().get("merged")!).toMatchObject({ state: "blocked", blockedBy: ["ready"] });
    expect(s.states().get("merged")!.producing).toBeUndefined();
    s.advance(4 * DAY); // longer than limits.wait since the first wait
    s.tick();
    s.tick();
    s.tick();
    s.approve("ready-approved");
    s.settle();
    const waits = s.entries.filter((e) => e.kind === "waiting" && e.data.goal === "merged");
    expect(waits).toHaveLength(2);
    expect(waits[1]!.seq).toBeGreaterThan(firstWait.seq);
    expect(s.states().get("merged")!.producing).toMatchObject({ kind: "wait", who: "world", seq: waits[1]!.seq });
    expect(s.entries.some((e) => e.kind === "escalated")).toBe(false);
  });

  test("an undo requested and not finished is not asked again; its replay finishes it", () => {
    const { s } = conflictAfterReady();
    s.observe();
    s.exec(s.step()[0]!); // the undo
    s.entries.pop(); // the crash: action.requested undo-1 without action.finished
    s.log.pop();
    const again = s.step();
    expect(again.some((a) => a.kind === "take_action" && a.goal === "ready")).toBe(false);
    s.add("action.finished", "runtime", { action: "mark-ready", goal: "ready", key: "issue-1/ready/undo-1", ok: true, result: { summary: "PR #1 back to draft" }, replayed: true, versions: {} });
    expect(s.step().some((a) => a.kind === "take_action" && a.goal === "ready")).toBe(false);
    expect(s.step()).toMatchObject([{ kind: "take_action", goal: "up-to-date", key: "issue-1/up-to-date/2" }]);
  });

  test("an undo is taken even while an escalation is open", () => {
    const s = atReadyCrossed();
    s.add("escalated", "runtime", { reason: "something" });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    expect(s.step()).toEqual([]);
    s.pushBase();
    s.observe();
    expect(names(s.step())).toEqual(["take_action ready"]); // up-to-date stale calls for it (R20); update-branch waits for the escalation
  });

  test("a failed undo escalates once; approved, the undo is tried again", () => {
    const { s } = conflictAfterReady();
    s.failAction.ready = "PR #1 is closed";
    s.settle();
    expect(kinds(s.log, "action.finished", "escalated")).toContain("escalated ready: return the PR to draft failed (PR #1 is closed)");
    expect(s.step()).toEqual([]);
    s.approve("escalation");
    expect(s.step()[0]).toMatchObject({ kind: "take_action", key: "issue-1/ready/undo-2", undo: true });
  });

  test("an action that declares no undo leaves its effect standing (pr, up-to-date)", () => {
    const { s, from } = conflictAfterReady();
    s.tick();
    const undos = s.log.slice(from).filter((l) => l.includes("/undo-"));
    expect(undos.length).toBeGreaterThan(0);
    expect(undos.every((l) => l.includes("issue-1/ready/undo-"))).toBe(true);
  });

  test("holding: no undo", () => {
    const s = atReadyCrossed();
    expect(s.step()).toEqual([]);
  });
});

describe("idle: an open issue that can't run under its pinned policy", () => {
  test("unassigned, no policy label, two policy labels, a name that is no policy: idle; the one label back: not", () => {
    for (const [labels, assignee] of [
      [["flaiwheel", "policy:story"], null],
      [["flaiwheel", "policy:story"], "someone-else"],
      [["flaiwheel"], "you"],
      [["flaiwheel", "policy:story", "policy:hotfix"], "you"],
      [["flaiwheel", "policy:stroy"], "you"],
    ] as [string[], string | null][]) {
      const s = new Sim(story());
      s.start();
      s.tick();
      s.observeIssue(labels, assignee);
      expect(isIdle(readHistory(s.entries))).toBe(true);
      expect(s.step()).toEqual([]);
      s.observeIssue(["flaiwheel", "policy:story"]);
      expect(isIdle(readHistory(s.entries))).toBe(false);
    }
  });

  test("idle while a run is live: the run stops as idle; once stopped, nothing; back, the goal is planned again", () => {
    const s = new Sim(story());
    s.start();
    s.observe();
    s.add("run.planned", "runtime", { run: "issue-1-r1", goal: "spec", reason: "due, never produced", rework: false });
    started(s, "issue-1-r1", "spec");
    s.observeIssue(["flaiwheel", "policy:story"], null);
    expect(s.step()).toEqual([{ kind: "stop_run", run: "issue-1-r1" }]);
    s.exec(s.step()[0]!);
    expect(s.step()).toEqual([]);
    s.observeIssue(["flaiwheel", "policy:story"], "you");
    expect(s.step()).toMatchObject([{ kind: "plan_run", run: "issue-1-r2", goal: "spec", rework: false }]);
  });

  test("nothing escalates while idle; back, the wait clock starts at the return (GOLDENS 21)", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.observeIssue(["flaiwheel", "policy:story"], null);
    s.advance(4 * DAY);
    expect(s.step()).toEqual([]);
    s.observeIssue(["flaiwheel", "policy:story"], "you");
    const back = s.entries.at(-1)!;
    expect(readHistory(s.entries).returnedFromIdle?.seq).toBe(back.seq);
    s.advance(2 * DAY);
    expect(s.step()).toEqual([]);
    s.advance(DAY + 1);
    expect(names(s.step())).toEqual(["escalate spec-approved"]);
  });

  test("a return from idle starts the rework count again", () => {
    const s = new Sim(hotfixGraph());
    s.agents.review = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
      ({ sim, run }) => sim.agentEnd(run),
    ];
    s.start();
    s.ticks(3);
    expect(reworkCount(readHistory(s.entries))).toBe(1);
    s.observeIssue(["flaiwheel", "policy:hotfix"], null);
    s.observeIssue(["flaiwheel", "policy:hotfix"], "you");
    expect(reworkCount(readHistory(s.entries))).toBe(0);
  });

  test("a pause doesn't answer an open escalation", () => {
    const s = new Sim(story());
    s.agents.spec = [({ sim, run }) => sim.agentEnd(run, "stuck", "x")];
    s.start();
    s.tick();
    expect(openEscalation(readHistory(s.entries))).toBeDefined();
    s.observeIssue(["flaiwheel", "policy:story"], null);
    s.observeIssue(["flaiwheel", "policy:story"], "you");
    expect(escalationState(readHistory(s.entries)).kind).toBe("open");
    expect(s.step()).toEqual([]);
  });
});

describe("swap: policy.swapped pins another policy's graph", () => {
  test("the issue runs under the swapped graph; evidence carries over by goal name (GOLDENS 20)", () => {
    const s = new Sim(triageGraph());
    s.start();
    s.tick();
    expect(finishedPolicy(s.entries, s.graph)).toBe("comment");
    s.swap(story());
    const h = readHistory(s.entries);
    expect(h.pinned?.policy).toBe("story");
    expect(isIdle(h)).toBe(false);
    expect(finishedPolicy(s.entries, s.graph)).toBeUndefined();
    s.observe();
    expect(s.step()).toMatchObject([{ kind: "plan_run", goal: "spec", reason: "due, never produced" }]);
  });

  test("a policy label naming another policy, before the swap is pinned, leaves the old one idle", () => {
    const s = new Sim(triageGraph());
    s.start();
    s.observeIssue(["flaiwheel", "policy:story"]);
    expect(isIdle(readHistory(s.entries))).toBe(true);
    expect(s.step()).toEqual([]);
  });

  test("a swap to a policy whose done goal already holds finishes at once", () => {
    const s = new Sim(triageGraph());
    s.start();
    s.tick();
    s.swap({ ...triageGraph(), policy: "answers" });
    expect(finishedPolicy(s.entries, s.graph)).toBe("comment");
    expect(s.step()).toEqual([]);
  });

  test("a swap answers an open escalation: no decided entry; the rework count starts again (GOLDENS 22)", () => {
    const s = new Sim(hotfixGraph());
    s.agents.review = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
      ({ sim, run }) => sim.agentEnd(run),
    ];
    s.start();
    s.ticks(4);
    expect(openEscalation(readHistory(s.entries))).toBeDefined();
    s.swap({ ...hotfixGraph(), policy: "fix" });
    const h = readHistory(s.entries);
    expect(escalationState(h).kind).toBe("swapped");
    expect(openEscalation(h)).toBeUndefined();
    expect(h.decided.get("escalation")).toBeUndefined();
    expect(reworkCount(h)).toBe(0);
    expect(s.step()).toMatchObject([{ kind: "plan_run", goal: "code", from: "review", reason: "failed (F1 open), rework 1 of 1", rework: true }]);
  });

  test("a swap answers an escalation about a failure nothing reworks as an approval does: due again", () => {
    const s = new Sim(story());
    s.agents.spec = [({ sim, run }) => sim.agentEnd(run, "stuck", "x")];
    s.start();
    s.tick();
    s.swap({ ...story(), policy: "story2" });
    expect(s.step()).toMatchObject([{ kind: "plan_run", goal: "spec" }]);
  });

  test("the wait clock starts again at a swap", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.advance(2 * DAY);
    s.swap({ ...story(), policy: "story2" });
    s.advance(2 * DAY);
    expect(s.step()).toEqual([]);
    s.advance(DAY + 1);
    expect(names(s.step())).toEqual(["escalate spec-approved"]);
  });
});

describe("helpers", () => {
  test("formatDuration", () => {
    expect(formatDuration(3 * DAY)).toBe("3d");
    expect(formatDuration(2000, true)).toBe("2 s");
    expect(formatDuration(30 * MIN, true)).toBe("30 m");
    expect(formatDuration(3_600_000)).toBe("1h");
    expect(formatDuration(1500)).toBe("1500ms");
  });

  test("$files is the branch's tree even at an empty diff (update-branch after a base merge left nothing to deliver)", () => {
    const s = new Sim(story());
    s.start();
    s.branch = { diff: null, tree: "T1" };
    s.observe();
    const h = readHistory(s.entries);
    expect(targetVersion("$files", h, () => undefined)).toBe("T1");
    expect(targetVersion("$change", h, () => undefined)).toBeUndefined();
  });

  test("bare drops the seq", () => {
    expect(bare(["12 x y"])).toEqual(["x y"]);
  });
});
