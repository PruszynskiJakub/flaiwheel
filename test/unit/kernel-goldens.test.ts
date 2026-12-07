/**
 * Kernel-level mirrors of GOLDENS.md scenarios: the simulator executes step's actions by appending
 * what the runtime would write. Seq numbers match the goldens where the scenario shows them.
 */
import { describe, expect, test } from "bun:test";
import { step } from "../../src/kernel/index.ts";
import { bare, DAY, Sim } from "../helpers/kernel-sim.ts";
import { graphOf, load } from "../helpers/load.ts";

const story = (team?: string) => graphOf(load(team !== undefined ? { team } : {}), "story");

/** As story-happy up to `waiting ready-approved` (issue-1:29). */
function upToReadyApproved(s: Sim): void {
  s.start();
  s.tick();
  s.tick();
  s.approve("spec-approved");
  s.tick();
  s.tick();
  s.tick();
  expect(s.log.at(-1)).toBe("29 waiting ready-approved for owner");
}

function expectIdempotent(s: Sim): void {
  expect(step(s.entries, s.graph, s.now)).toEqual(step(s.entries, s.graph, s.now));
}

describe("golden 1: story-happy", () => {
  test("issue to merged PR, entry by entry", () => {
    const s = new Sim(story());
    s.start();
    expect(s.tick()).toEqual([
      "3 observed base C0",
      "4 run.planned issue-1-r1 writer for spec: due, never produced",
      "5 run.started issue-1-r1",
      "6 run.ended ok",
      "7 evidence spec ok {}",
      "8 waiting spec-approved for owner",
    ]);
    expect(s.tick()).toEqual([]);
    s.approve("spec-approved");
    expect(s.tick()).toEqual([
      "10 run.planned issue-1-r2 builder for code: due, never produced",
      "11 run.started issue-1-r2",
      "12 evidence tests ok {\"code\":\"T1\"}",
      "13 run.ended ok",
      "14 observed branch {\"diff\":\"D1\",\"tree\":\"T1\"}",
      "15 evidence code ok {\"spec-approved\":\"issue-1:9\"}",
      "16 run.planned issue-1-r3 judge for review: due, never produced",
    ]);
    expect(s.tick()).toEqual([
      "17 run.started issue-1-r3",
      "18 run.ended ok",
      "19 evidence review ok {\"code\":\"D1\"}",
      "20 run.planned issue-1-r4 writer/pr for description: due, never produced",
    ]);
    expect(s.tick()).toEqual([
      "21 run.started issue-1-r4",
      "22 run.ended ok",
      "23 evidence description ok {\"code\":\"D1\"}",
      "24 door.requested issue-1/pr/1",
      "25 door.finished issue-1/pr/1 ok",
      "26 observed pr-comments {\"open\":[]}",
      "27 door.requested issue-1/up-to-date/1",
      "28 door.finished issue-1/up-to-date/1 ok",
      "29 waiting ready-approved for owner",
    ]);
    const st = s.states();
    expect([...st].map(([g, x]) => `${g}:${x.state}`)).toEqual([
      "spec:holds",
      "spec-approved:holds",
      "code:holds",
      "tests:holds",
      "review:holds",
      "description:holds",
      "pr:holds",
      "up-to-date:holds",
      "comments:holds",
      "ready-approved:producing",
      "ready:blocked",
      "merged:blocked",
    ]);
    expect(st.get("ready")!.blockedBy).toEqual(["ready-approved"]);
    s.approve("ready-approved");
    expect(s.tick()).toEqual([
      "31 door.requested issue-1/ready/1",
      "32 door.finished issue-1/ready/1 ok",
      "33 observed pr-merged open",
      "34 waiting merged for world",
    ]);
    s.merge();
    expect(s.tick()).toEqual(["35 observed pr-merged merged", "36 subject.closed merged"]);
    expect(s.tick()).toEqual([]);
    expect(s.entries.filter((e) => e.kind === "run.planned").length).toBe(4);
  });
});

describe("golden 3: story-review-rework", () => {
  test("blocking finding, one rework, a second judge resolves it", () => {
    const s = new Sim(story());
    s.agents.judge = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
      ({ sim, run }) => {
        sim.agentResolve(run, "F1");
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.ticks(6);
    expect(s.log.slice(17, 32)).toEqual([
      "18 finding.raised F1",
      "19 run.ended ok",
      "20 evidence review failed {\"code\":\"D1\"}",
      "21 run.planned issue-1-r4 builder for review: failed (F1 open), rework 1 of 2",
      "22 run.started issue-1-r4",
      "23 evidence tests ok {\"code\":\"T2\"}",
      "24 run.ended ok",
      "25 observed branch {\"diff\":\"D2\",\"tree\":\"T2\"}",
      "26 evidence code ok {\"spec-approved\":\"issue-1:9\"}",
      "27 run.planned issue-1-r5 judge for review: due, stale (code changed: D1 → D2)",
      "28 run.started issue-1-r5",
      "29 finding.resolved F1",
      "30 run.ended ok",
      "31 evidence review ok {\"code\":\"D2\"}",
      "32 run.planned issue-1-r6 writer/pr for description: due, never produced",
    ]);
    expect(s.entries.find((e) => e.seq === 20 && e.kind === "evidence")?.data).toMatchObject({ detail: { open: ["F1"], diff: "D1" } });
    expect(s.log.at(-1)).toBe("41 waiting ready-approved for owner");
  });
});

describe("golden 4: story-rework-limit-escalation", () => {
  test("limit reached, escalated once, owner rejects, abandoned", () => {
    const s = new Sim(story("overlays: [ { limits: { rework: 1 } } ]\n"));
    s.agents.judge = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
      ({ sim, run }) => sim.agentEnd(run),
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.ticks(5);
    expect(s.log.slice(28)).toEqual([
      "29 run.ended ok",
      "30 evidence review failed {\"code\":\"D2\"}",
      "31 escalated rework limit 1 reached: review failed (F1 open)",
      "32 waiting escalation for owner",
    ]);
    expect(s.entries[30]).toMatchObject({ kind: "escalated", cause: 30, data: { goal: "review" } });
    expect(s.state("review")).toBe("failed");
    expectIdempotent(s);
    s.reject("escalation", "not worth it");
    expect(s.tick()).toEqual(["34 subject.closed abandoned"]);
    expect(s.tick()).toEqual([]);
    expect(s.entries.filter((e) => e.kind === "escalated").length).toBe(1);
    expect(s.pr).toBeNull();
  });

  test("approving instead lets the rework go ahead, and the count restarts", () => {
    const s = new Sim(story("overlays: [ { limits: { rework: 1 } } ]\n"));
    s.agents.judge = [
      ({ sim, run }) => {
        sim.agentFinding(run, "F1");
        sim.agentEnd(run);
      },
      ({ sim, run }) => sim.agentEnd(run),
      ({ sim, run }) => {
        sim.agentResolve(run, "F1");
        sim.agentEnd(run);
      },
    ];
    s.start();
    s.tick();
    s.approve("spec-approved");
    s.ticks(5);
    s.approve("escalation");
    expect(s.tick()[0]).toBe("34 run.planned issue-1-r6 builder for review: failed (F1 open), rework 1 of 1");
  });
});

describe("golden 8: story-time-stop", () => {
  test("run stopped at the time limit escalates; approval plans the goal again", () => {
    const s = new Sim(story("overlays: [ { limits: { time: 2s } } ]\n"));
    s.agents.builder = [() => "stop"];
    s.start();
    s.tick();
    s.approve("spec-approved");
    expect(s.tick()).toEqual([
      "10 run.planned issue-1-r2 builder for code: due, never produced",
      "11 run.started issue-1-r2",
      "12 run.stopped issue-1-r2",
      "13 escalated run issue-1-r2 stopped at the time limit (2 s)",
      "14 waiting escalation for owner",
    ]);
    expect(s.tick()).toEqual([]);
    s.approve("escalation");
    const t = s.tick();
    expect(t.slice(0, 2)).toEqual(["16 run.planned issue-1-r3 builder for code: due, never produced", "17 run.started issue-1-r3"]);
    s.ticks(2);
    expect(s.pr).not.toBeNull();
  });
});

describe("golden 11: story-base-moves-clean", () => {
  test("tests rerun, the PR is pushed again, review and approval hold", () => {
    const s = new Sim(story());
    upToReadyApproved(s);
    s.pushBase();
    expect(s.tick()).toEqual([
      "30 observed base C2",
      "31 door.requested issue-1/up-to-date/2",
      "32 door.finished issue-1/up-to-date/2 ok",
      "33 observed branch {\"diff\":\"D1\",\"tree\":\"T2\"}",
      "34 evidence tests ok {\"code\":\"T2\"}",
      "35 door.requested issue-1/pr/2",
      "36 door.finished issue-1/pr/2 ok",
    ]);
    const st = s.states();
    expect(st.get("review")!.state).toBe("holds");
    expect(st.get("description")!.state).toBe("holds"); // it reads the diff, which a clean merge keeps
    expect(st.get("ready-approved")!.producing).toMatchObject({ kind: "wait", seq: 29 });
    expect(s.entries.filter((e) => e.kind === "run.planned").length).toBe(4);
  });
});

describe("golden 12: story-base-moves-conflict", () => {
  test("conflict: builder resolves; review and approval go round again", () => {
    const s = new Sim(story());
    s.agents.builder = [
      ({ sim, run }) => {
        sim.agentCommit();
        sim.agentCheck(run);
        sim.agentEnd(run);
      },
      ({ sim, run }) => {
        sim.agentMergeBase("T1"); // resolved back to "ok": the merge commit's tree is T1 again (GOLDENS 12)
        sim.agentEnd(run);
      },
    ];
    upToReadyApproved(s);
    s.pushBase(["ok.txt"]);
    // the builder's rework starts in the tick that plans it (SPEC §12 step 4)
    expect(s.tick()).toEqual([
      "30 observed base C2",
      "31 door.requested issue-1/up-to-date/2",
      "32 door.finished issue-1/up-to-date/2 failed",
      "33 run.planned issue-1-r5 builder for up-to-date: failed (merge conflict: ok.txt), rework 1 of 2",
      "34 run.started issue-1-r5",
      "35 run.ended ok",
      "36 observed branch {\"diff\":\"D2\",\"tree\":\"T1\"}",
      "37 evidence code ok {\"spec-approved\":\"issue-1:9\"}",
      "38 run.planned issue-1-r6 judge for review: due, stale (code changed: D1 → D2)",
    ]);
    // the tests don't run again (their evidence at T1 is current); pr does, for the new head commit (R1)
    expect(bare(s.tick())).toEqual([
      "run.started issue-1-r6",
      "run.ended ok",
      "evidence review ok {\"code\":\"D2\"}",
      "run.planned issue-1-r7 writer/pr for description: due, stale (code changed: D1 → D2)",
    ]);
    // the PR body reads the diff, now D2: rewritten before the push
    expect(bare(s.tick())).toEqual([
      "run.started issue-1-r7",
      "run.ended ok",
      "evidence description ok {\"code\":\"D2\"}",
      "door.requested issue-1/pr/2",
      "door.finished issue-1/pr/2 ok",
      "door.requested issue-1/up-to-date/3",
      "door.finished issue-1/up-to-date/3 ok",
      "waiting ready-approved for owner",
    ]);
    expect(s.log.at(-1)).toMatch(/^50 /);
    expect(s.entries.filter((e) => e.kind === "evidence" && e.data.goal === "tests").length).toBe(1);
    expect(s.entries.at(-1)!.data).toEqual({ goal: "ready-approved", who: "owner", versions: { code: "D2" } });
    expect(s.tick()).toEqual([]);
  });
});

describe("golden 13: story-comments", () => {
  test("one rework for a comment, then wait for the person", () => {
    const s = new Sim(story());
    upToReadyApproved(s);
    s.comment("c1");
    expect(s.tick().slice(0, 2)).toEqual([
      "30 observed pr-comments {\"open\":[\"c1\"]}",
      "31 run.planned issue-1-r5 builder for comments: failed (1 open: c1), rework 1 of 2",
    ]);
    s.ticks(3);
    expect(s.log.slice(-2)).toEqual(["49 waiting comments for world", "50 waiting ready-approved for owner"]);
    expect(s.tick()).toEqual([]);
    expect(s.entries.filter((e) => e.kind === "run.planned" && e.data.capability === "builder" && e.data.rework).length).toBe(1);
    s.resolveComment("c1");
    expect(s.tick()).toEqual(["51 observed pr-comments {\"open\":[]}"]);
    expect(s.state("comments")).toBe("holds");
  });
});

describe("golden 14: story-spec-rejected", () => {
  test("a rejection reworks the writer and is not counted", () => {
    const s = new Sim(story());
    s.start();
    s.tick();
    s.reject("spec-approved", "also handle an empty file");
    expect(s.tick()).toEqual([
      "10 run.planned issue-1-r2 writer for spec-approved: rejected (\"also handle an empty file\"), rework not counted",
      "11 run.started issue-1-r2",
      "12 run.ended ok",
      "13 evidence spec ok {}",
      "14 waiting spec-approved for owner",
    ]);
    expect(s.entries[12]!.data).toMatchObject({ product: { text: "H2" } });
    expect(s.entries[13]!.data).toMatchObject({ versions: { spec: "H2" } });
    s.approve("spec-approved");
    expect(s.tick()[0]).toBe("16 run.planned issue-1-r3 builder for code: due, never produced");
    expect(s.entries.filter((e) => e.kind === "run.planned" && e.data.rework).length).toBe(0);
  });
});

describe("golden 16: story-policy-pinned", () => {
  test("the pin holds until migrate; then only the new goal is produced", () => {
    const s = new Sim(story());
    upToReadyApproved(s);
    // the files change: the pinned graph is what step is given, so nothing happens
    expect(s.tick()).toEqual([]);
    const next = story(`overlays:
  - goals:
      second-review: { by: judge, on: code, needs: [tests], rework: builder }
      pr: { needs: [second-review] }
`);
    s.migrate(next);
    expect(s.tick()).toEqual([
      "31 run.planned issue-1-r5 judge for second-review: due, never produced",
      "32 run.started issue-1-r5",
      "33 run.ended ok",
      "34 evidence second-review ok {\"code\":\"D1\"}",
    ]);
    expect(s.tick()).toEqual([]);
    expect(s.states().get("ready-approved")!.producing).toMatchObject({ kind: "wait", seq: 29 });
  });
});

describe("golden 17: story-merge-wait-limit", () => {
  test("the world never merges: the wait limit escalates; approval restarts the clock", () => {
    const s = new Sim(story());
    upToReadyApproved(s);
    s.approve("ready-approved");
    s.tick();
    expect(s.log.at(-1)).toBe("34 waiting merged for world");
    s.advance(4 * DAY);
    expect(s.tick()).toEqual(["35 escalated merged waited 3d for the world (PR #1 not merged)", "36 waiting escalation for owner"]);
    s.approve("escalation");
    expect(s.tick()).toEqual([]);
    s.advance(2 * DAY);
    expect(s.tick()).toEqual([]);
    s.merge();
    expect(s.tick()).toEqual(["38 observed pr-merged merged", "39 subject.closed merged"]);
  });

  test("after the approval, another full wait escalates again", () => {
    const s = new Sim(story());
    upToReadyApproved(s);
    s.approve("ready-approved");
    s.tick();
    s.advance(4 * DAY);
    s.tick();
    s.approve("escalation");
    s.advance(3 * DAY + 1);
    expect(s.tick()).toEqual(["38 escalated merged waited 3d for the world (PR #1 not merged)", "39 waiting escalation for owner"]);
  });
});
