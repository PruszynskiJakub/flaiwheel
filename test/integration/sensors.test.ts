import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { baseSensor, branchSensor, recordObservation } from "../../src/runtime/sensors.ts";
import { OBSERVATION_SENSORS } from "../../src/vocab/observations/index.io.ts";
import { OBSERVATIONS } from "../../src/vocab/index.ts";
import { issueSensor, listIssues } from "../../src/vocab/triggers/issue.io.ts";
import { DOOR_EFFECTS } from "../../src/vocab/doors/index.io.ts";
import { DOORS } from "../../src/vocab/index.ts";
import { git, revParse } from "../../src/util/git.ts";
import { makeWorld, type World } from "../helpers/world.ts";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

let w: World;
beforeEach(() => (w = makeWorld()));
afterEach(() => w.cleanup());

const openPr = () => w.forge.open({ subject: "issue-1", branch: "story/issue-1", base: "main", title: "Add ok file", body: "", key: "issue-1/pr/1" });

test("every door has an effect and every observation a sensor", () => {
  expect(Object.keys(DOOR_EFFECTS).sort()).toEqual(Object.keys(DOORS).sort());
  expect(Object.keys(DOOR_EFFECTS)).toEqual(["open-pr", "update-branch", "mark-ready", "label", "split", "merge-into-parent"]);
  expect(Object.keys(OBSERVATION_SENSORS).sort()).toEqual(Object.keys(OBSERVATIONS).sort());
  expect(Object.keys(OBSERVATION_SENSORS)).toEqual(["pr-merged", "pr-comments-resolved", "deps-merged", "children-merged", "integrated-tree"]);
});

describe("issue", () => {
  test("labels and assignee, keyed by the issue number; a missing or malformed issue reports nothing", () => {
    expect(issueSensor(w.ctx)).toEqual({ sensor: "issue", key: "1", value: { labels: ["flaiwheel"], assignee: "you" } });
    w.tracker.addLabel(1, "hotfix");
    expect(issueSensor(w.ctx)!.value).toEqual({ labels: ["flaiwheel", "hotfix"], assignee: "you" });
    writeFileSync(w.tracker.path(1), "{");
    expect(issueSensor(w.ctx)).toBeUndefined();
  });

  test("listing for intake: the issues, and malformed issues as errors", () => {
    w.tracker.write(2, { title: "Make it purple" });
    writeFileSync(join(w.tracker.dir, "3.json"), "[]");
    const l = listIssues(w.ctx);
    expect(l[0]).toEqual({ ok: true, issue: { number: 1, title: "Add ok file", body: "Please add ok.txt.", labels: ["flaiwheel"], assignee: "you" } });
    expect(l[1]).toMatchObject({ ok: true, issue: { number: 2, labels: [], assignee: null } });
    expect(l[2]).toMatchObject({ ok: false, number: 3 });
  });
});

describe("base", () => {
  test("the base sha on the remote, fetched; it changes when the base moves", () => {
    const c0 = revParse(w.repo, "main");
    expect(baseSensor(w.ctx)).toEqual({ sensor: "base", key: "main", value: c0 });
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    expect(baseSensor(w.ctx)!.value).toBe(c2);
    expect(revParse(w.repo, "refs/remotes/origin/main")).toBe(c2);
  });
});

describe("branch", () => {
  test("no branch: nothing; an empty diff has a null id; then diff id, tree, head commit, changed paths and size", () => {
    expect(branchSensor(w.ctx)).toBeUndefined();
    w.worktree();
    const empty = branchSensor(w.ctx)!;
    expect(empty.key).toBe("story/issue-1");
    expect(empty.value).toEqual({
      diff: null,
      tree: git(["rev-parse", "main^{tree}"], { cwd: w.repo }),
      head: revParse(w.repo, "main"),
      paths: [],
      size: 0,
    });
    const tree = w.build({ "ok.txt": "ok\n", "migrations/001.sql": "create table x;\nselect 1;\n" });
    const v = branchSensor(w.ctx)!.value as Record<string, unknown>;
    expect(v.diff).toMatch(/^[0-9a-f]{40}$/);
    expect(v.tree).toBe(tree);
    expect(v.head).toBe(w.branchHead());
    expect(v.paths).toEqual(["migrations/001.sql", "ok.txt"]);
    expect(v.size).toBe(3);
  });

  test("measured against the base: a moved base merged into the branch keeps the diff and paths", () => {
    w.build({ "ok.txt": "ok\n" });
    const before = branchSensor(w.ctx)!.value as Record<string, unknown>;
    w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    baseSensor(w.ctx);
    git(["merge", "-q", "--no-edit", "refs/remotes/origin/main"], { cwd: w.worktree() });
    const after = branchSensor(w.ctx)!.value as Record<string, unknown>;
    expect(after.diff).toBe(before.diff);
    expect(after.paths).toEqual(["ok.txt"]);
    expect(after.tree).not.toBe(before.tree);
  });

  test("the head commit tells a new commit at an earlier tree apart (R1)", () => {
    w.build({ "ok.txt": "ok\n" });
    const before = branchSensor(w.ctx)!.value as Record<string, unknown>;
    git(["commit", "-q", "--allow-empty", "-m", "same tree"], { cwd: w.worktree() });
    const after = branchSensor(w.ctx)!.value as Record<string, unknown>;
    expect(after.tree).toBe(before.tree);
    expect(after.diff).toBe(before.diff);
    expect(after.head).not.toBe(before.head);
  });
});

describe("pr-merged and pr-comments", () => {
  test("nothing before a PR; then the state and the open comments, keyed by PR number", () => {
    expect(OBSERVATION_SENSORS["pr-merged"]!(w.ctx)).toBeUndefined();
    expect(OBSERVATION_SENSORS["pr-comments-resolved"]!(w.ctx)).toBeUndefined();
    openPr();
    expect(OBSERVATION_SENSORS["pr-merged"]!(w.ctx)).toEqual({ sensor: "pr-merged", key: "1", value: "open" });
    expect(OBSERVATION_SENSORS["pr-comments-resolved"]!(w.ctx)).toEqual({ sensor: "pr-comments", key: "1", value: { open: [] } });
    w.forge.comment(1, "please also check for a trailing newline");
    w.forge.comment(1, "nit");
    w.forge.resolve(1, "c2");
    expect(OBSERVATION_SENSORS["pr-comments-resolved"]!(w.ctx)!.value).toEqual({ open: ["c1"] });
    w.forge.merge(1);
    expect(OBSERVATION_SENSORS["pr-merged"]!(w.ctx)!.value).toBe("merged");
  });
});

describe("observed only on change (SPEC §6)", () => {
  test("the same value twice writes once; a new value writes again; key order doesn't matter", () => {
    const head = w.ctx.journal.entries.length;
    openPr();
    const sense = OBSERVATION_SENSORS["pr-comments-resolved"]!;
    expect(recordObservation(w.ctx, sense(w.ctx))?.data).toEqual({ sensor: "pr-comments", key: "1", value: { open: [] } });
    expect(recordObservation(w.ctx, sense(w.ctx))).toBeUndefined();
    w.forge.comment(1, "c");
    expect(recordObservation(w.ctx, sense(w.ctx))?.data.value).toEqual({ open: ["c1"] });
    expect(recordObservation(w.ctx, undefined)).toBeUndefined();
    w.build({ "ok.txt": "ok\n" });
    const b = branchSensor(w.ctx)!;
    recordObservation(w.ctx, b);
    const v = b.value as Record<string, unknown>;
    const reordered = { size: v.size, paths: v.paths, head: v.head, tree: v.tree, diff: v.diff };
    expect(recordObservation(w.ctx, { ...b, value: reordered as never })).toBeUndefined();
    expect(w.ctx.journal.entries.length - head).toBe(3);
    expect(w.ctx.journal.entries.at(-1)!.author).toBe("world");
  });
});
