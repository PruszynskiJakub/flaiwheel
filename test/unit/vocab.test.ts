import { describe, expect, test } from "bun:test";
import {
  ACTIONS,
  actionKey,
  APPROVAL_MAKES,
  APPROVAL_REDO,
  CHECK_MAKES,
  CHECK_REDO,
  DELIVERED,
  isUndoKey,
  STARTS,
  undoKey,
  WAIT_REDO,
  WAITS,
} from "../../src/vocab/index.ts";
import { ACTION_EFFECTS } from "../../src/vocab/actions/index.io.ts";
import { graphOf, load } from "../helpers/load.ts";

const issue = (labels: string[], assignee: string | null = "you") => ({ number: 1, title: "t", labels, assignee });

describe("registries", () => {
  test("hold exactly the v1 entries (SPEC §5)", () => {
    expect(Object.keys(STARTS)).toEqual(["issue"]);
    expect(Object.keys(ACTIONS)).toEqual(["open-pr", "update-branch", "mark-ready", "comment"]);
    expect(Object.keys(WAITS)).toEqual(["pr-merged", "pr-comments-resolved", "pr-ci-passed"]);
    expect(Object.keys(DELIVERED)).toEqual(["$code", "$findings", "files"]);
  });

  test("each entry's name is its registry key", () => {
    for (const reg of [STARTS, ACTIONS, WAITS] as Record<string, { name: string }>[]) {
      for (const [k, m] of Object.entries(reg)) expect(m.name).toBe(k);
    }
    for (const [k, m] of Object.entries(DELIVERED)) expect(m.key as string).toBe(k);
  });
});

describe("versions and redo-when (SPEC §5)", () => {
  test("what each kind of goal makes", () => {
    expect([DELIVERED.$code.makes, DELIVERED.$findings.makes, DELIVERED.files.makes]).toEqual(["code", "decision", "text"]);
    expect([CHECK_MAKES, APPROVAL_MAKES]).toEqual(["decision", "decision"]);
    for (const a of Object.values(ACTIONS)) expect(a.makes).toBe("receipt");
    for (const w of Object.values(WAITS)) expect(w.makes).toBe("value");
  });

  test("what each may name in redo-when, and its default", () => {
    expect(DELIVERED.$code.redoWhen).toMatchObject({ tokens: [], goals: ["approval", "files"] });
    expect(DELIVERED.$findings.redoWhen).toMatchObject({ tokens: ["$change"], exact: true, default: ["$change"] });
    expect(DELIVERED.files.redoWhen).toMatchObject({ tokens: ["$change"], goals: ["files", "approval"] });
    expect(CHECK_REDO).toMatchObject({ tokens: ["$files"], exact: true, default: ["$files"] });
    expect(APPROVAL_REDO).toMatchObject({ tokens: ["$change"], goals: ["files"], nonEmpty: true });
    expect(ACTIONS["open-pr"]!.redoWhen).toMatchObject({ tokens: ["$branch"], goals: ["files"], required: ["$branch"], maxGoals: 1, default: ["$branch"] });
    expect(ACTIONS["update-branch"]!.redoWhen).toMatchObject({ tokens: ["$main", "$files"], exact: true, default: ["$main", "$files"] });
    expect(ACTIONS["mark-ready"]!.redoWhen).toMatchObject({ tokens: [] });
    expect(ACTIONS["mark-ready"]!.redoWhen.default).toBeUndefined();
    expect(ACTIONS.comment!.redoWhen).toMatchObject({ tokens: [], goals: ["files"], minGoals: 1, maxGoals: 1 });
    expect(WAIT_REDO.tokens).toEqual([]);
  });

  test("the receipt id each action declares", () => {
    expect(ACTIONS["open-pr"]!.receiptVersion).toBe("$branch");
    expect(ACTIONS["update-branch"]!.receiptVersion).toBe("$main");
    expect(ACTIONS["mark-ready"]!.receiptVersion).toBeUndefined();
    expect(ACTIONS.comment!.receiptVersion).toBeUndefined();
  });
});

describe("actions (SPEC §8)", () => {
  test("key is <issue>/<goal>/<n>; an undo's <issue>/<goal>/undo-<n>", () => {
    expect(actionKey("issue-1", "pr", 2)).toBe("issue-1/pr/2");
    expect(undoKey("issue-1", "ready", 1)).toBe("issue-1/ready/undo-1");
    expect(isUndoKey("issue-1/ready/undo-1")).toBe(true);
    expect(isUndoKey("issue-1/ready/1")).toBe(false);
    expect(isUndoKey("issue-1/undo/1")).toBe(false);
    expect(isUndoKey("issue-1/foo-undo/1")).toBe(false);
  });

  test("only mark-ready declares an undo: the PR back to draft (SPEC §5, §8)", () => {
    expect(Object.entries(ACTIONS).filter(([, d]) => d.undo).map(([k]) => k)).toEqual(["mark-ready"]);
    expect(ACTIONS["mark-ready"]!.undo).toEqual({ effect: "return the PR to draft", replay: "the PR is a draft" });
  });

  test("every action's effect is routed: an undo key goes to the action's undo, or fails an action without one", async () => {
    expect(Object.keys(ACTION_EFFECTS)).toEqual(Object.keys(ACTIONS));
    for (const [name, eff] of Object.entries(ACTION_EFFECTS)) expect(eff.undo !== undefined).toBe(ACTIONS[name]!.undo !== undefined);
    const req = { action: "comment", goal: "comment", key: "issue-1/comment/undo-1", params: {}, versions: {} };
    const ctx = {} as never; // never read: neither call reaches the world
    expect(await ACTION_EFFECTS.comment!.lookup(ctx, req)).toBeUndefined();
    expect(await ACTION_EFFECTS.comment!.effect(ctx, req)).toEqual({ ok: false, result: { error: "comment has no undo" }, versions: {} });
  });

  test("open-pr takes with.forbid; the others take no params", () => {
    expect(ACTIONS["open-pr"]!.params.safeParse({ forbid: ["INTERNAL-ONLY"] }).success).toBe(true);
    expect(ACTIONS["open-pr"]!.params.safeParse({}).success).toBe(true);
    expect(ACTIONS["open-pr"]!.params.safeParse({ wall: ["x"] }).success).toBe(false);
    for (const d of ["update-branch", "mark-ready", "comment"]) {
      expect(ACTIONS[d]!.params.safeParse({}).success).toBe(true);
      expect(ACTIONS[d]!.params.safeParse({ x: 1 }).success).toBe(false);
    }
  });

  test("only update-branch touches the worktree", () => {
    expect(Object.entries(ACTIONS).filter(([, d]) => d.touchesWorktree).map(([k]) => k)).toEqual(["update-branch"]);
  });

  test("how status shows a held action", () => {
    const held = (result: Record<string, unknown>, versions?: Record<string, string>) => ({
      result,
      versions,
      base: () => "main",
      prDraft: (n: number) => (n === 1 ? true : undefined),
    });
    expect(ACTIONS["open-pr"]!.describe!(held({ pr: 1, tree: "T1" }))).toBe("PR #1 (draft) at T1");
    expect(ACTIONS["update-branch"]!.describe!(held({}, { $main: "B1" }))).toBe("contains main B1");
    expect(ACTIONS.comment!.describe!(held({ summary: "1 comment" }))).toBe("1 comment");
  });
});

describe("wait entries (SPEC §5)", () => {
  test("pr-merged: pending until merged; closed fails", () => {
    const o = WAITS["pr-merged"]!;
    expect(o.state("open")).toBe("pending");
    expect(o.state("merged")).toBe("holds");
    expect(o.state("closed")).toBe("failed");
    expect(o.watch).toBe("pr-merged");
    expect(o.describe("1", "open")).toBe("PR #1 not merged");
  });

  test("pr-comments-resolved: failed while a comment is open", () => {
    const o = WAITS["pr-comments-resolved"]!;
    expect(o.state({ open: ["c1"] })).toBe("failed");
    expect(o.state({ open: [] })).toBe("holds");
    expect(o.watch).toBe("pr-comments");
    expect(o.describe("1", { open: ["c1"] })).toBe("1 open: c1");
  });

  test("pr-ci-passed: failed once any run failed, else pending while none or any pending, else holds (C2, C4)", () => {
    const o = WAITS["pr-ci-passed"]!;
    const head = "0123456789abcdef0123456789abcdef01234567";
    const v = (...runs: [string, string][]) => ({ head, runs: runs.map(([name, state]) => ({ name, state })) });
    expect(o.watch).toBe("pr-ci");
    expect(o.state(v())).toBe("pending");
    expect(o.state(v(["e2e", "pending"], ["lint", "passed"]))).toBe("pending");
    expect(o.state(v(["e2e", "failed"], ["lint", "pending"]))).toBe("failed");
    expect(o.state(v(["e2e", "passed"], ["lint", "passed"]))).toBe("holds");
    expect(o.describe("1", v())).toBe("PR #1 at 0123456789ab: no CI yet");
    expect(o.describe("1", v(["e2e", "failed"], ["lint", "pending"]))).toBe("PR #1 at 0123456789ab: e2e failed");
    expect(o.describe("1", v(["e2e", "pending"], ["lint", "passed"]))).toBe("PR #1 at 0123456789ab: e2e pending");
    expect(o.describe("1", v(["e2e", "passed"], ["lint", "passed"]))).toBe("PR #1 at 0123456789ab: 2 passed");
    expect(o.state({ head, runs: [{ name: "e2e", state: "failed", url: "https://ci/1", log: "/state/ci/issue-1/x.log" }] })).toBe("failed");
    expect(() => o.state({ head, runs: [{ name: "e2e", state: "green" }] })).toThrow();
  });
});

describe("starts: issue (SPEC §4.1, §5)", () => {
  const t = STARTS.issue!;
  test("matches labels and the owner as assignee; unlabelled matches an issue with no labels", () => {
    expect(t.matches({ labels: ["flaiwheel"], assignee: "$owner" }, issue(["flaiwheel"]), "you")).toBe(true);
    expect(t.explainMatch({ labels: ["flaiwheel"], assignee: "$owner" }, issue(["flaiwheel"], "someone-else"), "you")).toEqual({
      matched: false,
      reason: "assignee is someone-else, not you",
    });
    expect(t.explainMatch({ labels: ["flaiwheel", "hotfix"] }, issue(["flaiwheel"]), "you").reason).toBe("missing label hotfix");
    expect(t.explainMatch({ labels: ["flaiwheel", "hotfix", "quick"] }, issue(["flaiwheel"]), "you").reason).toBe("missing labels hotfix, quick");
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
    expect(t.overlaps({ labels: ["a"], assignee: "$owner" }, { labels: ["b"], assignee: "y" })).toBe(true);
    expect(t.params.safeParse({ unlabelled: true, labels: ["a"] }).success).toBe(false);
    expect(t.params.safeParse({ label: ["a"] }).success).toBe(false);
    expect(t.params.safeParse({ except: ["a"] }).success).toBe(false);
    expect(t.describe({ labels: ["flaiwheel", "hotfix"], assignee: "$owner" })).toBe("labels flaiwheel, hotfix, assignee $owner");
    expect(t.describe({ unlabelled: true })).toBe("unlabelled");
    expect(t.overlapExample({ labels: ["flaiwheel", "hotfix"], assignee: "$owner" }, { labels: ["flaiwheel", "quick"], assignee: "$owner" })).toBe(
      "an issue labelled flaiwheel, hotfix, quick assigned to $owner",
    );
    expect(t.overlapExample({ labels: ["a"], assignee: "$owner" }, { labels: ["b"], assignee: "x" })).toBe("an issue labelled a, b assigned to x");
    expect(t.overlapExample({ unlabelled: true }, { unlabelled: true })).toBe("an unlabelled issue");
    expect(t.overlapExample({}, { assignee: "x" })).toBe("any issue assigned to x");
  });
});
