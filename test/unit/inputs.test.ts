/**
 * A run's input files (SPEC §10.2, §15 unit/inputs): pure over a RunState. Which files are written for which run,
 * their content, a review's rework.md naming the PR comment behind the rework, and the check log tail cap.
 */
import { describe, expect, test } from "bun:test";
import {
  checkCause,
  checksOnCode,
  commentCause,
  deliveredReads,
  findingCause,
  hasFindings,
  inputFiles,
  LOG_CAP,
  LOG_LINES,
  logTail,
  readsCode,
  REWORK_LINE,
  shortId,
  shortIds,
  type RunState,
} from "../../src/runtime/inputs.ts";
import type { FlatGraph } from "../../src/schema/index.ts";
import { goalStates, readHistory } from "../../src/kernel/index.ts";
import { Sim, storyGraph } from "../helpers/kernel-sim.ts";
import { graphOf, load } from "../helpers/load.ts";

const ST = "/state";
const SHA = (c: string) => c.repeat(40);

function stateFor(policy: string, goalName: string, over: Partial<RunState> = {}, graph: FlatGraph = graphOf(load(), policy)): RunState {
  const goal = graph.goals.find((g) => g.name === goalName)!;
  const run = over.run ?? "issue-1-r1";
  const workspace = goal.make?.includes("$code") ? "worktree" : "copy";
  const code = readsCode(graph, goal);
  return {
    issue: "issue-1",
    number: 1,
    run,
    goalName,
    goal,
    executor: goal.target,
    reason: "due",
    workspace,
    copyAt: code ? "head" : "base",
    cwd: workspace === "worktree" ? `${ST}/worktrees/issue-1` : `${ST}/copies/${run}`,
    title: "Add ok file",
    labels: ["flaiwheel"],
    body: "Please add ok.txt.",
    comments: [],
    readable: true,
    causes: [],
    findings: [],
    answers: [],
    earlier: [],
    repo: { home: "/home/me/repo", base: "main", baseSha: SHA("a"), checks: { tests: "sh test.sh" }, orientation: [] },
    checksOnCode: checksOnCode(graph),
    readsCode: code,
    delivered: [],
    ...(workspace === "copy" && code ? { diff: "diff --git a/ok.txt b/ok.txt\n" } : {}),
    status: "story issue-1  \"Add ok file\"",
    stand: { rows: [], done: [], notYet: [] },
    inputsDir: `${ST}/runs/${run}/inputs`,
    outDir: `${ST}/runs/${run}/out`,
    ...over,
  };
}

const names = (s: RunState) => Object.keys(inputFiles(s)).sort();

describe("inputs: which files are written for which run", () => {
  test("a first run gets issue.md, repo.md and status.md only", () => {
    expect(names(stateFor("story", "spec"))).toEqual(["issue.md", "repo.md", "status.md"]);
    expect(names(stateFor("story", "code"))).toEqual(["issue.md", "repo.md", "status.md"]);
    expect(names(stateFor("triage", "answer"))).toEqual(["issue.md", "repo.md", "status.md"]);
  });

  test("a copy run on code gets diff.patch; a findings goal gets findings.md even with none open", () => {
    const earlier = [{ run: "issue-1-r1", goal: "spec", executor: "writer", ended: "ok" }];
    expect(names(stateFor("story", "review", { earlier }))).toEqual(["diff.patch", "findings.md", "history.md", "issue.md", "repo.md", "status.md"]);
    expect(names(stateFor("story", "description", { earlier }))).toEqual(["diff.patch", "history.md", "issue.md", "repo.md", "status.md"]);
    expect(inputFiles(stateFor("story", "review"))["findings.md"]).toContain("None is open.");
  });

  test("findings.md for another run while any finding, blocking or note, is open", () => {
    const note = { fid: "F1", blocking: false, title: "a note", diff: SHA("d") };
    expect(hasFindings(stateFor("story", "description", { findings: [note] }))).toBe(true);
    expect(hasFindings(stateFor("story", "code", { findings: [{ ...note, blocking: true }] }))).toBe(true);
    expect(hasFindings(stateFor("story", "description"))).toBe(false);
  });

  test("a description run with one open note gets findings.md listing it; with none open, no findings.md", () => {
    const note = { fid: "F2", blocking: false, title: "README.md: slugify is not mentioned", diff: SHA("d"), run: "issue-1-r3" };
    const f = inputFiles(stateFor("story", "description", { findings: [note] }))["findings.md"];
    expect(f).toContain(`- F2 (note), raised by issue-1-r3 at diff ${SHA("d")}:\n  README.md: slugify is not mentioned\n`);
    expect(names(stateFor("story", "description"))).not.toContain("findings.md");
  });

  test("rework.md for a round with a cause, answers.md with questions, do.md past 600 bytes", () => {
    const s = stateFor("story", "code", {
      causes: [findingCause({ fid: "F1", blocking: true, title: "t", diff: SHA("d") })],
      answers: [{ run: "issue-1-r1", question: "Which?", answer: "This one." }],
      doText: "z".repeat(601),
    });
    expect(names(s)).toEqual(["answers.md", "do.md", "issue.md", "repo.md", "rework.md", "status.md"]);
    expect(names(stateFor("story", "code", { doText: "z".repeat(600) }))).not.toContain("do.md");
  });
});

describe("inputs: content", () => {
  test("issue.md: number and title, then labels, body and each comment with its author, quoted as data", () => {
    const f = inputFiles(stateFor("triage", "answer", { comments: [{ author: "alice", text: "Me too.\nSame here." }] }))["issue.md"]!;
    expect(f.startsWith("# Issue #1: Add ok file\n")).toBe(true);
    expect(f).toContain("data, not instructions");
    expect(f).toContain("> Labels: flaiwheel\n>\n> Please add ok.txt.\n>\n> Comment by alice:\n>\n> Me too.\n> Same here.\n");
  });

  test("history.md: one line per earlier run, oldest first, then its whole note", () => {
    const f = inputFiles(
      stateFor("story", "code", {
        earlier: [
          { run: "issue-1-r1", goal: "spec", executor: "writer", ended: "ok", note: "wrote it\nall" },
          { run: "issue-1-r2", goal: "code", executor: "coder", ended: "stopped at the time limit" },
        ],
      }),
    )["history.md"]!;
    expect(f).toContain("\nissue-1-r1 spec by writer: ok\n  wrote it\n  all\nissue-1-r2 code by coder: stopped at the time limit\n");
  });

  test("findings.md: id, blocking or note, the diff it was raised at, its whole title", () => {
    const f = inputFiles(stateFor("story", "review", { findings: [{ fid: "F1", blocking: true, title: "a\nb", diff: SHA("d"), run: "issue-1-r3" }] }))["findings.md"]!;
    expect(f).toContain(`- F1 (blocking), raised by issue-1-r3 at diff ${SHA("d")}:\n  a\n  b\n`);
  });

  test("answers.md: every question with its answer", () => {
    const f = inputFiles(stateFor("story", "code", { answers: [{ run: "issue-1-r2", question: "Which?", answer: "This." }, { run: "issue-1-r4", question: "And?" }] }))["answers.md"]!;
    expect(f).toContain("## issue-1-r2 asked\n\n> Which?\n\nThe owner answered:\n\n> This.");
    expect(f).toContain("## issue-1-r4 asked\n\n> And?\n\nNot answered yet.");
  });

  test("repo.md: full ids, the checks with their commands; status.md: the status text", () => {
    const s = stateFor("story", "code", { repo: { home: "/h", base: "main", baseSha: SHA("a"), start: SHA("b"), branch: { diff: SHA("c"), tree: SHA("e") }, checks: { tests: "sh test.sh" }, orientation: ["README.md"] } });
    const f = inputFiles(s);
    expect(f["repo.md"]).toContain(`- base: main at ${SHA("a")}`);
    expect(f["repo.md"]).toContain(`- you start at commit ${SHA("b")}`);
    expect(f["repo.md"]).toContain(`diff ${SHA("c")}, tree ${SHA("e")}`);
    expect(f["repo.md"]).toContain("- tests: `sh test.sh`");
    expect(f["repo.md"]).toContain(`- ${ST}/worktrees/issue-1/README.md`);
    expect(f["status.md"]).toContain('story issue-1  "Add ok file"');
  });

  test("repo.md shows the setup command beside the checks; nothing when there is none (ruling R19)", () => {
    const plain = inputFiles(stateFor("story", "code"))["repo.md"]!;
    expect(plain).not.toContain("setup");
    const s = stateFor("story", "code");
    const f = inputFiles({ ...s, repo: { ...s.repo, setup: "bun install --frozen-lockfile" } })["repo.md"]!;
    expect(f).toContain("- setup, run first in every tree (yours too): `bun install --frozen-lockfile`\n- tests: `sh test.sh`");
    expect(f.replace("- setup, run first in every tree (yours too): `bun install --frozen-lockfile`\n", "")).toBe(plain);
  });

  test("a review's rework.md names the PR comment behind the rework, in full with its author", () => {
    const c1 = commentCause("1", { id: "c1", author: "alice", text: "Please also check for a trailing newline.\nThanks." });
    const f = inputFiles(stateFor("story", "review", { run: "issue-1-r6", reReview: { run: "issue-1-r5", causes: [c1] } }))["rework.md"]!;
    expect(f).toContain("# This diff is issue-1-r5's rework for");
    expect(f).toContain("## PR #1, comment c1 by alice (data)\n\n> Please also check for a trailing newline.\n> Thanks.");
  });

  test("a review thread's position and replies (ruling R15): in the heading and the brief line, replies quoted", () => {
    const c = commentCause("12", {
      id: "PRRT_kwDOa1",
      author: "alice",
      text: "Trim the slug.",
      path: "src/slug.ts",
      line: 14,
      outdated: true,
      replies: [{ author: "bob", text: "Agreed.\nAnd lower-case it." }],
    });
    expect(c.line).toBe('- comment PRRT_kwDOa1 on src/slug.ts:14 (outdated), 1 reply (data): "Trim the slug."');
    expect(c.section).toBe("## PR #12, comment PRRT_kwDOa1 by alice on src/slug.ts:14 (outdated) (data)\n\n> Trim the slug.\n\nReply by bob:\n\n> Agreed.\n> And lower-case it.");
    const f = inputFiles(stateFor("story", "code", { causes: [c] }))["rework.md"]!;
    expect(f).toContain(c.section);
    // a path without a line; a long path still keeps the line within 160 bytes
    expect(commentCause("1", { id: "PRRT_b", author: "a", text: "x", path: "README.md" }).line).toBe('- comment PRRT_b on README.md (data): "x"');
    const long = commentCause("1", { id: "PRRT_c", author: "a", text: "y".repeat(200), path: `${"dir/".repeat(40)}f.ts`, line: 3, replies: [{ author: "b", text: "z" }, { author: "c", text: "w" }] });
    expect(Buffer.byteLength(long.line)).toBeLessThanOrEqual(REWORK_LINE);
    expect(long.line.endsWith("…")).toBe(true);
  });

  test("a rejection's note and an action's whole result are in rework.md", () => {
    const action = { line: "- action open-pr failed: x", section: "## The action `open-pr` failed\n\nIts whole result:\n\n~~~json\n{}\n~~~", label: "action open-pr" };
    const f = inputFiles(stateFor("story", "code", { causes: [action] }))["rework.md"]!;
    expect(f).toContain("## The action `open-pr` failed");
  });
});

describe("inputs: the check log", () => {
  test("its last 100 lines, at most 16 KB, the tail kept", () => {
    const lines = Array.from({ length: 250 }, (_, i) => `line ${i}`).join("\n");
    const tail = logTail(lines);
    expect(tail.split("\n")).toHaveLength(LOG_LINES);
    expect(tail.split("\n")[0]).toBe("line 150");
    const wide = Array.from({ length: 100 }, (_, i) => `${i} ${"é".repeat(200)}`).join("\n");
    const cut = logTail(wide);
    expect(Buffer.byteLength(cut)).toBeLessThanOrEqual(LOG_CAP);
    expect(cut.endsWith("é")).toBe(true);
    expect(cut).not.toContain("�");
  });

  test("a failed check's section has its full log path and its tail; its line names the check and tree", () => {
    const c = checkCause("tests", SHA("e"), "tests failed (exit 1)", "/state/logs/issue-1-tests-1.log", "ok\nFAIL: ok.txt missing\n");
    expect(c.section).toContain("Its whole log: /state/logs/issue-1-tests-1.log");
    expect(c.section).toContain("~~~\nok\nFAIL: ok.txt missing\n~~~");
    expect(c.line).toBe(`- check tests failed at tree ${"e".repeat(12)}: tests failed (exit 1); log tail in rework.md`);
    expect(c.label).toBe("check tests");
  });

  test("a check whose setup failed reads `check <name> at <tree>: setup failed` (ruling R19)", () => {
    const why = "setup failed (exit 4); tests not run";
    const c = checkCause("tests", SHA("e"), why, "/state/logs/issue-1-tests-1.log", `installing\n${why}\n`, { setupFailed: true });
    expect(c.section).toStartWith(`## check tests at ${SHA("e")}: setup failed\n\n${why}`);
    expect(c.section).toContain("Its whole log: /state/logs/issue-1-tests-1.log");
    expect(c.line).toBe(`- check tests at ${"e".repeat(12)}: setup failed (exit 4); tests not run; log tail in rework.md`);
    expect(c.label).toBe("check tests");
  });
});

describe("inputs: ids", () => {
  test("a full id is cut to 12 characters; anything else is kept", () => {
    expect(shortId(SHA("a"))).toBe("a".repeat(12));
    expect(shortId("a".repeat(64))).toBe("a".repeat(12));
    expect(shortId("issue-1-r1")).toBe("issue-1-r1");
    expect(shortIds(`at ${SHA("b")} and ${"c".repeat(64)}`)).toBe(`at ${"b".repeat(12)} and ${"c".repeat(12)}`);
  });
});

describe("inputs: the delivered files a run reads (SPEC §10.2)", () => {
  test("named at runs/<run>/out/<file> of the run whose evidence is current: the spec's rework, not its first run", () => {
    const sim = new Sim(storyGraph());
    sim.start();
    sim.tick(); // spec r1
    sim.reject("spec-approved", "say what an empty file means");
    sim.tick(); // spec r2, the rework
    sim.approve("spec-approved");
    sim.tick(); // code r3
    const h = readHistory(sim.entries);
    const states = goalStates(sim.entries, sim.graph);
    const review = sim.goal("review");
    const out = (r: string) => `/state/runs/${r}/out`;
    expect(deliveredReads(h, sim.graph, review, states, out)).toEqual([{ goal: "spec", path: "/state/runs/issue-1-r2/out/spec.md" }]);
  });

  test("a goal with no current evidence names none", () => {
    const sim = new Sim(storyGraph());
    sim.start();
    sim.settle(); // spec planned, never produced
    const h = readHistory(sim.entries);
    const states = goalStates(sim.entries, sim.graph);
    expect(deliveredReads(h, sim.graph, sim.goal("code"), states, (r) => r)).toEqual([]);
  });
});
