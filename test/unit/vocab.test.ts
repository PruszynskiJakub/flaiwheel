import { describe, expect, test } from "bun:test";
import {
  APPROVE_RULES,
  CHECK_RULES,
  DELIVERED,
  DOORS,
  doorKey,
  isUndoKey,
  undoKey,
  globMatch,
  OBSERVATIONS,
  PREDICATES,
  STARTS,
} from "../../src/vocab/index.ts";
import { recordedAt } from "../../src/loader/index.ts";
import { DOOR_EFFECTS } from "../../src/vocab/doors/index.io.ts";
import { graphOf, load } from "../helpers/load.ts";

const issue = (labels: string[], assignee: string | null = "you") => ({ number: 1, title: "t", labels, assignee });

describe("registries", () => {
  test("hold exactly the v1 entries (SPEC §5)", () => {
    expect(Object.keys(STARTS)).toEqual(["issue"]);
    expect(Object.keys(DOORS)).toEqual(["open-pr", "update-branch", "mark-ready", "comment"]);
    expect(Object.keys(OBSERVATIONS)).toEqual(["pr-merged", "pr-comments-resolved"]);
    expect(Object.keys(PREDICATES).sort()).toEqual(["extends", "labels", "only-paths", "paths", "policy", "size"]);
    expect(Object.keys(DELIVERED)).toEqual(["commits", "findings", "files"]);
  });

  test("each entry's name is its registry key", () => {
    for (const reg of [STARTS, DOORS, OBSERVATIONS, PREDICATES] as Record<string, { name: string }>[]) {
      for (const [k, m] of Object.entries(reg)) expect(m.name).toBe(k);
    }
    for (const [k, m] of Object.entries(DELIVERED)) expect(m.key as string).toBe(k);
  });
});

describe("versions (SPEC §5)", () => {
  test("what each keyword makes and the version of an on: target it records", () => {
    expect(DELIVERED.commits).toMatchObject({ makes: "code", reads: { decision: "whole", text: "whole" } });
    expect(DELIVERED.findings).toMatchObject({ makes: "decision", reads: { code: "diff" } });
    expect(DELIVERED.files).toMatchObject({ makes: "text", reads: { code: "diff" } });
    expect(CHECK_RULES).toEqual({ makes: "decision", reads: { code: "tree" } });
    expect(APPROVE_RULES).toEqual({ makes: "decision", reads: { code: "diff", text: "hash" } });
    expect(DOORS["open-pr"]).toMatchObject({ makes: "receipt", reads: { text: "hash" }, implied: ["head"], receiptVersion: "head" });
    expect(DOORS["update-branch"]).toMatchObject({ makes: "receipt", reads: { code: "tree" }, readsBase: true, implied: ["tree"], receiptVersion: "base" });
    expect(DOORS["mark-ready"]).toMatchObject({
      makes: "receipt",
      reads: { code: "whole", text: "hash", decision: "whole", receipt: "whole", value: "whole" },
    });
    expect(DOORS["mark-ready"]!.implied).toBeUndefined();
    expect(DOORS["mark-ready"]!.receiptVersion).toBeUndefined();
    expect(DOORS.comment).toMatchObject({ makes: "receipt", reads: { text: "hash" } });
    expect(DOORS.comment!.implied).toBeUndefined();
    expect(DOORS.comment!.receiptVersion).toBeUndefined();
    for (const o of Object.values(OBSERVATIONS)) expect(o).toMatchObject({ makes: "value", reads: {} });
  });
});

describe("mark-ready records its on: at each goal's version (SPEC §5)", () => {
  test("a home policy's ready: { door: mark-ready, on: [pr] } loads", () => {
    const r = load({ policies: { "story.yaml": "policy: story\nextends: story\ngoals:\n  ready: { door: mark-ready, on: [pr], needs: [ready-approved, up-to-date, comments] }\n" } });
    expect(r.refusals).toEqual([]);
    expect(graphOf(r, "story").goals.find((g) => g.name === "ready")).toMatchObject({ keyword: "door", target: "mark-ready", on: ["pr"] });
  });

  test("on: a receipt, a decision, a text, code, a value: each at its own version", () => {
    const ready = { keyword: "door" as const, target: "mark-ready" };
    expect(recordedAt(ready, { keyword: "door", target: "open-pr" })).toBe("whole");
    expect(recordedAt(ready, { keyword: "approve", target: "owner" })).toBe("whole");
    expect(recordedAt(ready, { keyword: "by", target: "writer", delivers: { files: ["pr.md"] } })).toBe("hash");
    expect(recordedAt(ready, { keyword: "by", target: "coder", delivers: { commits: true } })).toBe("whole");
    expect(recordedAt(ready, { keyword: "observe", target: "pr-merged" })).toBe("whole");
    expect(recordedAt(ready, "base")).toBeNull();
  });
});

describe("doors (SPEC §8)", () => {
  test("key is <issue>/<goal>/<n>; an undo's <issue>/<goal>/undo-<n>", () => {
    expect(doorKey("issue-1", "pr", 2)).toBe("issue-1/pr/2");
    expect(undoKey("issue-1", "ready", 1)).toBe("issue-1/ready/undo-1");
    expect(isUndoKey("issue-1/ready/undo-1")).toBe(true);
    expect(isUndoKey("issue-1/ready/1")).toBe(false);
    expect(isUndoKey("issue-1/undo/1")).toBe(false);
    expect(isUndoKey("issue-1/foo-undo/1")).toBe(false);
  });

  test("only mark-ready declares an undo: the PR back to draft (SPEC §5, §8)", () => {
    expect(Object.entries(DOORS).filter(([, d]) => d.undo).map(([k]) => k)).toEqual(["mark-ready"]);
    expect(DOORS["mark-ready"]!.undo).toEqual({ effect: "return the PR to draft", replay: "the PR is a draft" });
  });

  test("every door's effect is routed: an undo key goes to the door's undo, or fails a door without one", async () => {
    expect(Object.keys(DOOR_EFFECTS)).toEqual(Object.keys(DOORS));
    for (const [name, eff] of Object.entries(DOOR_EFFECTS)) expect(eff.undo !== undefined).toBe(DOORS[name]!.undo !== undefined);
    const req = { door: "comment", goal: "comment", key: "issue-1/comment/undo-1", params: {}, versions: {} };
    const ctx = {} as never; // never read: neither call reaches the world
    expect(await DOOR_EFFECTS.comment!.lookup(ctx, req)).toBeUndefined();
    expect(await DOOR_EFFECTS.comment!.effect(ctx, req)).toEqual({ ok: false, result: { error: "comment has no undo" }, versions: {} });
  });

  test("open-pr takes with.forbid; the others take no params", () => {
    expect(DOORS["open-pr"]!.params.safeParse({ forbid: ["INTERNAL-ONLY"] }).success).toBe(true);
    expect(DOORS["open-pr"]!.params.safeParse({}).success).toBe(true);
    expect(DOORS["open-pr"]!.params.safeParse({ wall: ["x"] }).success).toBe(false);
    for (const d of ["update-branch", "mark-ready", "comment"]) {
      expect(DOORS[d]!.params.safeParse({}).success).toBe(true);
      expect(DOORS[d]!.params.safeParse({ x: 1 }).success).toBe(false);
    }
  });

  test("only update-branch touches the worktree", () => {
    expect(Object.entries(DOORS).filter(([, d]) => d.touchesWorktree).map(([k]) => k)).toEqual(["update-branch"]);
  });

  test("how status shows a held door", () => {
    const held = (result: Record<string, unknown>, versions?: Record<string, string>) => ({
      result,
      versions,
      base: () => "main",
      prDraft: (n: number) => (n === 1 ? true : undefined),
    });
    expect(DOORS["open-pr"]!.describe!(held({ pr: 1, tree: "T1" }))).toBe("PR #1 (draft) at T1");
    expect(DOORS["update-branch"]!.describe!(held({}, { base: "B1" }))).toBe("contains main B1");
    expect(DOORS.comment!.describe!(held({ summary: "1 comment" }))).toBe("1 comment");
  });
});

describe("observe entries (SPEC §5)", () => {
  test("pr-merged: pending until merged; closed fails", () => {
    const o = OBSERVATIONS["pr-merged"]!;
    expect(o.state("open")).toBe("pending");
    expect(o.state("merged")).toBe("holds");
    expect(o.state("closed")).toBe("failed");
    expect(o.watch).toBe("pr-merged");
    expect(o.describe("1", "open")).toBe("PR #1 not merged");
  });

  test("pr-comments-resolved: failed while a comment is open", () => {
    const o = OBSERVATIONS["pr-comments-resolved"]!;
    expect(o.state({ open: ["c1"] })).toBe("failed");
    expect(o.state({ open: [] })).toBe("holds");
    expect(o.watch).toBe("pr-comments");
    expect(o.describe("1", { open: ["c1"] })).toBe("1 open: c1");
  });
});

describe("starts: issue (SPEC §4.1, §5)", () => {
  const t = STARTS.issue!;
  test("matches labels and the owner as assignee; unlabelled matches an issue with no labels", () => {
    expect(t.matches({ labels: ["flaiwheel"], assignee: "owner" }, issue(["flaiwheel"]), "you")).toBe(true);
    expect(t.explainMatch({ labels: ["flaiwheel"], assignee: "owner" }, issue(["flaiwheel"], "someone-else"), "you")).toEqual({
      matched: false,
      reason: "assignee is someone-else, not you",
    });
    expect(t.explainMatch({ labels: ["flaiwheel", "hotfix"] }, issue(["flaiwheel"]), "you").reason).toBe("missing label hotfix");
    expect(t.matches({ unlabelled: true }, issue([]), "you")).toBe(true);
    expect(t.matches({ unlabelled: true }, issue(["flaiwheel"]), "you")).toBe(false);
    expect(t.matches({ unlabelled: true }, issue([], null), "you")).toBe(true);
  });

  test("issue id, specificity, overlap, params", () => {
    expect(t.issueId(issue([]))).toBe("issue-1");
    expect(t.specificity({ labels: ["a", "b"] })).toBe(2);
    expect(t.specificity({ unlabelled: true })).toBe(0);
    expect(t.overlaps({ unlabelled: true }, { labels: ["a"] })).toBe(false);
    expect(t.overlaps({ labels: ["a"] }, { labels: ["b"] })).toBe(true);
    expect(t.overlaps({ labels: ["a"], assignee: "x" }, { labels: ["b"], assignee: "y" })).toBe(false);
    expect(t.overlaps({ labels: ["a"], assignee: "owner" }, { labels: ["b"], assignee: "y" })).toBe(true);
    expect(t.params.safeParse({ unlabelled: true, labels: ["a"] }).success).toBe(false);
    expect(t.params.safeParse({ label: ["a"] }).success).toBe(false);
    expect(t.params.safeParse({ except: ["a"] }).success).toBe(false);
    expect(t.describe({ labels: ["flaiwheel", "hotfix"], assignee: "owner" })).toBe("labels flaiwheel, hotfix, assignee owner");
    expect(t.describe({ unlabelled: true })).toBe("unlabelled");
  });
});

describe("if conditions", () => {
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
