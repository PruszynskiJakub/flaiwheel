/**
 * Kernel tables (SPEC §7): hand-built journals fed through `step`, one rule per test.
 * Journals are built with the simulator's `add` (validated entries) or played up to a point and then edited.
 */
import { describe, expect, test } from "bun:test";
import {
  formatDuration,
  openBlocking,
  producedGoalOf,
  questions,
  readHistory,
  reworkCount,
  step,
  waitsOnSubjects,
  type Action,
} from "../../src/kernel/index.ts";
import type { FlatGraph } from "../../src/schema/index.ts";
import { OBSERVATIONS, type ObservationModule } from "../../src/vocab/index.ts";
import { bare, DAY, kinds, Sim } from "../helpers/kernel-sim.ts";
import { graphOf, load, MIGRATIONS } from "../helpers/load.ts";

/** A conditional judge goal behind `ready-approved` (people last), off unless auth/** changed. */
const SEC_REVIEW = `overlays:
  - if: paths(auth/**)
    goals:
      sec-review: { by: judge, on: code, needs: [tests], rework: builder }
      ready: { needs: [sec-review] }
`;

const story = (team?: string) => graphOf(load(team !== undefined ? { team } : {}), "story");
const hotfix = () => graphOf(load(), "hotfix");
const triage = () => graphOf(load(), "triage");

function types(actions: Action[]): string[] {
  return actions.map((a) => `${a.type}${"goal" in a ? ` ${a.goal}` : a.type === "close" ? ` ${a.reason}` : ""}`);
}

/** Played up to `waiting ready-approved`, as story-happy: spec, builder, judge, then the PR body's writer. */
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

/** Played up to the builder's run ending: code holds at D1 T1, tests asked by the builder. */
function atCode(graph = story()): Sim {
  const s = new Sim(graph);
  s.start();
  s.tick();
  s.approve("spec-approved");
  s.tick();
  return s;
}

describe("§7.1 goal states", () => {
  test("a fresh subject: the first goal is due, everything after it blocked", () => {
    const s = new Sim(story());
    s.start();
    s.observe();
    const st = s.states();
    expect(st.get("spec")!.state).toBe("due");
    expect(st.get("spec")!.dueReason).toBe("due, never produced");
    expect(st.get("spec-approved")!).toMatchObject({ state: "blocked", blockedBy: ["spec"] });
    expect(st.get("up-to-date")!.blockedBy).toEqual(["pr"]);
  });

  test("on: base is blocked until the base is observed", () => {
    const s = atReadyApproved();
    const at = s.entries.findIndex((e) => e.kind === "observed" && e.data.sensor === "base");
    s.entries.splice(at, 1);
    // seqs no longer matter to the kernel's reading here; states only
    expect(s.states().get("up-to-date")!).toMatchObject({ state: "blocked", blockedBy: ["base"] });
  });

  test("producing: a planned run, a live run, a door requested and not finished, an open wait", () => {
    const s = new Sim(story());
    s.start();
    s.settle();
    expect(s.state("spec")).toBe("producing");
    const a = atReadyApproved();
    expect(a.states().get("ready-approved")!.producing).toMatchObject({ kind: "wait", who: "owner" });
    const d = atCode();
    d.tick(); // judge
    d.tick(); // the PR body's writer, then pr crossed
    d.entries.splice(d.entries.findIndex((e) => e.kind === "door.finished"));
    expect(d.states().get("pr")!.producing).toMatchObject({ kind: "door", key: "issue-1/pr/1" });
    expect(types(d.step())).toEqual([]);
  });

  test("failed: the latest evidence at the current versions is a failure", () => {
    const s = atCode(); // the judge issue-1-r3 is planned
    s.add("run.started", "runtime", { run: "issue-1-r3", capability: "judge", harness: "scripted", model: null, runner: "snapshot", cwd: "/x", versions: { code: "D1" } });
    s.agentFinding("issue-1-r3", "F1");
    s.agentEnd("issue-1-r3");
    expect(s.state("review")).toBe("due"); // the run ended: no evidence until it is recorded
    s.exec(s.step()[0]!);
    expect(s.state("review")).toBe("failed");
    expect(s.states().get("review")!.failure!.held.text).toBe("F1 open");
  });

  test("holds is transitive: evidence at the current versions, but a needed goal is stale, is blocked", () => {
    const s = atReadyApproved();
    s.branch = { diff: "D1", tree: "T9" }; // the branch moved without changing the diff
    s.observe();
    const st = s.states();
    expect(st.get("tests")!.state).toBe("due");
    expect(st.get("review")!.state).toBe("blocked");
    expect(st.get("review")!.blockedBy).toEqual(["tests"]);
    expect(st.get("ready")!.state).toBe("blocked");
  });

  test("off: a false goal if; off counts as holding for needs", () => {
    const g = story(MIGRATIONS);
    const s = new Sim(g);
    s.agents.builder = [
      ({ sim, run }) => {
        sim.agentCommit(["ok.txt"]);
        sim.agentCheck(run);
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.ticks(3);
    s.approve("ready-approved");
    s.tick();
    expect(s.state("migration-approved")).toBe("off");
    expect(s.log.some((l) => l.includes("door.finished issue-1/ready/1 ok"))).toBe(true);
  });

  test("off never satisfies done", () => {
    const r = load({
      policies: {
        "odd.yaml": "policy: odd\nstarts: { issue: { labels: [odd, flaiwheel] } }\ngoals:\n  a: { by: writer, if: labels(never) }\ndone: [a]\n",
      },
    });
    const s = new Sim(graphOf(r, "odd"));
    s.start();
    expect(s.state("a")).toBe("off");
    expect(s.step()).toEqual([]);
  });

  test("an unknown if (no paths yet) is not off", () => {
    const s = new Sim(story(MIGRATIONS));
    s.start();
    expect(s.state("migration-approved")).toBe("blocked");
  });

  test("people last: an approval is due only once the check and agent goals on its target hold", () => {
    const s = new Sim(story(MIGRATIONS));
    s.agents.builder = [
      ({ sim, run }) => {
        sim.agentCommit(["migrations/001.sql"]);
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.tick();
    s.settle();
    // code holds; tests ran by policy; review is planned, not run
    const st = s.states();
    expect(st.get("migration-approved")!).toMatchObject({ state: "blocked", blockedBy: ["review", "description"] });
    expect(s.entries.some((e) => e.kind === "waiting" && e.data.goal === "migration-approved")).toBe(false);
    s.tick(); // review
    expect(s.states().get("migration-approved")!).toMatchObject({ state: "blocked", blockedBy: ["description"] });
    s.tick(); // the PR body's writer
    const w = s.entries.findIndex((e) => e.kind === "waiting" && e.data.goal === "migration-approved");
    const r = s.entries.findIndex((e) => e.kind === "evidence" && e.data.goal === "description");
    expect(w).toBeGreaterThan(r);
  });

  test("people last: an off agent goal behind an approval counts as holding, so the approval is still asked", () => {
    const s = new Sim(story(SEC_REVIEW));
    s.agents.builder = [
      ({ sim, run }) => {
        sim.agentCommit(["ok.txt"]);
        sim.agentCheck(run);
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.ticks(4);
    const st = s.states();
    expect(st.get("sec-review")!.state).toBe("off");
    expect(st.get("ready-approved")!.state).toBe("producing");
    expect(s.entries.some((e) => e.kind === "waiting" && e.data.goal === "ready-approved")).toBe(true);
    s.approve("ready-approved");
    s.ticks(2);
    s.merge();
    s.ticks(2);
    expect(s.log.at(-1)).toBe(`${s.entries.length} subject.closed merged`);
  });

  test("people last: the same conditional agent goal, on, keeps the approval blocked until it holds", () => {
    const s = new Sim(story(SEC_REVIEW));
    s.agents.builder = [
      ({ sim, run }) => {
        sim.agentCommit(["auth/login.ts"]);
        sim.agentCheck(run);
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.tick(); // builder
    s.tick(); // review
    s.tick(); // the PR body's writer
    expect(s.states().get("ready-approved")!).toMatchObject({ state: "blocked", blockedBy: ["sec-review"] });
    s.tick(); // sec-review
    expect(s.states().get("sec-review")!.state).toBe("holds");
    expect(s.entries.some((e) => e.kind === "waiting" && e.data.goal === "ready-approved")).toBe(true);
  });

});

describe("§5 products, views and staleness", () => {
  test("code is the latest branch value; judge and approval read the diff, checks and open-pr the tree", () => {
    const s = atReadyApproved();
    s.branch = { diff: "D1", tree: "T5" };
    s.observe();
    const st = s.states();
    expect(st.get("tests")!.versions).toEqual({ code: "T5" });
    expect(st.get("tests")!.dueReason).toBe("due, stale (code changed: T1 → T5)");
    expect(st.get("review")!.state).toBe("blocked"); // needs tests
    s.settle(); // the check runs at T5: review holds again at D1, without a judge
    expect(s.state("review")).toBe("holds");
    expect(s.states().get("ready-approved")!.producing).toMatchObject({ kind: "wait" });
  });

  test("text: an approval is bound to the spec's hash", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.approve("spec-approved");
    expect(s.state("spec-approved")).toBe("holds");
    s.add("evidence", "runtime", { goal: "spec", ok: true, class: "attested", versions: {}, product: { text: "H9" }, detail: {}, run: "issue-1-r1" });
    expect(s.states().get("spec-approved")!).toMatchObject({ state: "due", versions: { spec: "H9" } });
    expect(types(s.step())).toEqual(["ask spec-approved"]);
  });

  test("decision ids: the label door is bound to the decider's outcome", () => {
    const s = new Sim(triage());
    s.issue = { labels: [], assignee: "you" };
    s.start();
    s.tick();
    expect(s.entries.find((e) => e.kind === "door.requested")).toBeDefined();
    const fin = s.entries.find((e) => e.kind === "door.finished")!;
    expect(fin.data).toMatchObject({ versions: { outcome: "accept" } });
    expect(s.log.at(-1)).toBe(`${s.entries.length} subject.closed labelled`);
  });

  test("receipts: open-pr is stale when the branch head changes (implied), up-to-date when the base or tree does", () => {
    const s = atReadyApproved();
    expect(s.states().get("pr")!.versions).toEqual({ description: "H2", head: s.branch!.head! });
    expect(s.states().get("up-to-date")!.versions).toEqual({ base: "C0", tree: "T1" });
    s.base = "C7";
    s.observe();
    expect(s.state("up-to-date")).toBe("due");
    expect(s.state("pr")).toBe("holds");
  });

  test("receipts: open-pr's implied version is the head commit, so a new commit at an earlier tree is pushed again (R1, GOLDENS 12)", () => {
    const s = atReadyApproved();
    const head = s.branch!.head!;
    expect(s.states().get("pr")!.versions).toEqual({ description: "H2", head });
    // a new commit with the same diff and tree (a resolution that brings the tree back): checks and the judge hold
    s.branch = { diff: s.branch!.diff, tree: s.branch!.tree };
    s.observe();
    expect(s.state("tests")).toBe("holds");
    expect(s.state("review")).toBe("holds");
    expect(s.state("pr")).toBe("due");
    s.settle();
    const fin = s.entries.findLast((e) => e.kind === "door.finished" && e.data.goal === "pr")!;
    expect(fin.data).toMatchObject({ key: "issue-1/pr/2", ok: true, versions: { head: s.branch!.head } });
    expect(s.state("pr")).toBe("holds");
  });

  test("the latest evidence at the current versions counts: a revert makes older evidence current again", () => {
    const s = atReadyApproved();
    const head = s.branch!.head;
    s.branch = { diff: "D4", tree: "T4" };
    s.observe();
    s.add("evidence", "runtime", { goal: "tests", ok: true, class: "computed", versions: { code: "T4" }, product: {}, detail: {} });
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
  test("each failure evidence plans at most one rework run; after it ends a door is due again", () => {
    const s = atCode(story("overlays: [ { goals: { pr: { with: { wall: [INTERNAL-ONLY] } } } } ]\n"));
    s.failDoor.pr = 'wall: "INTERNAL-ONLY" in notes.txt';
    s.agents.builder = [
      () => undefined,
      ({ sim, run }) => sim.agentEnd(run), // commits nothing
    ];
    s.tick(); // judge
    s.tick(); // the PR body's writer; pr fails; builder planned
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r5 builder for pr: failed \(wall: "INTERNAL-ONLY" in notes.txt\), rework 1 of 2$/);
    expect(s.entries.at(-1)).toMatchObject({ cause: s.entries.length - 1 });
    expect(types(s.step())).toEqual([]);
    s.tick(); // builder ends without a commit: the door is due again, crossed under key /2
    expect(s.entries.filter((e) => e.kind === "door.requested" && e.data.goal === "pr").map((e) => (e.data as { key: string }).key)).toEqual([
      "issue-1/pr/1",
      "issue-1/pr/2",
    ]);
    expect(s.entries.filter((e) => e.kind === "run.planned" && e.data.rework).length).toBe(1);
  });

  test("a failed check reworks once; when the rework ends the check runs again", () => {
    const s = atReadyApproved();
    // someone moves the branch; tests fail at the new tree
    s.checkOk = (t) => t !== "T2";
    s.branch = { diff: "D2", tree: "T2" };
    s.agents.builder = [() => undefined, ({ sim, run }) => sim.agentEnd(run)];
    s.settle();
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r5 builder for tests: failed \(tests failed\), rework 1 of 2$/);
    s.tick(); // builder ends ok, nothing new: code evidence again at D2 T2, tests due again
    const checks = s.entries.filter((e) => e.kind === "evidence" && e.data.goal === "tests" && e.data.class === "computed" && e.data.run === undefined);
    expect(checks.length).toBe(2);
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r6 builder for tests: failed \(tests failed\), rework 2 of 2$/);
  });

  test("a failed goal without rework escalates; after approval it is due again", () => {
    const s = atReadyApproved();
    s.failDoor.ready = "the forge said no";
    s.approve("ready-approved");
    s.settle();
    expect(s.log.slice(-4)).toEqual([
      "31 door.requested issue-1/ready/1",
      "32 door.finished issue-1/ready/1 failed",
      "33 escalated ready failed (the forge said no), no rework",
      "34 waiting escalation for owner",
    ]);
    s.approve("escalation");
    expect(types(s.step())).toEqual(["cross_door ready"]);
    expect((s.step()[0] as { key: string }).key).toBe("issue-1/ready/2");
  });

  test("a failure without rework is handled only by an escalation about it (cause), not by any later escalation", () => {
    const s = atReadyApproved();
    s.failDoor.ready = "the forge said no";
    s.approve("ready-approved");
    // execute until the door has failed, but not the escalation the kernel then asks for
    for (let i = 0; i < 10; i++) {
      s.observe();
      const acts = s.step();
      if (acts[0]?.type === "escalate") break;
      for (const a of acts) s.exec(a);
    }
    const failed = s.entries.at(-1)!;
    expect(failed).toMatchObject({ kind: "door.finished", data: { ok: false } });
    // an unrelated escalation (about an earlier entry) is written and approved
    s.add("escalated", "runtime", { reason: "run issue-1-r4 stuck: unrelated" }, { cause: failed.seq - 1 });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.approve("escalation");
    expect(s.state("ready")).toBe("failed");
    expect(s.step()).toEqual([{ type: "escalate", reason: "ready failed (the forge said no), no rework", goal: "ready", cause: failed.seq }]);
  });

  test("an observe goal with its rework done stays producing until its value changes", () => {
    const s = atReadyApproved();
    s.comment("c1");
    s.ticks(3);
    expect(s.state("comments")).toBe("producing");
    s.comment("c2");
    s.observe();
    // a new value is a new failure: one more rework
    expect(types(s.step())).toEqual(["plan_run comments"]);
  });

  test("a rejected approval reworks the producer of its on-target and is not counted", () => {
    const s = atReadyApproved();
    s.reject("ready-approved", "rename the file");
    const a = s.step();
    expect(a).toEqual([
      {
        type: "plan_run",
        run: "issue-1-r5",
        goal: "ready-approved",
        capability: "builder",
        reason: 'rejected ("rename the file"), rework not counted',
        rework: false,
        cause: 30,
      },
    ]);
  });

  test("a rejected approval with no agent behind its target escalates", () => {
    const r = load({
      policies: {
        "signoff.yaml":
          "policy: signoff\nstarts: { issue: { labels: [signoff, flaiwheel] } }\ngoals:\n  t: { by: decider }\n  ok: { approve: owner, needs: [t] }\ndone: [ok]\n",
      },
    });
    const s = new Sim(graphOf(r, "signoff"));
    s.start();
    s.tick();
    s.reject("ok", "no");
    expect(s.step()).toEqual([{ type: "escalate", reason: "ok failed (no), no rework", goal: "ok", cause: s.entries.length }]);
  });

  test("rework count: runs planned with rework since the last approved escalation", () => {
    const s = new Sim(story());
    s.start();
    const h0 = readHistory(s.entries);
    expect(h0.runs.length).toBe(0);
    s.add("run.planned", "runtime", { run: "issue-1-r1", goal: "tests", capability: "builder", reason: "x", rework: true });
    s.add("run.crashed", "runtime", { run: "issue-1-r1" });
    s.add("escalated", "runtime", { reason: "x" });
    s.add("decided", "owner", { goal: "escalation", verdict: "approve", versions: {} });
    s.add("run.planned", "runtime", { run: "issue-1-r2", goal: "tests", capability: "builder", reason: "x", rework: true });
    s.add("run.planned", "runtime", { run: "issue-1-r3", goal: "tests", capability: "builder", reason: "x", rework: false });
    expect(reworkCount(readHistory(s.entries))).toBe(1);
  });

  test("a policy without a rework limit never escalates for it", () => {
    const s = new Sim({ ...story(), limits: {} });
    s.agents.judge = Array.from({ length: 6 }, () => ({ sim, run }: { sim: Sim; run: string }) => {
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
  test("a done goal holding closes the subject; a closed subject steps to nothing", () => {
    const s = atReadyApproved();
    s.approve("ready-approved");
    s.tick();
    s.merge();
    s.observe();
    expect(s.step()).toEqual([{ type: "close", reason: "merged" }]);
    s.exec(s.step()[0]!);
    expect(s.step()).toEqual([]);
  });

  test("idempotent: twice without executing gives the same; executing removes what the journal now shows", () => {
    const s = new Sim(story());
    s.start();
    s.observe();
    const a1 = s.step();
    expect(s.step()).toEqual(a1);
    expect(types(a1)).toEqual(["plan_run spec"]);
    s.exec(a1[0]!);
    expect(s.step()).toEqual([]);
  });

  test("doors, approvals and world waits are returned together, in graph order", () => {
    const s = new Sim(story(MIGRATIONS));
    s.agents.builder = [
      ({ sim, run }) => {
        sim.agentCommit(["migrations/001.sql"]);
        sim.agentCheck(run);
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.tick();
    s.add("run.started", "runtime", { run: "issue-1-r3", capability: "judge", harness: "scripted", model: null, runner: "snapshot", cwd: "/x", versions: { code: "D1" } });
    s.agentEnd("issue-1-r3");
    s.exec(s.step()[0]!);
    s.exec(s.step()[0]!); // plan the PR body's writer
    s.add("run.started", "runtime", { run: "issue-1-r4", capability: "writer/pr", harness: "scripted", model: null, runner: "subject-folder", cwd: "/x", versions: { code: "D1" } });
    s.agentEnd("issue-1-r4");
    s.exec(s.step()[0]!);
    expect(types(s.step())).toEqual(["cross_door pr", "ask migration-approved"]);
    const w = atReadyApproved();
    w.approve("ready-approved");
    w.settle();
    expect(types(w.step())).toEqual([]);
    expect(w.log.slice(-2)).toEqual(["33 observed pr-merged open", "34 waiting merged for world"]);
  });

  test("one door per step", () => {
    const r = load({
      policies: {
        "two.yaml":
          "policy: two\nstarts: { issue: { labels: [two, flaiwheel] } }\ngoals:\n  outcome: { by: decider }\n  a: { door: label, on: outcome }\n  b: { door: mark-ready, on: outcome }\n  end: { door: label, needs: [a, b] }\ndone: [end]\n",
      },
    });
    const s = new Sim(graphOf(r, "two"));
    s.pr = { number: 1, state: "open", ready: false, comments: [], tree: "T0" };
    s.start();
    s.tick();
    const doors = s.entries.filter((e) => e.kind === "door.requested").map((e) => (e.data as { goal: string }).goal);
    expect(doors).toEqual(["a", "b", "end"]);
    const s2 = new Sim(graphOf(r, "two"));
    s2.start();
    s2.settle();
    s2.add("run.started", "runtime", { run: "issue-1-r1", capability: "decider", harness: "scripted", model: null, runner: "subject-folder", cwd: "/x", versions: {} });
    s2.agentOutcome("issue-1-r1", "accept");
    s2.agentEnd("issue-1-r1");
    s2.exec(s2.step()[0]!);
    expect(types(s2.step())).toEqual(["cross_door a"]);
  });

  test("a door that touches the worktree waits while a run is live", () => {
    const s = atReadyApproved();
    s.base = "C2";
    s.observe();
    expect(types(s.step())).toEqual(["cross_door up-to-date"]);
    s.add("run.planned", "runtime", { run: "issue-1-r4", goal: "review", capability: "judge", reason: "x", rework: false });
    expect(types(s.step())).toEqual([]);
    s.add("run.ended", "agent:issue-1-r4", { status: "stuck" }, { note: "no idea" });
    // the run is over (stuck escalates first)
    expect(types(s.step())).toEqual(["escalate review"]);
  });

  test("plans a run only when none is planned or live", () => {
    const s = new Sim(story());
    s.start();
    s.add("run.planned", "runtime", { run: "issue-1-r1", goal: "spec", capability: "writer", reason: "due, never produced", rework: false });
    expect(s.step()).toEqual([]);
    s.add("run.started", "runtime", { run: "issue-1-r1", capability: "writer", harness: "scripted", model: null, runner: "subject-folder", cwd: "/x", versions: {} });
    expect(s.step()).toEqual([]);
  });

  test("record_evidence per capability: writer fills the text hash, builder reads the branch, decider its outcome", () => {
    const s = new Sim(story());
    s.start();
    s.observe();
    s.exec(s.step()[0]!);
    s.add("run.started", "runtime", { run: "issue-1-r1", capability: "writer", harness: "scripted", model: null, runner: "subject-folder", cwd: "/x", versions: {} });
    s.add("run.ended", "agent:issue-1-r1", { status: "ok" });
    expect(s.step()).toEqual([
      { type: "record_evidence", run: "issue-1-r1", goal: "spec", ok: true, class: "attested", versions: {}, product: {}, detail: {}, fill: "text", cause: 6 },
    ]);

    const b = new Sim(story());
    b.start();
    b.tick();
    b.approve("spec-approved");
    b.agents.builder = [({ sim, run }) => sim.agentEnd(run)]; // nothing committed
    b.tick();
    const ev = b.entries.find((e) => e.kind === "evidence" && e.data.goal === "code")!;
    expect(ev.data).toMatchObject({ ok: false, detail: { summary: "nothing committed" }, versions: { "spec-approved": "issue-1:9" } });
    expect(b.entries.at(-2)!.kind).toBe("escalated"); // code has no rework

    const d = new Sim(triage());
    d.issue = { labels: [], assignee: "you" };
    d.agents.decider = [({ sim, run }) => sim.agentEnd(run)];
    d.start();
    d.tick();
    expect(d.entries.find((e) => e.kind === "evidence")!.data).toMatchObject({ ok: false, detail: { summary: "no outcome recorded" } });
  });

  test("a rework run's evidence is for the goal its capability produces upstream", () => {
    const g = story();
    expect(producedGoalOf({ goal: "review", capability: "builder" }, g)!.name).toBe("code");
    expect(producedGoalOf({ goal: "spec-approved", capability: "writer" }, g)!.name).toBe("spec");
    expect(producedGoalOf({ goal: "comments", capability: "builder" }, g)!.name).toBe("code");
    expect(producedGoalOf({ goal: "review", capability: "judge" }, g)!.name).toBe("review");
  });

  test("a policy if false at start closes skipped", () => {
    const r = load({
      policies: {
        "guarded.yaml":
          "policy: guarded\nextends: pr-delivery\nstarts: { issue: { labels: [flaiwheel, guarded], assignee: owner } }\nif: not labels(skip)\n",
      },
    });
    const s = new Sim(graphOf(r, "guarded"));
    s.issue = { labels: ["flaiwheel", "guarded", "skip"], assignee: "you" };
    s.start();
    expect(s.step()).toEqual([{ type: "close", reason: "skipped" }]);
    const ok = new Sim(graphOf(r, "guarded"));
    ok.issue = { labels: ["flaiwheel", "guarded"], assignee: "you" };
    ok.start();
    expect(types(ok.step())).toEqual(["plan_run code"]);
  });
});

describe("§7.4 fixed behaviour", () => {
  test("a crash plans the same goal again, not as rework; the second crash in a row escalates; approval retries", () => {
    const s = new Sim(story());
    s.agents.builder = [() => "crash", () => "crash"];
    s.start();
    s.tick();
    s.approve("spec-approved");
    expect(s.tick()).toEqual([
      "10 run.planned issue-1-r2 builder for code: due, never produced",
      "11 run.started issue-1-r2",
      "12 run.crashed issue-1-r2",
      "13 run.planned issue-1-r3 builder for code: retry after crash of issue-1-r2",
    ]);
    expect(s.entries[12]).toMatchObject({ cause: 12, data: { rework: false } });
    expect(s.tick()).toEqual([
      "14 run.started issue-1-r3",
      "15 run.crashed issue-1-r3",
      "16 escalated run issue-1-r3 crashed twice in a row for code",
      "17 waiting escalation for owner",
    ]);
    s.approve("escalation");
    expect(s.tick()[0]).toBe("19 run.planned issue-1-r4 builder for code: retry after crash of issue-1-r3");
    expect(s.state("code")).toBe("holds");
  });

  test("a stuck run escalates with its note", () => {
    const s = new Sim(story());
    s.agents.writer = [({ sim, run }) => sim.agentEnd(run, "stuck", "the issue is empty")];
    s.start();
    expect(s.tick().slice(-2)).toEqual(["7 escalated run issue-1-r1 stuck: the issue is empty", "8 waiting escalation for owner"]);
  });

  test("a question: the goal waits for the answer, then is planned again", () => {
    const s = new Sim(story());
    s.agents.writer = [
      ({ sim, run }) => {
        sim.agentAsk(run, "which file?");
        sim.agentEnd(run, "waiting");
      },
    ];
    s.start();
    s.tick();
    expect(s.states().get("spec")!.producing).toMatchObject({ kind: "question" });
    expect(s.step()).toEqual([]);
    s.answer("ok.txt");
    expect(s.step()).toEqual([
      { type: "plan_run", run: "issue-1-r2", goal: "spec", capability: "writer", reason: "retry after the owner answered issue-1-r1", rework: false, cause: 8 },
    ]);
  });

  test("an answered question is retried even when another goal's run was planned while it waited", () => {
    const r = load({
      policies: {
        "odd.yaml":
          "policy: odd\nstarts: { issue: { labels: [odd, flaiwheel] } }\ngoals:\n  a: { by: writer }\n  b: { by: decider }\n  x: { approve: owner, on: a, needs: [b] }\ndone: [x]\n",
      },
    });
    const s = new Sim(graphOf(r, "odd"));
    s.agents.writer = [
      ({ sim, run }) => {
        sim.agentAsk(run, "which file?");
        sim.agentEnd(run, "waiting");
      },
    ];
    s.start();
    s.tick(); // a asks and ends waiting; b, independent, is planned meanwhile
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r2 decider for b: due, never produced$/);
    s.tick(); // b runs
    s.answer("ok.txt");
    const ans = s.entries.at(-1)!.seq;
    expect(s.step()).toEqual([
      { type: "plan_run", run: "issue-1-r3", goal: "a", capability: "writer", reason: "retry after the owner answered issue-1-r1", rework: false, cause: ans },
    ]);
  });

  test("one answer answers one question: the newest open one; the other stays open", () => {
    // regression: `answered` names no question, and one answer used to release every waiting run
    const r = load({
      policies: {
        "odd.yaml":
          "policy: odd\nstarts: { issue: { labels: [odd, flaiwheel] } }\ngoals:\n  a: { by: writer }\n  b: { by: decider }\n  x: { approve: owner, on: a, needs: [b] }\ndone: [x]\n",
      },
    });
    const s = new Sim(graphOf(r, "odd"));
    const asks = (q: string) => ({ sim, run }: { sim: Sim; run: string }) => {
      sim.agentAsk(run, q);
      sim.agentEnd(run, "waiting");
    };
    s.agents.writer = [asks("which file?")];
    s.agents.decider = [asks("which label?")];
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
    expect(s.step()).toEqual([
      { type: "plan_run", run: "issue-1-r3", goal: "b", capability: "decider", reason: "retry after the owner answered issue-1-r2", rework: false, cause: first },
    ]);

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
    s.agents.writer = [({ sim, run }) => sim.agentEnd(run, "waiting")];
    s.start();
    expect(s.tick().slice(-2)[0]).toBe("7 escalated run issue-1-r1 ended waiting without a question");
  });

  test("the rework limit escalates instead of planning (hotfix: rework 1)", () => {
    const s = new Sim(hotfix());
    s.agents.judge = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
      ({ sim, run }) => sim.agentEnd(run),
    ];
    s.start();
    s.ticks(4);
    expect(s.entries.filter((e) => e.kind === "escalated").map((e) => (e.data as { reason: string }).reason)).toEqual([
      "rework limit 1 reached: review failed (F1 open)",
    ]);
  });

  test("a wait for the owner past limits.wait escalates, counted from its waiting entry", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.advance(3 * DAY);
    expect(s.step()).toEqual([]); // exactly the limit is not longer than it
    s.advance(1);
    expect(s.step()).toEqual([{ type: "escalate", reason: "spec-approved waited 3d for the owner", goal: "spec-approved", cause: 8 }]);
  });

  test("the wait clock counts from the later of its waiting entry and the last approved escalation", () => {
    const s = new Sim(story());
    s.agents.writer = [({ sim, run }) => sim.agentEnd(run, "stuck", "x")];
    s.start();
    s.tick(); // stuck: escalated
    s.advance(2 * DAY);
    s.approve("escalation");
    s.tick(); // writer again, ends ok; waiting spec-approved now
    s.advance(DAY);
    expect(s.step()).toEqual([]);
    s.advance(2 * DAY + 1);
    expect(types(s.step())).toEqual(["escalate spec-approved"]);
  });

  test("no wait limit (triage has none): never escalates", () => {
    const s = new Sim({ ...story(), limits: { rework: 2 } });
    s.start();
    s.tick();
    s.advance(400 * DAY);
    expect(s.step()).toEqual([]);
  });

  test("while an escalation is open nothing else is planned or crossed", () => {
    const s = atReadyApproved();
    s.add("escalated", "runtime", { reason: "something" });
    s.base = "C2";
    s.observe();
    expect(s.step()).toEqual([{ type: "ask", goal: "escalation", versions: {} }]);
    s.exec(s.step()[0]!);
    expect(s.step()).toEqual([]);
    s.approve("escalation");
    expect(types(s.step())).toEqual(["cross_door up-to-date"]);
  });

  test("a run that ends during an open escalation still gets its evidence", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.add("run.planned", "runtime", { run: "issue-1-r2", goal: "spec", capability: "writer", reason: "x", rework: false });
    s.add("escalated", "runtime", { reason: "x" });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.add("run.ended", "agent:issue-1-r2", { status: "ok" });
    expect(types(s.step())).toEqual(["record_evidence spec"]);
  });

  test("escalation rejected closes abandoned", () => {
    const s = atReadyApproved();
    s.add("escalated", "runtime", { reason: "x" });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.reject("escalation", "stop");
    expect(s.step()).toEqual([{ type: "close", reason: "abandoned" }]);
  });
});

describe("findings", () => {
  test("open blocking = raised minus resolved, by any judge; non-blocking ones don't block", () => {
    const s = new Sim(story());
    s.start();
    s.add("run.planned", "runtime", { run: "issue-1-r1", goal: "review", capability: "judge", reason: "x", rework: false });
    s.add("finding.raised", "agent:issue-1-r1", { fid: "F1", blocking: true, title: "a", diff: "D1" });
    s.add("finding.raised", "agent:issue-1-r1", { fid: "F2", blocking: false, title: "b", diff: "D1" });
    s.add("finding.raised", "agent:issue-1-r1", { fid: "F3", blocking: true, title: "c", diff: "D1" });
    s.add("run.planned", "runtime", { run: "issue-1-r2", goal: "review", capability: "judge", reason: "x", rework: false });
    s.add("finding.resolved", "agent:issue-1-r2", { fid: "F1", diff: "D2" });
    const h = readHistory(s.entries);
    expect(openBlocking(h)).toEqual(["F3"]);
    expect(openBlocking(h, 6)).toEqual(["F1", "F3"]);
  });

  test("judge evidence is ok iff none is open at its diff", () => {
    const s = atCode();
    s.agents.judge = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1", false, "style");
        sim.agentEnd(run);
      },
    ];
    s.tick();
    expect(s.entries.find((e) => e.kind === "evidence" && e.data.goal === "review")!.data).toMatchObject({ ok: true, detail: { open: [], diff: "D1" } });
  });
});

/** A copy of a graph with one goal changed. */
function withGoal(g: FlatGraph, name: string, change: (goal: FlatGraph["goals"][number]) => FlatGraph["goals"][number]): FlatGraph {
  return { ...g, goals: g.goals.map((x) => (x.name === name ? change(x) : x)) };
}

/** Played up to `ready` crossed ok and `merged` waiting for the world. */
function atReadyCrossed(): Sim {
  const s = atReadyApproved();
  s.approve("ready-approved");
  s.tick();
  return s;
}

describe("fan-out general rules (fanout-goals §4)", () => {
  test("done closes on own evidence: merged observed holds while up-to-date is stale after an observed base move", () => {
    const s = atReadyCrossed();
    s.merge();
    s.observe(); // observed pr-merged merged
    s.pushBase(); // merging moves the base, as a real forge would
    s.observe(); // observed base C2
    const st = s.states();
    expect(st.get("up-to-date")!.state).toBe("due");
    expect(st.get("merged")!.state).toBe("blocked");
    expect(s.step()).toEqual([{ type: "close", reason: "merged" }]);
  });

  test("a done door goal with ok current evidence closes even when an upstream goal went stale", () => {
    const s = atReadyCrossed();
    s.pushBase();
    s.observe();
    const g = { ...story(), done: ["ready"] };
    expect(s.states().get("ready")!.state).toBe("blocked"); // holding stays transitive for states
    expect(step(s.entries, g, s.now)).toEqual([{ type: "close", reason: "ready" }]);
  });

  test("a done goal that is off never closes", () => {
    const s = atReadyCrossed();
    const g = { ...withGoal(story(), "ready", (x) => ({ ...x, if: ["labels(never)"] })), done: ["ready"] };
    expect(types(step(s.entries, g, s.now))).not.toContain("close ready");
    expect(step(s.entries, g, s.now).some((a) => a.type === "close")).toBe(false);
  });

  test("a failure without rework stays failed while its escalation waits for the owner", () => {
    // regression: the goal read `due again after escalation` as soon as the escalation was written
    const s = atReadyApproved();
    s.failDoor.ready = "the forge said no";
    s.approve("ready-approved");
    s.settle();
    expect(s.log.at(-1)).toBe("34 waiting escalation for owner");
    const st = s.states().get("ready")!;
    expect(st.state).toBe("failed");
    expect(st.dueReason).toBeUndefined();
    expect(st.failure).toMatchObject({ handled: false });
    expect(s.step()).toEqual([]);
  });

  test("a failure without rework whose escalation is rejected stays failed and the subject closes abandoned", () => {
    const s = atReadyApproved();
    s.failDoor.ready = "the forge said no";
    s.approve("ready-approved");
    s.settle();
    s.reject("escalation", "not worth it");
    expect(s.state("ready")).toBe("failed");
    expect(s.step()).toEqual([{ type: "close", reason: "abandoned" }]);
  });

  test("approving an escalation raised by a failed door with no rework makes the door due again (no re-escalation)", () => {
    // fanout-goals §4.2: already built (NOTES, Chunk 3: a failure without rework is handled by the escalation about it)
    const s = atReadyApproved();
    s.failDoor.ready = "the forge said no";
    s.approve("ready-approved");
    s.settle();
    expect(s.log.at(-2)).toBe("33 escalated ready failed (the forge said no), no rework");
    s.approve("escalation");
    const st = s.states().get("ready")!;
    expect(st.state).toBe("due");
    expect(st.dueReason).toBe("due again after escalation");
    const actions = s.step();
    expect(actions.some((a) => a.type === "escalate")).toBe(false);
    expect(actions).toMatchObject([{ type: "cross_door", goal: "ready", key: "issue-1/ready/2" }]);
    s.settle();
    expect(kinds(s.log, "escalated")).toEqual(["escalated ready failed (the forge said no), no rework"]);
  });

  test("waitsOnSubjects observation pending beyond limits.wait does not escalate; a plain observation still does", () => {
    const s = atReadyCrossed();
    expect(s.states().get("merged")!.producing).toMatchObject({ kind: "wait", who: "world" });
    s.advance(3 * DAY + 1);
    expect(types(s.step())).toEqual(["escalate merged"]);
    // the same goal over a module that waits on subjects (a fixture registered in the registry for this test)
    const registry = OBSERVATIONS as Record<string, ObservationModule>;
    registry["subjects-fixture"] = { ...OBSERVATIONS["pr-merged"]!, name: "subjects-fixture", waitsOnSubjects: true };
    try {
      const g = withGoal(story(), "merged", (x) => ({ ...x, producer: { kind: "observe", name: "subjects-fixture" } }));
      expect(waitsOnSubjects(g.goals.find((x) => x.name === "merged")!)).toBe(true);
      expect(waitsOnSubjects(story().goals.find((x) => x.name === "merged")!)).toBe(false);
      expect(step(s.entries, g, s.now)).toEqual([]);
    } finally {
      delete registry["subjects-fixture"];
    }
  });

  test("builder rework with no produced goal: evidence is stale once code moves", () => {
    // the loader now accepts rework: builder over by: builder/x (a code producer of another skill); producedGoalOf
    // finds no by: builder goal, so the rework's evidence is written against the reacting goal with no versions
    const g = withGoal(story(), "code", (x) => ({ ...x, producer: { kind: "by", name: "builder/x" } }));
    const s = new Sim(g);
    s.checkOk = (tree) => tree !== "T1";
    s.agents.builder = [
      ({ sim, run }) => {
        sim.agentCommit();
        sim.agentCheck(run); // tests failed at T1
        sim.agentEnd(run);
      },
      ({ sim, run }) => {
        sim.agentCommit(); // D2 T2, no check of its own
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.tick();
    expect(s.log.at(-1)).toMatch(/run.planned issue-1-r3 builder for tests: failed \(tests failed\), rework 1 of 2$/);
    expect(producedGoalOf({ goal: "tests", capability: "builder" }, g)).toBeUndefined();
    const lines = bare(s.tick());
    // the attested evidence lands on tests with no versions: never at tests' current versions ({ code: T2 })
    expect(lines).toContain("evidence tests ok {}");
    expect(lines).toContain('evidence tests ok {"code":"T2"}'); // the check ran again on the moved code
    const st = s.states().get("tests")!;
    expect(st.state).toBe("holds");
    expect(st.held!.versions).toEqual({ code: "T2" });
  });

  test("builder rework with no produced goal that moves nothing: the failure lapses through the ended rework run", () => {
    const g = withGoal(story(), "code", (x) => ({ ...x, producer: { kind: "by", name: "builder/x" } }));
    const s = new Sim(g);
    s.checkOk = (tree) => tree !== "T1";
    s.agents.builder = [
      ({ sim, run }) => {
        sim.agentCommit();
        sim.agentCheck(run);
        sim.agentEnd(run);
      },
      ({ sim, run }) => sim.agentEnd(run), // commits nothing new
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.tick();
    s.settle();
    const h = readHistory(s.entries);
    const r3 = h.runs.find((r) => r.run === "issue-1-r3")!;
    expect(r3.planned.data.rework).toBe(true);
    // launch r3 by hand and record its evidence
    s.add("run.started", "runtime", { run: "issue-1-r3", capability: "builder", harness: "scripted", model: null, runner: "worktree", cwd: "/x", versions: {} });
    s.agentEnd("issue-1-r3");
    const rec = s.step();
    expect(rec).toMatchObject([{ type: "record_evidence", goal: "tests", ok: true, versions: {} }]);
    s.exec(rec[0]!);
    const st = s.states().get("tests")!;
    expect(st.held!.ok).toBe(false); // the attested ok is at no current version; the failure at T1 is still current
    expect(st.state).toBe("due");
    expect(st.dueReason).toBe("due again after rework issue-1-r3");
    expect(types(s.step())).toEqual(["run_check tests"]);
  });
});

describe("helpers", () => {
  test("formatDuration", () => {
    expect(formatDuration(3 * DAY)).toBe("3d");
    expect(formatDuration(2000, true)).toBe("2 s");
    expect(formatDuration(3_600_000)).toBe("1h");
    expect(formatDuration(1500)).toBe("1500ms");
  });
});
