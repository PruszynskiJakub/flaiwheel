import { describe, expect, test } from "bun:test";
import {
  APPROVE_RULES,
  CAPABILITY_MODULES,
  CHECK_RULES,
  DOORS,
  doorKey,
  globMatch,
  OBSERVATIONS,
  PREDICATES,
  TRIGGERS,
} from "../../src/vocab/index.ts";
import { CAPABILITIES } from "../../src/schema/index.ts";

const issue = (labels: string[], assignee: string | null = "you") => ({ number: 1, title: "t", labels, assignee });

describe("registries", () => {
  test("hold exactly the v1 entries", () => {
    expect(Object.keys(TRIGGERS)).toEqual(["issue"]);
    expect(Object.keys(CAPABILITY_MODULES).sort()).toEqual([...CAPABILITIES].sort());
    expect(Object.keys(DOORS)).toEqual(["open-pr", "update-branch", "mark-ready", "label"]);
    expect(Object.keys(OBSERVATIONS)).toEqual(["pr-merged", "pr-comments-resolved"]);
    expect(Object.keys(PREDICATES).sort()).toEqual(["extends", "labels", "only-paths", "paths", "policy", "size"]);
  });

  test("each entry's name is its registry key", () => {
    for (const reg of [TRIGGERS, CAPABILITY_MODULES, DOORS, OBSERVATIONS, PREDICATES] as Record<string, { name: string }>[]) {
      for (const [k, m] of Object.entries(reg)) expect(m.name).toBe(k);
    }
  });
});

describe("capabilities", () => {
  test("products, runners and views follow SPEC §5 and §10.1", () => {
    expect(CAPABILITY_MODULES.builder).toMatchObject({ product: "code", runner: "worktree", readOnly: false, reads: { decision: "whole", text: "whole" } });
    expect(CAPABILITY_MODULES.writer).toMatchObject({ product: "text", runner: "subject-folder", reads: {} });
    expect(CAPABILITY_MODULES.judge).toMatchObject({ product: "decision", runner: "snapshot", readOnly: true, reads: { code: "diff" } });
    expect(CAPABILITY_MODULES.decider).toMatchObject({ product: "decision", runner: "subject-folder", reads: {} });
    expect(CHECK_RULES.reads).toEqual({ code: "tree" });
    expect(APPROVE_RULES.reads).toEqual({ code: "diff", text: "hash" });
  });
});

describe("doors", () => {
  test("key is <subject>/<goal>/<n>", () => {
    expect(doorKey("issue-1", "pr", 2)).toBe("issue-1/pr/2");
  });

  test("open-pr takes with.wall; the others take no params", () => {
    expect(DOORS["open-pr"]!.params.safeParse({ wall: ["INTERNAL-ONLY"] }).success).toBe(true);
    expect(DOORS["open-pr"]!.params.safeParse({ walls: ["x"] }).success).toBe(false);
    for (const d of ["update-branch", "mark-ready", "label"]) {
      expect(DOORS[d]!.params.safeParse({}).success).toBe(true);
      expect(DOORS[d]!.params.safeParse({ x: 1 }).success).toBe(false);
    }
  });

  test("implied versions, worktree and products", () => {
    expect(DOORS["open-pr"]).toMatchObject({ implied: ["tree"], touchesWorktree: false, product: "receipt" });
    expect(DOORS["update-branch"]).toMatchObject({ implied: ["tree"], touchesWorktree: true, readsBase: true, reads: { code: "tree" } });
    expect(DOORS["mark-ready"]!.implied).toBeUndefined();
    expect(DOORS.label!.reads).toEqual({ decision: "whole" });
  });
});

describe("observations", () => {
  test("pr-merged: pending until merged; closed fails", () => {
    const o = OBSERVATIONS["pr-merged"]!;
    expect(o.state("open")).toBe("pending");
    expect(o.state("merged")).toBe("holds");
    expect(o.state("closed")).toBe("failed");
    expect(o.sensor).toBe("pr-merged");
  });

  test("pr-comments-resolved: failed while a comment is open", () => {
    const o = OBSERVATIONS["pr-comments-resolved"]!;
    expect(o.state({ open: ["c1"] })).toBe("failed");
    expect(o.state({ open: [] })).toBe("holds");
    expect(o.sensor).toBe("pr-comments");
  });
});

describe("issue trigger", () => {
  const t = TRIGGERS.issue!;
  test("matches labels and the owner as assignee", () => {
    expect(t.matches({ labels: ["flaiwheel"], assignee: "owner" }, issue(["flaiwheel"]), "you").matched).toBe(true);
    expect(t.matches({ labels: ["flaiwheel"], assignee: "owner" }, issue(["flaiwheel"], "someone-else"), "you")).toEqual({
      matched: false,
      reason: "assignee is someone-else, not you",
    });
    expect(t.matches({ labels: ["flaiwheel", "hotfix"] }, issue(["flaiwheel"]), "you").reason).toBe("missing label hotfix");
    expect(t.matches({ unlabelled: true }, issue([]), "you").matched).toBe(true);
    expect(t.matches({ unlabelled: true }, issue(["flaiwheel"]), "you").matched).toBe(false);
  });

  test("subject id, specificity, overlap", () => {
    expect(t.subjectId(issue([]))).toBe("issue-1");
    expect(t.specificity({ labels: ["a", "b"] })).toBe(2);
    expect(t.specificity({ unlabelled: true })).toBe(0);
    expect(t.overlaps({ unlabelled: true }, { labels: ["a"] })).toBe(false);
    expect(t.overlaps({ labels: ["a"] }, { labels: ["b"] })).toBe(true);
    expect(t.overlaps({ labels: ["a"], assignee: "x" }, { labels: ["b"], assignee: "y" })).toBe(false);
    expect(t.params.safeParse({ unlabelled: true, labels: ["a"] }).success).toBe(false);
    expect(t.params.safeParse({ label: ["a"] }).success).toBe(false);
  });
});

describe("predicates", () => {
  test("paths and only-paths with globs", () => {
    const f = { paths: ["migrations/001.sql", "src/x.ts"] };
    expect(PREDICATES.paths!.eval(["migrations/**"], f)).toBe(true);
    expect(PREDICATES.paths!.eval(["docs/**"], f)).toBe(false);
    expect(PREDICATES["only-paths"]!.eval(["migrations/**"], f)).toBe(false);
    expect(PREDICATES["only-paths"]!.eval(["migrations/**", "src/*.ts"], f)).toBe(true);
    expect(PREDICATES["only-paths"]!.eval(["**"], { paths: [] })).toBe(false);
    expect(PREDICATES.paths!.eval(["x"], {})).toBeUndefined();
  });

  test("labels, size, policy, extends", () => {
    expect(PREDICATES.labels!.eval(["a", "b"], { labels: ["a", "b", "c"] })).toBe(true);
    expect(PREDICATES.labels!.eval(["a", "d"], { labels: ["a"] })).toBe(false);
    expect(PREDICATES.size!.eval([], { size: 12 })).toBe(12);
    expect(PREDICATES.policy!.eval(["story"], { policy: "story" })).toBe(true);
    expect(PREDICATES.extends!.eval(["pr-delivery"], { extends: ["pr-delivery"] })).toBe(true);
    expect(PREDICATES.extends!.eval(["pr-delivery"], { extends: [] })).toBe(false);
    expect(PREDICATES.policy!.static && PREDICATES.extends!.static).toBe(true);
    expect(PREDICATES.paths!.static).toBe(false);
  });

  test("globs", () => {
    expect(globMatch("migrations/**", "migrations/a/b.sql")).toBe(true);
    expect(globMatch("src/*.ts", "src/a/b.ts")).toBe(false);
    expect(globMatch("**/*.sql", "a.sql")).toBe(true);
    expect(globMatch("**/*.sql", "x/y/a.sql")).toBe(true);
    expect(globMatch("a?.md", "ab.md")).toBe(true);
    expect(globMatch("a.md", "aXmd")).toBe(false);
  });
});
