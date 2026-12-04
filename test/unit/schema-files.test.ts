import { describe, expect, test } from "bun:test";
import {
  CrewFile,
  CrewOverrideFile,
  parseDuration,
  PolicyFile,
  RepoFile,
  TeamFile,
  Duration,
} from "../../src/schema/index.ts";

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

describe("repo.yaml", () => {
  test("the spec's example", () => {
    const r = RepoFile.parse(
      yaml(`owner: you
base: main
remote: origin
tracker: { kind: local, dir: issues }
forge: { kind: local }
checks:
  tests: bun test
`),
    );
    expect(r.checks).toEqual({ tests: "bun test" });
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
    });
  });
  test("owner is required; unknown keys and kinds are invalid", () => {
    expect(RepoFile.safeParse({}).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", limits: { rework: 1 } }).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", tracker: { kind: "github" } }).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", forge: { kind: "local", url: "x" } }).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", checks: { tests: "" } }).success).toBe(false);
  });
});

describe("crew.yaml", () => {
  test("the spec's example", () => {
    const c = CrewFile.parse(
      yaml(`staff:
  writer:  { harness: claude, model: sonnet }
  builder: { harness: claude, model: opus }
  judge:   { harness: claude, model: opus }
  decider: { harness: claude, model: haiku }
apart:
  - [builder, judge]
`),
    );
    expect(c.apart).toEqual([["builder", "judge"]]);
  });
  test("skills and scripted lines", () => {
    const c = CrewFile.parse({ staff: { judge: { harness: "scripted" }, "judge/security": { harness: "claude", model: "opus", runner: "snapshot" } } });
    expect(c.apart).toEqual([]);
  });
  test("v1 leaves out fallback, presence, background, notify; unknown capability and harness fail", () => {
    for (const extra of ["fallback", "presence", "background", "notify"]) {
      expect(CrewFile.safeParse({ staff: { writer: { harness: "claude", [extra]: "x" } } }).success).toBe(false);
      expect(CrewFile.safeParse({ staff: {}, [extra]: "x" }).success).toBe(false);
    }
    expect(CrewFile.safeParse({ staff: { planner: { harness: "claude" } } }).success).toBe(false);
    expect(CrewFile.safeParse({ staff: { writer: { harness: "codex" } } }).success).toBe(false);
    expect(CrewFile.safeParse({ staff: {}, apart: [["builder"]] }).success).toBe(false);
  });
  test("the per-machine override may set only harness and model", () => {
    expect(CrewOverrideFile.safeParse({ staff: { builder: { model: "sonnet" } } }).success).toBe(true);
    expect(CrewOverrideFile.safeParse({ staff: { builder: { runner: "worktree" } } }).success).toBe(false);
    expect(CrewOverrideFile.safeParse({ staff: {}, apart: [] }).success).toBe(false);
  });
});

const BUILT_INS = {
  "pr-delivery": `policy: pr-delivery
goals:
  code:           { by: builder }
  tests:          { run: tests, on: code, rework: builder }
  review:         { by: judge, on: code, needs: [tests], rework: builder }
  pr:             { door: open-pr, needs: [review], rework: builder }
  up-to-date:     { door: update-branch, on: base, needs: [pr], rework: builder }
  comments:       { observe: pr-comments-resolved, needs: [pr], rework: builder }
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
  spec:          { by: writer }
  spec-approved: { approve: owner, on: spec }
  code:          { by: builder, on: spec-approved }
`,
  hotfix: `policy: hotfix
extends: pr-delivery
starts: { issue: { labels: [flaiwheel, hotfix], assignee: owner } }
limits: { rework: 1, time: 30m }
`,
  triage: `policy: triage
starts: { issue: { unlabelled: true } }
goals:
  outcome:  { by: decider }
  labelled: { door: label, on: outcome }
done: [labelled]
limits: { rework: 0, time: 30m }
`,
};

describe("policy files (§4.1)", () => {
  for (const [name, text] of Object.entries(BUILT_INS)) {
    test(`built-in ${name} parses`, () => {
      const r = PolicyFile.safeParse(yaml(text));
      if (!r.success) throw new Error(r.error.message);
      expect(r.data.policy).toBe(name);
    });
  }
  test("every policy-level word is accepted", () => {
    const r = PolicyFile.safeParse({
      policy: "p",
      extends: "pr-delivery",
      without: ["comments"],
      starts: { issue: { labels: ["x"] } },
      if: ["not labels(skip)", "size < 300"],
      goals: { x: { run: "lint", if: "paths(src/**)", with: { strict: true } } },
      done: ["merged"],
      limits: { rework: 0, time: "10m", wait: "1d" },
    });
    if (!r.success) throw new Error(r.error.message);
  });
  test("unknown words are invalid at both levels", () => {
    for (const extra of ["inherit", "deliver", "always", "fanout", "role"]) {
      expect(PolicyFile.safeParse({ policy: "p", [extra]: 1 }).success).toBe(false);
    }
    for (const extra of ["gate", "seal", "after", "role", "waive"]) {
      expect(PolicyFile.safeParse({ policy: "p", goals: { x: { by: "builder", [extra]: 1 } } }).success).toBe(false);
    }
    expect(PolicyFile.safeParse({ policy: "p", limits: { tokens: 3 } }).success).toBe(false);
  });
  test("a policy goal names exactly one producer", () => {
    expect(PolicyFile.safeParse({ policy: "p", goals: { x: { needs: ["y"] } } }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", goals: { x: { by: "builder", run: "tests" } } }).success).toBe(false);
  });
  test("producer values", () => {
    const g = (goal: unknown) => PolicyFile.safeParse({ policy: "p", goals: { x: goal } }).success;
    expect(g({ by: "judge/security" })).toBe(true);
    expect(g({ by: "planner" })).toBe(false);
    expect(g({ approve: "owner" })).toBe(true);
    expect(g({ approve: "alice" })).toBe(false); // named approvers are not in v1
    expect(g({ by: "builder", rework: "reviewer" })).toBe(false);
    expect(g({ door: "open-pr", on: ["code", "base"] })).toBe(true);
    expect(g({ door: "open-pr", needs: "review" })).toBe(false);
    expect(g({ observe: "pr-merged", if: [] })).toBe(false);
  });
  test("starts names exactly one trigger; names are kebab", () => {
    expect(PolicyFile.safeParse({ policy: "p", starts: {} }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", starts: { issue: {}, pr: {} } }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "P_1" }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", goals: { Code: { by: "builder" } } }).success).toBe(false);
    expect(PolicyFile.safeParse({ policy: "p", done: [] }).success).toBe(false);
  });
});

describe("team.yaml", () => {
  test("the goldens' overlays parse", () => {
    const files = [
      `overlays: [ { limits: { rework: 1 } } ]`,
      `overlays: [ { goals: { pr: { with: { wall: [INTERNAL-ONLY] } } } } ]`,
      `overlays: [ { limits: { time: 2s } } ]`,
      `overlays:
  - if: paths(migrations/**)
    goals:
      migration-approved: { approve: owner, on: code }
      ready: { needs: [migration-approved] }
`,
      `overlays:
  - goals:
      second-review: { by: judge, on: code, needs: [tests], rework: builder }
      pr: { needs: [second-review] }
`,
    ];
    for (const f of files) {
      const r = TeamFile.safeParse(yaml(f));
      if (!r.success) throw new Error(`${f}: ${r.error.message}`);
    }
  });
  test("an empty team file has no overlays", () => {
    expect(TeamFile.parse({}).overlays).toEqual([]);
  });
  test("inherit and unknown keys are invalid; an overlay goal has at most one producer", () => {
    expect(TeamFile.safeParse({ overlays: [{ inherit: "x" }] }).success).toBe(false);
    expect(TeamFile.safeParse({ inherit: [] }).success).toBe(false);
    expect(TeamFile.safeParse({ overlays: [{ goals: { x: { by: "judge", approve: "owner" } } }] }).success).toBe(false);
    expect(TeamFile.safeParse({ overlays: [{ goals: { x: { gate: true } } }] }).success).toBe(false);
  });
});
