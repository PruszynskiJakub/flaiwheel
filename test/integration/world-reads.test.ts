import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { listIssues, readBase, readBranch, readIssue, recordObservation } from "../../src/runtime/world-reads.ts";
import { worldCommand } from "../../src/runtime/world.ts";
import { WAIT_READERS } from "../../src/vocab/waits/index.io.ts";
import { WAITS } from "../../src/vocab/index.ts";
import { ACTION_EFFECTS } from "../../src/vocab/actions/index.io.ts";
import { ACTIONS } from "../../src/vocab/index.ts";
import { git, revParse } from "../../src/util/git.ts";
import { makeWorld, type World } from "../helpers/world.ts";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findRepo, issueBase, stateOf, statePathsFor } from "../../src/runtime/repo.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let w: World;
beforeEach(() => (w = makeWorld()));
afterEach(() => w.cleanup());

const openPr = () => w.forge.open({ issue: "issue-1", branch: "story/issue-1", base: "main", title: "Add ok file", body: "", key: "issue-1/pr/1" });

test("every action has an effect and every wait a reader", () => {
  expect(Object.keys(ACTION_EFFECTS).sort()).toEqual(Object.keys(ACTIONS).sort());
  expect(Object.keys(ACTION_EFFECTS)).toEqual(["open-pr", "update-branch", "mark-ready", "comment"]);
  expect(Object.keys(WAIT_READERS).sort()).toEqual(Object.keys(WAITS).sort());
  expect(Object.keys(WAIT_READERS)).toEqual(["pr-merged", "pr-comments-resolved", "pr-ci-passed"]);
});

describe("issue", () => {
  test("labels and assignee, keyed by the issue number; a missing or malformed issue reports nothing", () => {
    expect(readIssue(w.ctx)).toEqual({ name: "issue", key: "1", value: { labels: ["flaiwheel", "policy:story"], assignee: "you" } });
    w.tracker.addLabel(1, "bug");
    expect(readIssue(w.ctx)!.value).toEqual({ labels: ["flaiwheel", "policy:story", "bug"], assignee: "you" });
    writeFileSync(w.tracker.path(1), "{");
    expect(readIssue(w.ctx)).toBeUndefined();
  });

  test("listing for intake: the visible issues, and malformed issues as errors", () => {
    w.tracker.write(2, { title: "Make it purple", labels: ["flaiwheel"] });
    writeFileSync(join(w.tracker.dir, "3.json"), "[]");
    w.tracker.write(4, { title: "Not flaiwheel's", labels: ["policy:story"], assignee: "you" });
    const { listings: l, whole } = listIssues(w.ctx);
    expect(whole).toBe(true);
    expect(l[0]).toEqual({ ok: true, issue: { number: 1, title: "Add ok file", body: "Please add ok.txt.", labels: ["flaiwheel", "policy:story"], assignee: "you" } });
    expect(l[1]).toMatchObject({ ok: true, issue: { number: 2, labels: ["flaiwheel"], assignee: null } });
    expect(l[2]).toMatchObject({ ok: false, number: 3 });
    expect(l).toHaveLength(3);
  });

  test("a whole list: the folder read is whole (a malformed file is in it); no folder is not (R18)", () => {
    rmSync(w.tracker.path(1));
    expect(listIssues(w.ctx)).toEqual({ listings: [], whole: true });
    rmSync(w.tracker.dir, { recursive: true });
    expect(listIssues(w.ctx)).toEqual({ listings: [], whole: false });
  });
});

describe("base", () => {
  test("the base sha on the remote, fetched; it changes when the base moves", () => {
    const c0 = revParse(w.repo, "main");
    expect(readBase(w.ctx)).toEqual({ name: "base", key: "main", value: c0 });
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    expect(readBase(w.ctx)!.value).toBe(c2);
    expect(revParse(w.repo, "refs/remotes/origin/main")).toBe(c2);
  });
});

describe("branch", () => {
  test("no branch: nothing; an empty diff has a null id; then diff id, tree and head commit", () => {
    expect(readBranch(w.ctx)).toBeUndefined();
    w.worktree();
    const empty = readBranch(w.ctx)!;
    expect(empty.key).toBe("story/issue-1");
    expect(empty.value).toEqual({
      diff: null,
      tree: git(["rev-parse", "main^{tree}"], { cwd: w.repo }),
      head: revParse(w.repo, "main"),
    });
    const tree = w.build({ "ok.txt": "ok\n", "migrations/001.sql": "create table x;\nselect 1;\n" });
    const v = readBranch(w.ctx)!.value as Record<string, unknown>;
    expect(v.diff).toMatch(/^[0-9a-f]{40}$/);
    expect(v.tree).toBe(tree);
    expect(v.head).toBe(w.branchHead());
    expect(Object.keys(v).sort()).toEqual(["diff", "head", "tree"]);
  });

  test("measured against the base: a moved base merged into the branch keeps the diff", () => {
    w.build({ "ok.txt": "ok\n" });
    const before = readBranch(w.ctx)!.value as Record<string, unknown>;
    w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    readBase(w.ctx);
    git(["merge", "-q", "--no-edit", "refs/remotes/origin/main"], { cwd: w.worktree() });
    const after = readBranch(w.ctx)!.value as Record<string, unknown>;
    expect(after.diff).toBe(before.diff);
    expect(after.tree).not.toBe(before.tree);
  });

  test("the head commit tells a new commit at an earlier tree apart (R1)", () => {
    w.build({ "ok.txt": "ok\n" });
    const before = readBranch(w.ctx)!.value as Record<string, unknown>;
    git(["commit", "-q", "--allow-empty", "-m", "same tree"], { cwd: w.worktree() });
    const after = readBranch(w.ctx)!.value as Record<string, unknown>;
    expect(after.tree).toBe(before.tree);
    expect(after.diff).toBe(before.diff);
    expect(after.head).not.toBe(before.head);
  });
});

describe("pr-merged and pr-comments", () => {
  test("nothing before a PR; then the state and the open comments, keyed by PR number", () => {
    expect(WAIT_READERS["pr-merged"]!(w.ctx)).toBeUndefined();
    expect(WAIT_READERS["pr-comments-resolved"]!(w.ctx)).toBeUndefined();
    openPr();
    expect(WAIT_READERS["pr-merged"]!(w.ctx)).toEqual({ name: "pr-merged", key: "1", value: "open" });
    expect(WAIT_READERS["pr-comments-resolved"]!(w.ctx)).toEqual({ name: "pr-comments", key: "1", value: { open: [] } });
    w.forge.comment(1, "please also check for a trailing newline");
    w.forge.comment(1, "nit");
    w.forge.resolve(1, "c2");
    expect(WAIT_READERS["pr-comments-resolved"]!(w.ctx)!.value).toEqual({ open: ["c1"] });
    w.forge.merge(1);
    expect(WAIT_READERS["pr-merged"]!(w.ctx)!.value).toBe("merged");
  });
});

describe("pr-ci (rulings C2, C6, C8)", () => {
  const sense = () => WAIT_READERS["pr-ci-passed"]!(w.ctx);

  test("nothing before a PR on the remote; then only the results at the PR's head, sorted by name", () => {
    expect(sense()).toBeUndefined();
    w.build({ "ok.txt": "ok\n" });
    openPr();
    expect(sense()).toBeUndefined();
    const h1 = w.branchHead();
    w.remote.pushCommit(h1, "story/issue-1");
    expect(sense()).toEqual({ name: "pr-ci", key: "1", value: { head: h1, runs: [] } });
    w.forge.recordCi(1, { head: h1, name: "lint", state: "passed" });
    w.forge.recordCi(1, { head: h1, name: "e2e", state: "pending", url: "https://ci/e2e" });
    w.forge.recordCi(1, { head: "f".repeat(40), name: "old", state: "failed" });
    expect(sense()!.value).toEqual({ head: h1, runs: [{ name: "e2e", state: "pending", url: "https://ci/e2e" }, { name: "lint", state: "passed" }] });
    w.forge.recordCi(1, { head: h1, name: "e2e", state: "passed" });
    expect(sense()!.value).toEqual({ head: h1, runs: [{ name: "e2e", state: "passed" }, { name: "lint", state: "passed" }] });
    // a local commit is not the PR's head until it is pushed (C2: results belong to the PR's current head)
    const h2 = (w.build({ "ok.txt": "ok\n", "more.txt": "x\n" }), w.branchHead());
    expect(sense()!.value).toMatchObject({ head: h1 });
    w.remote.pushCommit(h2, "story/issue-1");
    expect(sense()!.value).toEqual({ head: h2, runs: [] });
  });

  test("world ci records a result at the PR branch's head on the remote, replacing one of the same name there", () => {
    w.build({ "ok.txt": "ok\n" });
    openPr();
    expect(worldCommand(w.ctx, ["ci", "1", "e2e", "failed"])).toMatchObject({ code: 1, err: ["PR #1's branch story/issue-1 is not on the remote"] });
    w.remote.pushCommit(w.branchHead(), "story/issue-1");
    const head = w.branchHead();
    expect(worldCommand(w.ctx, ["ci", "1", "e2e", "failed"]).out).toEqual([`ci e2e failed on PR #1 at ${head.slice(0, 12)}`]);
    expect(worldCommand(w.ctx, ["ci", "1", "e2e", "passed"]).code).toBe(0);
    expect(w.forge.ci(1)).toEqual([{ head, name: "e2e", state: "passed" }]);
    expect(sense()!.value).toEqual({ head, runs: [{ name: "e2e", state: "passed" }] });
    for (const bad of [["ci", "1", "e2e"], ["ci", "1", "e2e", "green"], ["ci", "x", "e2e", "passed"]]) expect(worldCommand(w.ctx, bad).code).toBe(2);
  });

  test("a failed job's log file is named in the value, read once into the state; a failed read is tried again", () => {
    w.build({ "ok.txt": "ok\n" });
    openPr();
    const head = w.branchHead();
    w.remote.pushCommit(head, "story/issue-1");
    w.forge.recordCi(1, { head, name: "ci / e2e", state: "failed", job: "42" });
    w.forge.recordCi(1, { head, name: "status", state: "failed", url: "https://ci/s" });
    let calls = 0;
    w.forge.ciLog = () => {
      calls++;
      throw new Error("gh down");
    };
    const path = w.ctx.paths.ciLog("issue-1", 1, head, "ci / e2e");
    expect(path).toBe(join(w.state, "ci", "issue-1", `1-${head.slice(0, 12)}-ci___e2e.log`));
    const v0 = sense()!.value;
    expect(existsSync(path)).toBe(false);
    w.forge.ciLog = (_n, run) => {
      calls++;
      return `log of ${run.job}\n`;
    };
    const v = sense()!.value;
    // the value does not change when the log arrives: no new observed entry, no second rework owed
    expect(v).toEqual(v0);
    expect(v).toEqual({ head, runs: [{ name: "ci / e2e", state: "failed", log: path }, { name: "status", state: "failed", url: "https://ci/s" }] });
    expect(readFileSync(path, "utf8")).toBe("log of 42\n");
    expect(sense()!.value).toEqual(v);
    expect(calls).toBe(2);
  });
});

describe("observed only on change (SPEC §6)", () => {
  test("the same value twice writes once; a new value writes again; key order doesn't matter", () => {
    const head = w.ctx.journal.entries.length;
    openPr();
    const sense = WAIT_READERS["pr-comments-resolved"]!;
    expect(recordObservation(w.ctx, sense(w.ctx))?.data).toEqual({ name: "pr-comments", key: "1", value: { open: [] } });
    expect(recordObservation(w.ctx, sense(w.ctx))).toBeUndefined();
    w.forge.comment(1, "c");
    expect(recordObservation(w.ctx, sense(w.ctx))?.data.value).toEqual({ open: ["c1"] });
    expect(recordObservation(w.ctx, undefined)).toBeUndefined();
    w.build({ "ok.txt": "ok\n" });
    const b = readBranch(w.ctx)!;
    recordObservation(w.ctx, b);
    const v = b.value as Record<string, unknown>;
    const reordered = { size: v.size, paths: v.paths, head: v.head, tree: v.tree, diff: v.diff };
    expect(recordObservation(w.ctx, { ...b, value: reordered as never })).toBeUndefined();
    expect(w.ctx.journal.entries.length - head).toBe(3);
    expect(w.ctx.journal.entries.at(-1)!.author).toBe("world");
  });
});

describe("the home, its state and the issue's base (SPEC §13)", () => {
  test("the home is FLAIWHEEL_REPO, else the git toplevel of the cwd; outside git there is none", () => {
    expect(findRepo({ FLAIWHEEL_REPO: "/somewhere/home" }, "/")).toBe("/somewhere/home");
    mkdirSync(join(w.repo, "deep", "er"), { recursive: true });
    expect(realpathSync(findRepo({}, join(w.repo, "deep", "er")))).toBe(realpathSync(w.repo));
    const outside = mkdtempSync(join(tmpdir(), "fw-nogit-"));
    try {
      expect(() => findRepo({}, outside)).toThrow(/not in a git repository/);
      expect(statePathsFor({}, outside)).toBeUndefined();
    } finally {
      rmSync(outside, { recursive: true, force: true });
    }
  });

  test("the state is FLAIWHEEL_STATE, else ~/.local/state/flaiwheel/<home-id>", () => {
    expect(stateOf({ FLAIWHEEL_STATE: "/s" }, w.repo)).toBe("/s");
    const s = stateOf({ HOME: "/h" }, w.repo);
    expect(s).toMatch(/^\/h\/\.local\/state\/flaiwheel\/repo-[0-9a-f]{8}$/);
  });

  test("the issue's base: the last observed base sha, else the base as the clone has it", () => {
    const c0 = revParse(w.repo, "main");
    expect(issueBase(w.ctx)).toBe(c0);
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    recordObservation(w.ctx, readBase(w.ctx));
    expect(issueBase(w.ctx)).toBe(c2);
  });
});
