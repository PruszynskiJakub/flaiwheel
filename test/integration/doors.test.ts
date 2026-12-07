import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { SubjectContext } from "../../src/runtime/context.ts";
import { crossDoor, replayDoors, unfinishedDoors } from "../../src/runtime/doors.ts";
import { openPrAt, openPrEffect } from "../../src/vocab/doors/open-pr.io.ts";
import type { DoorRequest } from "../../src/runtime/effects.ts";
import { baseSensor, branchSensor, recordObservation } from "../../src/runtime/sensors.ts";
import type { EntryOf, Json } from "../../src/schema/index.ts";
import { diffId, git, gitRaw, revParse, treeOf } from "../../src/util/git.ts";
import { makeWorld, type World } from "../helpers/world.ts";

let w: World;
afterEach(() => w.cleanup());

const crash = () => {
  throw new Error("killed after the effect");
};

function observe(ctx: SubjectContext): void {
  recordObservation(ctx, baseSensor(ctx));
  recordObservation(ctx, branchSensor(ctx));
}

function openPr(n: number, params: Record<string, Json> = {}): DoorRequest {
  return { door: "open-pr", goal: "pr", key: `issue-1/pr/${n}`, params, versions: { head: w.branchHead() } };
}

function updateBranch(n: number, base: string): DoorRequest {
  const tree = w.branchTree();
  return { door: "update-branch", goal: "up-to-date", key: `issue-1/up-to-date/${n}`, params: {}, versions: { code: tree, base, tree } };
}

/** pr-delivery's description: the text the pr door reads as the PR body. */
function writePrMd(text: string): void {
  mkdirSync(w.ctx.paths.subjectDir("issue-1"), { recursive: true });
  writeFileSync(join(w.ctx.paths.subjectDir("issue-1"), "pr.md"), text);
}

function kinds(ctx: SubjectContext): string[] {
  return ctx.journal.entries.map((e) => e.kind);
}

describe("open-pr (SPEC §8)", () => {
  beforeEach(() => (w = makeWorld()));

  test("pushes the story branch and opens one draft PR; the receipt names the tree, the versions the head commit (R1)", () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    const head = w.branchHead();
    const [req, fin] = crossDoor(w.ctx, openPr(1));
    expect(req.kind).toBe("door.requested");
    expect(fin.data).toEqual({
      door: "open-pr",
      goal: "pr",
      key: "issue-1/pr/1",
      ok: true,
      result: { summary: `PR #1 (draft) at ${tree}`, pr: 1, tree, opened: true },
      replayed: false,
      versions: { head },
    });
    expect(fin.cause).toBe(req.seq);
    expect(w.remote.tree("story/issue-1")).toBe(tree);
    expect(w.forge.list().map((p) => [p.number, p.subject, p.branch, p.base, p.title, p.draft, p.state])).toEqual([
      [1, "issue-1", "story/issue-1", "main", "Add ok file", true, "open"],
    ]);
  });

  test("after a rework it only pushes; when the remote is already at the tree it says so", () => {
    w.build({ "ok.txt": "ok\n" });
    crossDoor(w.ctx, openPr(1));
    const t2 = w.build({ "ok.txt": "ok\n", "b.txt": "b\n" }, "rework");
    const [, again] = crossDoor(w.ctx, openPr(2));
    expect(again.data.result).toEqual({ summary: `pushed ${t2} to PR #1`, pr: 1, tree: t2 });
    expect(w.remote.tree("story/issue-1")).toBe(t2);
    const [, same] = crossDoor(w.ctx, openPr(3));
    expect(same.data.result).toEqual({ summary: `PR #1 already at ${t2}`, pr: 1, tree: t2 });
    expect(w.forge.list()).toHaveLength(1);
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
  });

  test("the body is pr.md, the description's text, then flaiwheel's footer; without pr.md, the footer alone", () => {
    w.build({ "ok.txt": "ok\n" });
    crossDoor(w.ctx, openPr(1));
    expect(w.forge.get(1).body).toBe("Closes #1.\n\nOpened by flaiwheel for issue-1.\n");
    writePrMd("## Summary\n\nAdds ok.txt.\n");
    w.build({ "ok.txt": "ok\n", "b.txt": "b\n" }, "rework");
    crossDoor(w.ctx, openPr(2));
    expect(w.forge.get(1).body).toBe("## Summary\n\nAdds ok.txt.\n\n---\n\nCloses #1.\n\nOpened by flaiwheel for issue-1.\n");
  });

  test("a rewritten pr.md at the same head: the lookup misses, the effect sets the body without a new PR", () => {
    w.build({ "ok.txt": "ok\n" });
    writePrMd("first\n");
    crossDoor(w.ctx, openPr(1));
    writePrMd("second\n");
    expect(openPrEffect.lookup(w.ctx, openPr(2))).toBeUndefined();
    const [, fin] = crossDoor(w.ctx, openPr(2));
    expect(fin.data).toMatchObject({ ok: true, replayed: false });
    expect(w.forge.list()).toHaveLength(1);
    expect(w.forge.get(1).body.startsWith("second\n\n---\n")).toBe(true);
    // set: the next crossing finds it as it would set it
    expect(openPrEffect.lookup(w.ctx, openPr(3))).toBeDefined();
  });

  test("the wall scans the body", () => {
    w.build({ "ok.txt": "ok\n" });
    writePrMd("mentions INTERNAL-ONLY\n");
    const [, fin] = crossDoor(w.ctx, openPr(1, { wall: ["INTERNAL-ONLY"] }));
    expect(fin.data).toMatchObject({ ok: false, result: { error: 'wall: "INTERNAL-ONLY" in PR body' } });
    expect(w.forge.list()).toHaveLength(0);
  });

  test("replay after a crash between the effect and the journal: one PR, door.finished from what is there (GOLDENS 5)", () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    const head = w.branchHead();
    expect(() => crossDoor(w.ctx, openPr(1), { afterEffect: crash })).toThrow("killed");
    const next = w.reopen();
    expect(kinds(next).at(-1)).toBe("door.requested");
    expect(unfinishedDoors(next.journal.entries).map((e) => e.data.key)).toEqual(["issue-1/pr/1"]);
    const [fin] = replayDoors(next);
    expect(fin!.data).toMatchObject({ key: "issue-1/pr/1", ok: true, replayed: true, versions: { head } });
    expect(fin!.data.result).toMatchObject({ summary: `PR #1 (draft) at ${tree}`, pr: 1 });
    expect(w.forge.list()).toHaveLength(1);
    expect(replayDoors(w.reopen())).toEqual([]);
  });

  test("a new commit at the tree already pushed is pushed: the lookup compares head commits, not trees (R1, GOLDENS 12)", () => {
    const t1 = w.build({ "ok.txt": "ok\n" });
    crossDoor(w.ctx, openPr(1));
    const c1 = w.branchHead();
    // a commit that brings the same tree back (as a conflict resolution undoing the base's change does)
    git(["commit", "-q", "--allow-empty", "-m", "same tree"], { cwd: w.worktree() });
    const c2 = w.branchHead();
    expect(c2).not.toBe(c1);
    expect(w.branchTree()).toBe(t1);
    const [, fin] = crossDoor(w.ctx, openPr(2));
    expect(fin.data).toMatchObject({ ok: true, replayed: false, versions: { head: c2 } });
    expect(fin.data.result).toEqual({ summary: `pushed ${t1} to PR #1`, pr: 1, tree: t1 });
    expect(w.remote.head("story/issue-1")).toBe(c2);
  });

  test("replay of a push to an existing PR is told apart from someone else's push", () => {
    w.build({ "ok.txt": "ok\n" });
    crossDoor(w.ctx, openPr(1));
    const t2 = w.build({ "c.txt": "c\n" }, "rework");
    expect(() => crossDoor(w.ctx, openPr(2), { afterEffect: crash })).toThrow();
    const [fin] = replayDoors(w.reopen());
    expect(fin!.data.result).toMatchObject({ summary: `pushed ${t2} to PR #1` });
    // someone else pushes the branch while door 3 is requested and unfinished: its replay finds the PR already there
    const t3 = w.build({ "d.txt": "d\n" }, "pushed by hand");
    w.ctx.journal.reload();
    w.ctx.journal.append("runtime", { kind: "door.requested", data: { door: "open-pr", goal: "pr", key: "issue-1/pr/3", params: {} } });
    git(["push", "-q", "origin", "story/issue-1"], { cwd: w.repo });
    const [other] = replayDoors(w.reopen());
    expect(other!.data).toMatchObject({ key: "issue-1/pr/3", ok: true, replayed: true, versions: { head: w.branchHead() } });
    expect(other!.data.result).toEqual({ summary: `PR #1 already at ${t3}`, pr: 1, tree: t3 });
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
  });

  test("scans, pushes and records one commit: a commit made after the head was read is neither pushed nor recorded", () => {
    w.build({ "ok.txt": "ok\n" });
    const c1 = w.branchHead();
    const t1 = w.branchTree();
    // a live builder commits between the effect reading the head and the push
    const t2 = w.build({ "notes.txt": "internal-only\n" }, "late commit");
    const out = openPrAt(w.ctx, openPr(1, { wall: ["internal-only"] }), c1);
    expect(out).toMatchObject({ ok: true, versions: { head: c1 }, result: { summary: `PR #1 (draft) at ${t1}` } });
    expect(w.remote.head("story/issue-1")).toBe(c1);
    expect(t2).not.toBe(t1);
    // the next crossing sees the remote behind the branch and scans the late commit: the wall holds
    const [, fin] = crossDoor(w.ctx, openPr(2, { wall: ["internal-only"] }));
    expect(fin.data).toMatchObject({ ok: false, result: { error: 'wall: "internal-only" in notes.txt' } });
    expect(w.remote.head("story/issue-1")).toBe(c1);
  });

  test("the wall runs when pushing to an existing PR", () => {
    w.build({ "ok.txt": "ok\n" });
    crossDoor(w.ctx, openPr(1, { wall: ["secret"] }));
    const c1 = w.branchHead();
    w.build({ "b.txt": "a Secret here\n" }, "rework");
    const [, fin] = crossDoor(w.ctx, openPr(2, { wall: ["secret"] }));
    expect(fin.data).toMatchObject({ ok: false, result: { error: 'wall: "secret" in b.txt' } });
    expect(w.remote.head("story/issue-1")).toBe(c1);
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1"]);
  });

  test("the wall names files git quotes by their real path, once", () => {
    w.build({ 'a"b.txt': "secret\n", "with space.txt": "secret\n" });
    const [, fin] = crossDoor(w.ctx, openPr(1, { wall: ["secret"] }));
    expect(fin.data.result).toMatchObject({ error: 'wall: "secret" in a"b.txt; wall: "secret" in with space.txt' });
  });

  test("content someone else pushed is scanned too: 'already at' only when it passes the wall", () => {
    w.build({ "ok.txt": "ok\n" });
    crossDoor(w.ctx, openPr(1, { wall: ["secret"] }));
    w.build({ "b.txt": "secret\n" }, "pushed by hand");
    git(["push", "-q", "origin", "story/issue-1"], { cwd: w.repo });
    const [, fin] = crossDoor(w.ctx, openPr(2, { wall: ["secret"] }));
    expect(fin.data).toMatchObject({ ok: false, result: { error: 'wall: "secret" in b.txt' } });
  });

  test("replay when the effect never happened does it now", () => {
    w.build({ "ok.txt": "ok\n" });
    w.ctx.journal.append("runtime", { kind: "door.requested", data: { door: "open-pr", goal: "pr", key: "issue-1/pr/1", params: {} } });
    const [fin] = replayDoors(w.reopen());
    expect(fin!.data).toMatchObject({ ok: true, replayed: true, versions: { head: w.branchHead() } });
    expect(w.forge.list()).toHaveLength(1);
  });

  test("the wall: a term in an added line fails the door before anything is pushed (§8.1)", () => {
    w.build({ "ok.txt": "ok\n", "notes.txt": "internal-only: do not ship\n" });
    const [, fin] = crossDoor(w.ctx, openPr(1, { wall: ["INTERNAL-ONLY", "secret"] }));
    expect(fin.data.ok).toBe(false);
    expect(fin.data.result).toEqual({ error: 'wall: "INTERNAL-ONLY" in notes.txt', hits: [{ term: "INTERNAL-ONLY", file: "notes.txt" }] });
    expect(fin.data.versions).toEqual({ head: w.branchHead() });
    expect(w.remote.head("story/issue-1")).toBeUndefined();
    expect(w.forge.list()).toEqual([]);
    // the builder removes it; the next attempt opens a clean PR
    git(["rm", "-q", "notes.txt"], { cwd: w.worktree() });
    git(["commit", "-q", "-m", "remove notes.txt"], { cwd: w.worktree() });
    const [, ok] = crossDoor(w.ctx, openPr(2, { wall: ["INTERNAL-ONLY"] }));
    expect(ok.data.ok).toBe(true);
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/2"]);
  });

  test("the wall scans paths and the PR title, once per term and file, but not removed lines", () => {
    w = (w.cleanup(), makeWorld({ title: "Add the Secret ok file", files: { "old.txt": "secret stuff\n" } }));
    w.build({ "secret/a.txt": "x\nsecret\n" });
    git(["rm", "-q", "old.txt"], { cwd: w.worktree() });
    git(["commit", "-q", "-m", "drop old"], { cwd: w.worktree() });
    const [, fin] = crossDoor(w.ctx, openPr(1, { wall: ["secret"] }));
    expect(fin.data.result).toMatchObject({ error: 'wall: "secret" in secret/a.txt; wall: "secret" in PR title' });
  });
});

describe("update-branch (SPEC §8)", () => {
  beforeEach(() => {
    w = makeWorld();
    w.build({ "ok.txt": "ok\n" });
    crossDoor(w.ctx, openPr(1));
  });

  test("already contains the base: ok, no change", () => {
    observe(w.ctx);
    const base = w.remote.head("main")!;
    const tree = w.branchTree();
    const [, fin] = crossDoor(w.ctx, updateBranch(1, base));
    expect(fin.data).toMatchObject({ ok: true, replayed: false, versions: { code: tree, base, tree } });
    expect(fin.data.result).toEqual({ summary: `already contains ${base}`, base, tree, merged: false });
  });

  test("already contains the base, by the effect (not the lookup): nothing is pushed", () => {
    observe(w.ctx);
    const base = w.remote.head("main")!;
    const pushed = w.remote.head("story/issue-1");
    // a builder commit open-pr never scanned: the lookup misses (the remote is behind), the effect must not push it
    const t2 = w.build({ "late.txt": "late\n" }, "late");
    const [, fin] = crossDoor(w.ctx, updateBranch(1, base));
    expect(fin.data).toMatchObject({ ok: true, versions: { tree: t2, base } });
    expect(fin.data.result).toEqual({ summary: `already contains ${base}`, base, tree: t2, merged: false });
    expect(w.remote.head("story/issue-1")).toBe(pushed);
  });

  test("a merge over commits the remote lacks fails without merging or pushing", () => {
    const pushed = w.remote.head("story/issue-1");
    w.build({ "late.txt": "late\n" }, "late");
    const head = w.branchHead();
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    observe(w.ctx);
    const [, fin] = crossDoor(w.ctx, updateBranch(2, c2));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "story/issue-1 has commits open-pr has not pushed" } });
    expect(w.branchHead()).toBe(head);
    expect(w.remote.head("story/issue-1")).toBe(pushed);
  });

  test("a clean merge: the branch gets the base, is pushed, and the new tree is in the versions", () => {
    const t1 = w.branchTree();
    const d1 = diffId(w.repo, "refs/remotes/origin/main", "refs/heads/story/issue-1");
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    observe(w.ctx);
    const [, fin] = crossDoor(w.ctx, updateBranch(2, c2));
    const t3 = w.branchTree();
    expect(t3).not.toBe(t1);
    expect(fin.data).toMatchObject({ ok: true, versions: { code: t3, base: c2, tree: t3 } });
    expect(fin.data.result).toEqual({ summary: `merged ${c2}, branch at ${t3}`, base: c2, tree: t3, merged: true });
    expect(w.remote.tree("story/issue-1")).toBe(t3);
    expect(w.remote.contains("refs/heads/story/issue-1", c2)).toBe(true);
    expect(diffId(w.repo, "refs/remotes/origin/main", "refs/heads/story/issue-1")).toBe(d1);
    expect(git(["show", "HEAD:other.txt"], { cwd: w.worktree() })).toBe("x");
  });

  test("a conflict: the merge is aborted and the door fails with the conflicted paths", () => {
    const head = w.branchHead();
    const t1 = w.branchTree();
    const c2 = w.remote.commitOnBase("main", { "ok.txt": "ko\n" }, "base edits ok.txt");
    observe(w.ctx);
    const req = updateBranch(2, c2);
    const [, fin] = crossDoor(w.ctx, req);
    expect(fin.data.ok).toBe(false);
    expect(fin.data.result).toEqual({ error: "merge conflict: ok.txt", conflicts: ["ok.txt"] });
    expect(fin.data.versions).toEqual(req.versions);
    expect(w.branchHead()).toBe(head);
    expect(w.branchTree()).toBe(t1);
    expect(gitRaw(["status", "--porcelain"], { cwd: w.worktree() }).stdout).toBe("");
    expect(existsSync(join(w.repo, ".git", "worktrees", "issue-1", "MERGE_HEAD"))).toBe(false);
  });

  test("replay after a crash between the merge and the journal", () => {
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    observe(w.ctx);
    expect(() => crossDoor(w.ctx, updateBranch(2, c2), { afterEffect: crash })).toThrow();
    const next = w.reopen();
    const t3 = w.branchTree();
    const [fin] = replayDoors(next);
    expect(fin!.data).toMatchObject({ key: "issue-1/up-to-date/2", ok: true, replayed: true, versions: { base: c2, tree: t3 } });
    expect(fin!.data.result).toMatchObject({ summary: `already contains ${c2}`, tree: t3 });
    // exactly one merge commit on the branch
    expect(git(["rev-list", "--merges", "--count", "refs/heads/story/issue-1"], { cwd: w.repo })).toBe("1");
  });
});

describe("mark-ready (SPEC §8)", () => {
  beforeEach(() => {
    w = makeWorld();
    w.build({ "ok.txt": "ok\n" });
  });
  const req = (n: number): DoorRequest => ({ door: "mark-ready", goal: "ready", key: `issue-1/ready/${n}`, params: {}, versions: {} });

  test("no PR: fails", () => {
    const [, fin] = crossDoor(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "no PR for issue-1" } });
  });

  test("marks the PR ready; replay after a crash finds it ready", () => {
    crossDoor(w.ctx, openPr(1));
    const [, fin] = crossDoor(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: true, result: { summary: "PR #1 ready", pr: 1 } });
    expect(w.forge.get(1).draft).toBe(false);
    w.forge.markReady(1);
    expect(() => crossDoor(w.ctx, req(2), { afterEffect: crash })).not.toThrow(); // already ready: a lookup, no effect
    w.ctx.journal.append("runtime", { kind: "door.requested", data: { door: "mark-ready", goal: "ready", key: "issue-1/ready/3", params: {} } });
    const [rep] = replayDoors(w.reopen());
    expect(rep!.data).toMatchObject({ key: "issue-1/ready/3", ok: true, replayed: true, result: { summary: "PR #1 ready" } });
  });

  test("a closed PR is not 'ready': the lookup misses and the effect fails", () => {
    crossDoor(w.ctx, openPr(1));
    w.forge.markReady(1);
    const f = w.forge.get(1);
    writeFileSync(w.ctx.paths.forgePr(1), JSON.stringify({ ...f, state: "closed" }));
    const [, fin] = crossDoor(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "PR #1 is closed" } });
  });

  test("a crash right after marking: replay records it without marking again", () => {
    crossDoor(w.ctx, openPr(1));
    expect(() => crossDoor(w.ctx, req(1), { afterEffect: crash })).toThrow();
    const [rep] = replayDoors(w.reopen());
    expect(rep!.data).toMatchObject({ ok: true, replayed: true });
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1", "issue-1/ready/1"]);
  });
});

describe("label (SPEC §8)", () => {
  beforeEach(() => {
    w = makeWorld({ policy: "triage", title: "Crash on start" });
  });
  const req = (n: number): DoorRequest => ({ door: "label", goal: "labelled", key: `issue-1/labelled/${n}`, params: {}, versions: { outcome: "accept" } });

  function recordOutcome(ctx: SubjectContext): void {
    ctx.journal.append("runtime", { kind: "run.planned", data: { run: "issue-1-r1", goal: "outcome", capability: "decider", reason: "due, never produced", rework: false } });
    ctx.journal.append("runtime", { kind: "run.started", data: { run: "issue-1-r1", capability: "decider", harness: "scripted", model: null, runner: "subject-folder", cwd: "/x", versions: {} } });
    ctx.journal.append("agent:issue-1-r1", { kind: "outcome.recorded", data: { outcome: "accept" }, note: "Reproducible crash; clear enough to plan." });
    ctx.journal.append("agent:issue-1-r1", { kind: "run.ended", data: { status: "ok" } });
    ctx.journal.append("runtime", { kind: "evidence", data: { goal: "outcome", ok: true, class: "attested", run: "issue-1-r1", versions: {}, product: { outcome: "accept" }, detail: {} } });
  }

  test("applies the outcome named in its versions, not a later one", () => {
    recordOutcome(w.ctx);
    w.ctx.journal.append("runtime", { kind: "run.planned", data: { run: "issue-1-r2", goal: "outcome", capability: "decider", reason: "due, never produced", rework: false } });
    w.ctx.journal.append("agent:issue-1-r2", { kind: "outcome.recorded", data: { outcome: "wont-fix" }, note: "Not a bug." });
    const [, fin] = crossDoor(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: true, result: { summary: "triage:accept, 1 comment" } });
    expect(w.tracker.get(1)).toMatchObject({ labels: ["triage:accept"], comments: ["Reproducible crash; clear enough to plan."] });
  });

  test("no outcome: fails", () => {
    const [, fin] = crossDoor(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "no outcome recorded" } });
  });

  test("adds triage:<outcome> and one comment with the note", () => {
    recordOutcome(w.ctx);
    const [, fin] = crossDoor(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: true, result: { summary: "triage:accept, 1 comment", label: "triage:accept", issue: 1 }, versions: { outcome: "accept" } });
    expect(w.tracker.get(1)).toMatchObject({ labels: ["triage:accept"], comments: ["Reproducible crash; clear enough to plan."] });
  });

  test("replay after a crash: the label is there, nothing is added twice", () => {
    recordOutcome(w.ctx);
    expect(() => crossDoor(w.ctx, req(1), { afterEffect: crash })).toThrow();
    const [rep] = replayDoors(w.reopen());
    expect(rep!.data).toMatchObject({ ok: true, replayed: true, result: { summary: "triage:accept, 1 comment" } });
    expect(w.tracker.get(1)).toMatchObject({ labels: ["triage:accept"], comments: ["Reproducible crash; clear enough to plan."] });
  });
});

describe("door.requested before, door.finished after", () => {
  beforeEach(() => (w = makeWorld()));
  test("the after-effect hook runs only after an effect that was done, not after a failure", () => {
    w.build({ "notes.txt": "secret\n" });
    const seen: string[] = [];
    const [, fin] = crossDoor(w.ctx, openPr(1, { wall: ["secret"] }), { afterEffect: (d) => seen.push(d) });
    expect(fin.data.ok).toBe(false);
    expect(seen).toEqual([]);
    crossDoor(w.ctx, { door: "open-pr", goal: "pr", key: "issue-1/pr/2", params: {}, versions: {} }, { afterEffect: (d) => seen.push(d) });
    expect(seen).toEqual(["open-pr"]);
  });
  test("an unknown door fails without an effect", () => {
    const [, fin] = crossDoor(w.ctx, { door: "teleport", goal: "pr", key: "issue-1/pr/1", params: {}, versions: {} });
    expect(fin.data).toMatchObject({ ok: false, result: { error: "unknown door teleport" } });
  });
  test("an effect that throws fails the door with its message (no branch to push)", () => {
    const [req, fin] = crossDoor(w.ctx, { ...openPr0(), versions: {} });
    expect(req.seq + 1).toBe(fin.seq);
    expect((fin as EntryOf<"door.finished">).data).toMatchObject({ ok: false, result: { error: "no branch story/issue-1" } });
  });
  const openPr0 = (): DoorRequest => ({ door: "open-pr", goal: "pr", key: "issue-1/pr/1", params: {}, versions: {} });
});

