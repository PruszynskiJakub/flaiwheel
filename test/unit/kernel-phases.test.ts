/**
 * The journal-level lifecycles read in one place (src/kernel/history.ts): a run's phase and status, an issue's
 * phase, questions paired with their answers, and whether an escalation about an entry was approved.
 */
import { describe, expect, test } from "bun:test";
import { escalationApprovedFor, issuePhase, openQuestions, questions, readHistory, reworkCount, runPhase, runStatus } from "../../src/kernel/index.ts";
import { Sim, storyGraph } from "../helpers/kernel-sim.ts";

const story = () => storyGraph();

function planned(s: Sim, run: string, goal = "spec", extra: { rework?: boolean; from?: string } = {}): void {
  s.add("run.planned", "runtime", { run, goal, reason: "due", rework: extra.rework ?? false, ...(extra.from ? { from: extra.from } : {}) });
}
function started(s: Sim, run: string, goal = "spec"): void {
  s.add("run.started", "runtime", { run, goal, executor: "writer", harness: "scripted", model: null, workspace: "copy", cwd: "/tmp/x", versions: {} });
}

describe("runPhase and RunInfo", () => {
  test("planned, live, then ended by run.ended, run.crashed or run.stopped", () => {
    for (const end of ["ended", "crashed", "stopped"] as const) {
      const s = new Sim(story());
      s.start();
      planned(s, "issue-1-r1");
      expect(runPhase(readHistory(s.entries).runById.get("issue-1-r1")!)).toBe("planned");
      expect(runStatus(readHistory(s.entries).runById.get("issue-1-r1")!)).toBe("planned");
      started(s, "issue-1-r1");
      const live = readHistory(s.entries).runById.get("issue-1-r1")!;
      expect(runPhase(live)).toBe("live");
      expect(runStatus(live)).toBe("live");
      expect(live).toMatchObject({ executor: "writer", goal: "spec" });
      if (end === "ended") s.agentEnd("issue-1-r1");
      else if (end === "crashed") s.add("run.crashed", "runtime", { run: "issue-1-r1" });
      else s.add("run.stopped", "runtime", { run: "issue-1-r1", reason: "time" });
      const r = readHistory(s.entries).runById.get("issue-1-r1")!;
      expect(runPhase(r)).toBe("ended");
      expect(r.end?.kind).toBe(end);
      expect(runStatus(r)).toBe(end === "ended" ? "ok" : end);
      expect(r.endedAt).toBe(s.iso());
    }
  });

  test("run.ended ok carries the delivered files' hashes; from and rework come from run.planned", () => {
    const s = new Sim(story());
    s.start();
    planned(s, "issue-1-r1", "spec", { from: "spec-approved" });
    started(s, "issue-1-r1");
    const hex = "a".repeat(64);
    s.agentEnd("issue-1-r1", "ok", undefined, { "spec.md": hex });
    const r = readHistory(s.entries).runById.get("issue-1-r1")!;
    expect(r).toMatchObject({ from: "spec-approved", rework: false, files: { "spec.md": hex } });
  });

  test("a run that crashed before it started is ended, not planned", () => {
    const s = new Sim(story());
    s.start();
    planned(s, "issue-1-r1");
    s.add("run.crashed", "runtime", { run: "issue-1-r1" });
    expect(runPhase(readHistory(s.entries).runById.get("issue-1-r1")!)).toBe("ended");
  });
});

describe("issuePhase", () => {
  test("new, open, closed", () => {
    const s = new Sim(story());
    expect(issuePhase(readHistory(s.entries))).toBe("new");
    s.start();
    expect(issuePhase(readHistory(s.entries))).toBe("open");
    s.add("issue.closed", "runtime", { reason: "abandoned" });
    expect(issuePhase(readHistory(s.entries))).toBe("closed");
  });
});

describe("reworkCount (SPEC §7.2)", () => {
  test("runs planned with rework: true since the last approved escalation; a rejection's and a retry's don't count", () => {
    const s = new Sim(story());
    s.start();
    planned(s, "issue-1-r1", "code", { rework: true, from: "review" });
    s.add("run.crashed", "runtime", { run: "issue-1-r1" });
    expect(reworkCount(readHistory(s.entries))).toBe(1);
    s.add("escalated", "runtime", { reason: "x" });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    s.approve("escalation");
    expect(reworkCount(readHistory(s.entries))).toBe(0);
    planned(s, "issue-1-r2", "code", { rework: true, from: "review" });
    planned(s, "issue-1-r3", "spec", { from: "spec-approved" }); // a rejection
    planned(s, "issue-1-r4", "code"); // a crash retry
    expect(reworkCount(readHistory(s.entries))).toBe(1);
  });
});

/** Two runs, each ending waiting after a question. */
function twoQuestions(): Sim {
  const s = new Sim(story());
  s.start();
  for (const [run, q] of [["issue-1-r1", "first?"], ["issue-1-r2", "second?"]] as const) {
    planned(s, run);
    started(s, run);
    s.agentQuestion(run, q);
    s.agentEnd(run, "waiting");
  }
  return s;
}

describe("questions", () => {
  test("only a run that ended waiting after asking has a question", () => {
    const s = new Sim(story());
    s.start();
    planned(s, "issue-1-r1");
    started(s, "issue-1-r1");
    s.agentQuestion("issue-1-r1", "asked, then ended ok");
    s.agentEnd("issue-1-r1", "ok");
    expect(questions(readHistory(s.entries))).toEqual([]);
  });

  test("each answer answers the newest question still open when it was written", () => {
    const s = twoQuestions();
    expect(openQuestions(readHistory(s.entries)).map((q) => q.run.run)).toEqual(["issue-1-r2", "issue-1-r1"]);
    s.answer("to the second");
    const h1 = readHistory(s.entries);
    expect(openQuestions(h1).map((q) => q.run.run)).toEqual(["issue-1-r1"]);
    expect(questions(h1).find((q) => q.run.run === "issue-1-r2")!.answer?.data.text).toBe("to the second");
    s.answer("to the first");
    const h2 = readHistory(s.entries);
    expect(openQuestions(h2)).toEqual([]);
    expect(questions(h2).map((q) => q.answer?.data.text)).toEqual(["to the first", "to the second"]);
  });

  test("an answer written before a question was asked doesn't answer it", () => {
    const s = new Sim(story());
    s.start();
    s.answer("too early");
    planned(s, "issue-1-r1");
    started(s, "issue-1-r1");
    s.agentQuestion("issue-1-r1", "q?");
    s.agentEnd("issue-1-r1", "waiting");
    expect(openQuestions(readHistory(s.entries)).map((q) => q.run.run)).toEqual(["issue-1-r1"]);
  });
});

describe("escalationApprovedFor", () => {
  function escalated(): { s: Sim; cause: number } {
    const s = new Sim(story());
    s.start();
    const cause = s.entries.at(-1)!.seq;
    s.add("escalated", "runtime", { reason: "x failed, no rework", goal: "spec" }, { cause });
    s.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
    return { s, cause };
  }

  test("false while the escalation is open, true once approved", () => {
    const { s, cause } = escalated();
    expect(escalationApprovedFor(readHistory(s.entries), cause)).toBe(false);
    s.approve("escalation");
    expect(escalationApprovedFor(readHistory(s.entries), cause)).toBe(true);
  });

  test("false when rejected, and false for another entry's escalation", () => {
    const { s, cause } = escalated();
    s.reject("escalation", "no");
    expect(escalationApprovedFor(readHistory(s.entries), cause)).toBe(false);
    const { s: t, cause: c } = escalated();
    t.approve("escalation");
    expect(escalationApprovedFor(readHistory(t.entries), c - 1)).toBe(false);
  });
});
