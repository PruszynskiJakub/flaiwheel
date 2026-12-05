/**
 * The journal-level lifecycles read in one place (src/kernel/history.ts): a run's phase, a subject's phase,
 * questions paired with their answers, and whether an escalation about an entry was approved. Also the waiting
 * list's questions (src/runtime/waiting.ts), which read the same pairing.
 */
import { describe, expect, test } from "bun:test";
import {
  escalationApprovedFor,
  openQuestions,
  questions,
  readHistory,
  runPhase,
  subjectPhase,
} from "../../src/kernel/index.ts";
import { openQuestion, waitingItems } from "../../src/runtime/waiting.ts";
import { Sim } from "../helpers/kernel-sim.ts";
import { graphOf, load } from "../helpers/load.ts";

const story = () => graphOf(load(), "story");

function planned(s: Sim, run: string, goal = "spec", capability = "writer"): void {
  s.add("run.planned", "runtime", { run, goal, capability, reason: "due", rework: false });
}
function started(s: Sim, run: string, capability = "writer"): void {
  s.add("run.started", "runtime", { run, capability, harness: "scripted", model: null, runner: "subject-folder", cwd: "/tmp/x", versions: {} });
}

describe("runPhase", () => {
  test("planned, live, then ended by run.ended, run.crashed or run.stopped", () => {
    for (const end of ["ended", "crashed", "stopped"] as const) {
      const s = new Sim(story());
      s.start();
      planned(s, "issue-1-r1");
      expect(runPhase(readHistory(s.entries).runById.get("issue-1-r1")!)).toBe("planned");
      started(s, "issue-1-r1");
      expect(runPhase(readHistory(s.entries).runById.get("issue-1-r1")!)).toBe("live");
      if (end === "ended") s.agentEnd("issue-1-r1");
      else if (end === "crashed") s.add("run.crashed", "runtime", { run: "issue-1-r1" });
      else s.add("run.stopped", "runtime", { run: "issue-1-r1", reason: "time" });
      const r = readHistory(s.entries).runById.get("issue-1-r1")!;
      expect(runPhase(r)).toBe("ended");
      expect(r.end?.kind).toBe(end);
    }
  });

  test("a run that crashed before it started is ended, not planned", () => {
    const s = new Sim(story());
    s.start();
    planned(s, "issue-1-r1");
    s.add("run.crashed", "runtime", { run: "issue-1-r1" });
    expect(runPhase(readHistory(s.entries).runById.get("issue-1-r1")!)).toBe("ended");
  });
});

describe("subjectPhase", () => {
  test("new, open, closed", () => {
    const s = new Sim(story());
    expect(subjectPhase(readHistory(s.entries))).toBe("new");
    s.start();
    expect(subjectPhase(readHistory(s.entries))).toBe("open");
    s.add("subject.closed", "runtime", { reason: "abandoned" });
    expect(subjectPhase(readHistory(s.entries))).toBe("closed");
  });
});

/** Two runs, each ending waiting after a question. */
function twoQuestions(): Sim {
  const s = new Sim(story());
  s.start();
  for (const [run, q] of [["issue-1-r1", "first?"], ["issue-1-r2", "second?"]] as const) {
    planned(s, run);
    started(s, run);
    s.agentAsk(run, q);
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
    s.agentAsk("issue-1-r1", "asked, then ended ok");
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
    s.agentAsk("issue-1-r1", "q?");
    s.agentEnd("issue-1-r1", "waiting");
    expect(openQuestions(readHistory(s.entries)).map((q) => q.run.run)).toEqual(["issue-1-r1"]);
  });

  test("the waiting list shows every open question, and openQuestion names the newest", () => {
    const s = twoQuestions();
    const texts = waitingItems("issue-1", s.entries).owner.map((i) => i.text);
    expect(texts).toEqual([
      'issue-1 question from issue-1-r2: "second?" -> flaiwheel answer issue-1 <text>',
      'issue-1 question from issue-1-r1: "first?" -> flaiwheel answer issue-1 <text>',
    ]);
    expect(openQuestion(readHistory(s.entries))?.run).toBe("issue-1-r2");
    s.answer("to the second");
    // regression: the older question used to vanish once the newer one was answered
    expect(openQuestion(readHistory(s.entries))?.run).toBe("issue-1-r1");
    expect(waitingItems("issue-1", s.entries).owner.map((i) => i.text)).toEqual([
      'issue-1 question from issue-1-r1: "first?" -> flaiwheel answer issue-1 <text>',
    ]);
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
