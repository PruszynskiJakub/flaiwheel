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
import { GRAPH } from "../helpers/fixtures.ts";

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

const BUILT_INS = {
  "pr-delivery": `policy: pr-delivery
goals:
  code:           { by: coder, commits: true, skills: [flaiwheel-build] }
  tests:          { check: tests, on: code, rework: code }
  review:         { by: reviewer, findings: true, on: code, needs: [tests], rework: code, skills: [flaiwheel-review] }
  description:    { by: writer, files: [pr.md], on: code, needs: [review], skills: [flaiwheel-pr] }
  pr:             { door: open-pr, on: description, needs: [review], rework: code }
  up-to-date:     { door: update-branch, on: base, needs: [pr], rework: code }
  comments:       { observe: pr-comments-resolved, needs: [pr], rework: code }
  ready-approved: { approve: owner, on: code, needs: [pr] }
  ready:          { door: mark-ready, needs: [ready-approved, up-to-date, comments] }
  merged:         { observe: pr-merged, needs: [ready] }
done: [merged]
limits: { rework: 2, time: 60m, wait: 3d }
`,
  story: `policy: story
extends: pr-delivery
starts: { issue: { labels: [flaiwheel], assignee: owner } }
goals:
  spec:          { by: writer, files: [spec.md], skills: [flaiwheel-spec] }
  spec-approved: { approve: owner, on: spec }
  code:          { by: coder, commits: true, on: spec-approved, skills: [flaiwheel-build] }
`,
  hotfix: `policy: hotfix
extends: pr-delivery
starts: { issue: { labels: [flaiwheel, hotfix], assignee: owner } }
limits: { rework: 1, time: 30m }
`,
  triage: `policy: triage
starts: { issue: { unlabelled: true } }
goals:
  answer:  { by: writer, files: [comment.md] }
  comment: { door: comment, on: answer }
done: [comment]
limits: { rework: 0, time: 30m }
`,
  "home story": `policy: story
extends: story
goals:
  migration-approved: { approve: owner, on: code, if: paths(migrations/**) }
  ready:              { door: mark-ready, needs: [ready-approved, up-to-date, comments, migration-approved] }
limits: { rework: 1 }
`,
};

describe("policy files (§4.1)", () => {
  for (const [name, text] of Object.entries(BUILT_INS)) {
    test(`${name} parses`, () => {
      const r = PolicyFile.safeParse(yaml(text));
      if (!r.success) throw new Error(r.error.message);
    });
  }
  test("every policy-level word is accepted", () => {
    const r = PolicyFile.safeParse({
      policy: "p",
      extends: "pr-delivery",
      without: ["comments"],
      starts: { issue: { labels: ["x"] } },
      if: ["not labels(skip)", "size < 300"],
      goals: { x: { check: "lint", if: "paths(src/**)" } },
      done: ["merged"],
      limits: { rework: 0, time: "10m", wait: "1d" },
    });
    if (!r.success) throw new Error(r.error.message);
  });
  test("every goal-level word is accepted", () => {
    const r = PolicyGoal.safeParse({
      by: "coder",
      on: ["spec"],
      needs: ["tests"],
      rework: "code",
      if: ["paths(src/**)"],
      commits: true,
      findings: false,
      files: ["notes.md"],
      skills: ["flaiwheel-build", "review-security"],
      do: "Keep the change small.",
    });
    if (!r.success) throw new Error(r.error.message);
    expect(PolicyGoal.safeParse({ door: "open-pr", with: { forbid: ["X"] } }).success).toBe(true);
  });
  test("unknown words are invalid at both levels; old words are gone", () => {
    for (const extra of ["inherit", "deliver", "always", "fanout", "role", "overlays"]) {
      expect(PolicyFile.safeParse({ policy: "p", [extra]: 1 }).success).toBe(false);
    }
    for (const extra of ["gate", "seal", "after", "role", "waive", "run", "outcome", "handoff"]) {
      expect(PolicyFile.safeParse({ policy: "p", goals: { x: { by: "coder", [extra]: 1 } } }).success).toBe(false);
    }
    expect(PolicyFile.safeParse({ policy: "p", limits: { tokens: 3 } }).success).toBe(false);
  });
  test("a policy goal names exactly one keyword", () => {
    const g = (goal: unknown) => PolicyGoal.safeParse(goal).success;
    expect(g({ needs: ["y"] })).toBe(false);
    expect(g({ by: "coder", check: "tests" })).toBe(false);
    expect(g({ door: "comment", observe: "pr-merged" })).toBe(false);
    for (const one of [{ by: "coder" }, { check: "tests" }, { door: "comment" }, { observe: "pr-merged" }, { approve: "owner" }]) {
      expect(g(one)).toBe(true);
    }
  });
  test("keyword and key values", () => {
    const g = (goal: unknown) => PolicyGoal.safeParse(goal).success;
    expect(g({ by: "reviewer" })).toBe(true);
    expect(g({ by: "judge/security" })).toBe(false);
    expect(g({ approve: "alice" })).toBe(false); // named approvers are not in v1
    expect(g({ by: "coder", rework: "code" })).toBe(true);
    expect(g({ by: "coder", rework: "Code" })).toBe(false);
    expect(g({ door: "open-pr", on: ["code", "base"] })).toBe(true);
    expect(g({ door: "open-pr", on: "description" })).toBe(true);
    expect(g({ door: "open-pr", needs: "review" })).toBe(false);
    expect(g({ observe: "pr-merged", if: [] })).toBe(false);
    expect(g({ by: "coder", commits: "yes" })).toBe(false);
    expect(g({ by: "coder", skills: "flaiwheel-build" })).toBe(false);
    expect(g({ by: "coder", do: "" })).toBe(false);
  });
  test("files is left to the loader: any value passes the schema", () => {
    for (const files of [["pr.md"], "pr.md", 3, {}]) {
      expect(PolicyGoal.safeParse({ by: "writer", files }).success).toBe(true);
    }
  });
  test("starts names the issue entry only; names are kebab", () => {
    expect(PolicyFile.safeParse({ policy: "p", starts: {} }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", starts: { issue: {}, pr: {} } }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", starts: { pr: {} } }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", starts: { issue: { anything: 1 } } }).success).toBe(true);
    expect(PolicyFile.safeParse({ policy: "P_1" }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", goals: { Code: { by: "coder" } } }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", done: [] }).success).toBe(false);
  });
});

describe("the pinned flat graph (§4.2)", () => {
  test("the fixture graph is valid", () => {
    const r = FlatGraph.safeParse(GRAPH);
    if (!r.success) throw new Error(r.error.message);
  });
  test("every goal field", () => {
    const goal = {
      name: "review",
      keyword: "by",
      target: "reviewer",
      delivers: { findings: true, files: ["notes.md"] },
      skills: ["flaiwheel-review"],
      do: "Look at the tests first.",
      on: ["code"],
      needs: ["tests"],
      rework: "code",
      if: ["paths(src/**)"],
      source: ".flaiwheel/policies/story.yaml",
    };
    const approve = { name: "ready-approved", keyword: "approve", target: "owner", on: ["code"], needs: [], source: "built-in pr-delivery", peopleLast: ["tests", "review"] };
    const door = { name: "pr", keyword: "door", target: "open-pr", on: ["description"], needs: [], with: { forbid: ["X"] }, source: "built-in pr-delivery" };
    const r = FlatGraph.safeParse({ ...GRAPH, extends: ["pr-delivery"], goals: [goal, approve, door] });
    if (!r.success) throw new Error(r.error.message);
  });
  test("bad graphs", () => {
    const ok = (over: Record<string, unknown>) => FlatGraph.safeParse({ ...GRAPH, ...over }).success;
    const goal = GRAPH.goals[0]!;
    expect(ok({ extends: undefined })).toBe(false);
    expect(ok({ overlays: [] })).toBe(false);
    expect(ok({ goals: [] })).toBe(false);
    expect(ok({ done: [] })).toBe(false);
    expect(ok({ starts: { pr: {} } })).toBe(false);
    expect(ok({ limits: { time: "30m" } })).toBe(false);
    expect(ok({ goals: [{ ...goal, keyword: "run" }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, producer: { kind: "by", name: "writer" } }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, source: ["built-in triage"] }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, delivers: { commits: false } }] })).toBe(false);
    expect(ok({ goals: [{ ...goal, delivers: { files: [] } }] })).toBe(false);
    for (const name of ["../x.md", "a/b.md", "..", ".", ""]) {
      expect(ok({ goals: [{ ...goal, delivers: { files: [name] } }] })).toBe(false);
    }
  });
});
