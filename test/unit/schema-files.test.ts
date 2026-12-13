import { describe, expect, test } from "bun:test";
import {
  Duration,
  ExecutorEntry,
  FlatGraph,
  localTrackerDir,
  parseDuration,
  PolicyFile,
  PolicyGoal,
  RepoFile,
} from "../../src/schema/index.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BUILTIN_DIR } from "../../src/config/read.ts";

const yaml = (text: string): unknown => Bun.YAML.parse(text);

describe("durations", () => {
  test("parse s, m, h, d", () => {
    expect(parseDuration("2s")).toBe(2000);
    expect(parseDuration("60m")).toBe(3_600_000);
    expect(parseDuration("1h")).toBe(3_600_000);
    expect(parseDuration("3d")).toBe(259_200_000);
  });
  test("reject malformed", () => {
    for (const bad of ["", "0s", "60", "1w", "1.5h", "m", " 2s", "2 s", "-1d", "02s"]) {
      expect(Duration.safeParse(bad).success).toBe(false);
      expect(() => parseDuration(bad)).toThrow();
    }
  });
});

describe("repo.yaml (§3)", () => {
  test("the spec's example, executors in all three forms", () => {
    const r = RepoFile.parse(
      yaml(`owner: you
base: main
remote: origin
tracker: { kind: local, dir: issues }
forge: { kind: local }
checks:
  tests: bun test
executors:
  opus:    { harness: claude, model: opus }
  sonnet:  { harness: claude, model: sonnet }
  default: sonnet
  coder:   [opus, sonnet]
`),
    );
    expect(r.checks).toEqual({ tests: "bun test" });
    expect(r.executors).toEqual({
      opus: { harness: "claude", model: "opus" },
      sonnet: { harness: "claude", model: "sonnet" },
      default: "sonnet",
      coder: ["opus", "sonnet"],
    });
  });
  test("the goldens' minimal file gets defaults", () => {
    const r = RepoFile.parse(yaml(`owner: you\nchecks: { tests: sh test.sh }\n`));
    expect(r).toEqual({
      owner: "you",
      base: "main",
      remote: "origin",
      tracker: { kind: "local", dir: "issues" },
      forge: { kind: "local" },
      checks: { tests: "sh test.sh" },
      executors: {},
    });
  });
  test("owner is required; unknown keys and kinds are invalid", () => {
    expect(RepoFile.safeParse({}).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", limits: { rework: 1 } }).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", tracker: { kind: "github" } }).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", forge: { kind: "local", url: "x" } }).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", checks: { tests: "" } }).success).toBe(false);
    for (const gone of ["crew", "staff", "apart", "skills"]) {
      expect(RepoFile.safeParse({ owner: "you", [gone]: {} }).success).toBe(false);
    }
  });
  test("a github tracker and forge name their repository <owner>/<name> (ruling R10)", () => {
    const r = RepoFile.parse(
      yaml(`owner: octocat
tracker: { kind: github, repo: octo-org/hello.world }
forge: { kind: github, repo: octo-org/hello.world }
`),
    );
    expect(r.tracker).toEqual({ kind: "github", repo: "octo-org/hello.world" });
    expect(r.forge).toEqual({ kind: "github", repo: "octo-org/hello.world" });
    expect(r.remote).toBe("origin");
    const ok = (tracker: unknown, forge: unknown = { kind: "local" }) => RepoFile.safeParse({ owner: "you", tracker, forge }).success;
    expect(ok({ kind: "github" })).toBe(false); // repo is required
    expect(ok({ kind: "local" }, { kind: "github" })).toBe(false);
    for (const bad of ["you", "you/", "/home", "you/home/x", "-you/home", "you/..", "you/.", "https://github.com/you/home", "you/ho me"]) {
      expect(ok({ kind: "github", repo: bad })).toBe(false);
    }
    expect(ok({ kind: "github", repo: "you/home", dir: "issues" })).toBe(false); // dir is the local tracker's
    expect(ok({ kind: "local", repo: "you/home" })).toBe(false);
    expect(ok({ kind: "local" }, { kind: "local", repo: "you/home" })).toBe(false);
    expect(ok({ kind: "github", repo: "you/home" }, { kind: "local" })).toBe(true); // kinds mix
    expect(ok({ kind: "gitlab", repo: "you/home" })).toBe(false);
    expect(localTrackerDir(RepoFile.parse({ owner: "you" }).tracker)).toBe("issues");
    expect(() => localTrackerDir(r.tracker)).toThrow("the tracker is github, not local");
  });
  test("an executor entry: a definition, a name, or a non-empty list of names", () => {
    const ok = (v: unknown) => ExecutorEntry.safeParse(v).success;
    expect(ok({ harness: "claude" })).toBe(true);
    expect(ok({ harness: "scripted", model: "x" })).toBe(true);
    expect(ok("sonnet")).toBe(true);
    expect(ok(["opus", "sonnet"])).toBe(true);
    expect(ok([])).toBe(false);
    expect(ok({ model: "opus" })).toBe(false);
    expect(ok({ harness: "claude", runner: "snapshot" })).toBe(false); // no per-run knobs
    expect(ok({ harness: "claude", model: "" })).toBe(false);
    expect(ok("Opus")).toBe(false);
    expect(ok(["opus", 3])).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", executors: { Coder: "opus" } }).success).toBe(false);
  });
});

const BUILT_INS = ["story", "hotfix", "triage"];

/** A small valid flat graph. */
const GRAPH = {
  policy: "triage",
  starts: { issue: { unlabelled: true } },
  source: "built-in triage",
  goals: [
    { name: "answer", kind: "ai", target: "writer", make: ["comment.md"], requires: [], redoWhen: [] },
    { name: "comment", kind: "action", target: "comment", requires: ["answer"], redoWhen: ["answer"] },
  ],
  done: ["comment"],
  limits: { rework: 0, time: 1_800_000 },
};

describe("policy files (§4.1)", () => {
  for (const name of BUILT_INS) {
    test(`built-in ${name} parses`, () => {
      const r = PolicyFile.safeParse(yaml(readFileSync(join(BUILTIN_DIR, `${name}.yaml`), "utf8")));
      if (!r.success) throw new Error(r.error.message);
    });
  }
  test("every policy-level word is accepted; starts, goals and done are required", () => {
    const base = { policy: "p", starts: { issue: { labels: ["x"] } }, goals: { x: { run: "lint" } }, done: ["x"] };
    const r = PolicyFile.safeParse({ ...base, limits: { rework: 0, time: "10m", wait: "1d" } });
    if (!r.success) throw new Error(r.error.message);
    for (const k of ["starts", "goals", "done"] as const) {
      const { [k]: _gone, ...rest } = base;
      expect(PolicyFile.safeParse(rest).success).toBe(false);
    }
  });
  test("every goal-level word is accepted", () => {
    const r = PolicyGoal.safeParse({
      make: ["$code", "notes.md"],
      by: "coder",
      requires: ["spec-approved"],
      "redo-when": ["spec-approved"],
      "if-fails": "code",
      skills: ["flaiwheel-build", "review-security"],
      do: "Keep the change small.",
      description: "The change, committed",
    });
    if (!r.success) throw new Error(r.error.message);
    expect(PolicyGoal.safeParse({ act: "open-pr", with: { forbid: ["X"] }, "redo-when": "$branch" }).success).toBe(true);
    expect(PolicyGoal.safeParse({ ask: "$owner", "redo-when": "$change" }).success).toBe(true);
    expect(PolicyGoal.safeParse({ "wait-for": "pr-merged", requires: ["ready"] }).success).toBe(true);
  });
  test("unknown words are invalid at both levels; the old words are gone", () => {
    for (const extra of ["extends", "without", "if", "inherit", "overlays"]) {
      expect(PolicyFile.safeParse({ policy: "p", starts: { issue: {} }, goals: {}, done: ["x"], [extra]: 1 }).success).toBe(false);
    }
    for (const extra of ["on", "needs", "rework", "if", "commits", "findings", "files", "gate", "after"]) {
      expect(PolicyGoal.safeParse({ make: "$code", by: "coder", [extra]: 1 }).success).toBe(false);
    }
    for (const old of [{ check: "tests" }, { door: "open-pr" }, { observe: "pr-merged" }, { approve: "owner" }, { by: "coder" }]) {
      expect(PolicyGoal.safeParse(old).success).toBe(false);
    }
    expect(PolicyFile.safeParse({ policy: "p", limits: { tokens: 3 } }).success).toBe(false);
  });
  test("a policy goal names exactly one verb", () => {
    const g = (goal: unknown) => PolicyGoal.safeParse(goal).success;
    expect(g({ requires: ["y"] })).toBe(false);
    expect(g({ make: "$code", by: "coder", run: "tests" })).toBe(false);
    expect(g({ act: "comment", "wait-for": "pr-merged" })).toBe(false);
    for (const one of [{ make: "$code" }, { run: "tests" }, { act: "comment" }, { "wait-for": "pr-merged" }, { ask: "$owner" }]) {
      expect(g(one)).toBe(true);
    }
  });
  test("verb and key values", () => {
    const g = (goal: unknown) => PolicyGoal.safeParse(goal).success;
    expect(g({ make: "$code", by: "judge/security" })).toBe(false);
    expect(g({ ask: "owner" })).toBe(false); // flaiwheel's word takes a $
    expect(g({ ask: "alice" })).toBe(false); // named approvers are not in v1
    expect(g({ run: "tests", "if-fails": "Code" })).toBe(false);
    expect(g({ run: "tests", requires: "code" })).toBe(false);
    expect(g({ act: "mark-ready", "redo-when": [] })).toBe(true);
    expect(g({ make: "$code", skills: "flaiwheel-build" })).toBe(false);
    expect(g({ make: "$code", do: "" })).toBe(false);
    expect(g({ run: "tests", description: "" })).toBe(false);
  });
  test("make and redo-when are left loose for the loader: a string or a list of strings", () => {
    for (const make of ["pr.md", ["$code", "x.md"], [], ["a/b"]]) expect(PolicyGoal.safeParse({ make }).success).toBe(true);
    for (const make of [3, {}, [3]]) expect(PolicyGoal.safeParse({ make }).success).toBe(false);
  });
  test("starts names the issue entry only; names are kebab", () => {
    const f = (over: Record<string, unknown>) => PolicyFile.safeParse({ policy: "p", starts: { issue: {} }, goals: { x: { run: "t" } }, done: ["x"], ...over }).success;
    expect(f({})).toBe(true);
    expect(f({ starts: {} })).toBe(false);
    expect(f({ starts: { issue: {}, pr: {} } })).toBe(false);
    expect(f({ starts: { pr: {} } })).toBe(false);
    expect(f({ starts: { issue: { anything: 1 } } })).toBe(true);
    expect(f({ policy: "P_1" })).toBe(false);
    expect(f({ goals: { Code: { run: "t" } } })).toBe(false);
    expect(f({ done: [] })).toBe(false);
  });
});

describe("the pinned flat graph (§4.2)", () => {
  test("a small graph is valid", () => {
    const r = FlatGraph.safeParse(GRAPH);
    if (!r.success) throw new Error(r.error.message);
  });
  test("every goal field", () => {
    const ai = {
      name: "review",
      kind: "ai",
      target: "reviewer",
      make: ["$findings", "notes.md"],
      requires: ["tests"],
      redoWhen: ["$change"],
      ifFails: "code",
      skills: ["flaiwheel-review"],
      do: "Look at the tests first.",
      description: "The change, reviewed",
    };
    const approval = { name: "ready-approved", kind: "approval", target: "$owner", requires: [], redoWhen: ["$change"], peopleLast: ["tests", "review"] };
    const action = { name: "pr", kind: "action", target: "open-pr", requires: [], redoWhen: ["description", "$branch"], with: { forbid: ["X"] } };
    const check = { name: "tests", kind: "check", target: "tests", requires: [], redoWhen: ["$files"] };
    const wait = { name: "merged", kind: "wait", target: "pr-merged", requires: [], redoWhen: [] };
    const r = FlatGraph.safeParse({ ...GRAPH, goals: [ai, approval, action, check, wait] });
    if (!r.success) throw new Error(r.error.message);
  });
  test("bad graphs", () => {
    const ok = (over: Record<string, unknown>) => FlatGraph.safeParse({ ...GRAPH, ...over }).success;
    const goal = GRAPH.goals[0]!;
    expect(ok({ starts: undefined })).toBe(false);
    expect(ok({ source: undefined })).toBe(false);
    expect(ok({ extends: [] })).toBe(false);
    expect(ok({ goals: [] })).toBe(false);
    expect(ok({ done: [] })).toBe(false);
    expect(ok({ starts: { pr: {} } })).toBe(false);
    expect(ok({ limits: { time: "30m" } })).toBe(false);
    expect(ok({ goals: [{ ...goal, kind: "door" }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, keyword: "by" }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, source: "built-in triage" }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, make: [] }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, make: ["$verdict"] }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, redoWhen: ["$diff"] }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, redoWhen: undefined }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, on: ["x"] }] })).toBe(false);
    for (const name of ["../x.md", "a/b.md", "..", ".", ""]) {
      expect(ok({ goals: [{ ...goal, make: [name] }] })).toBe(false);
    }
  });
});
