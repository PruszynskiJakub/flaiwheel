import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { SubjectContext } from "../../src/runtime/context.ts";
import { crossDoor, replayDoors, unfinishedDoors } from "../../src/runtime/doors.ts";
import type { DoorRequest } from "../../src/runtime/effects.ts";
import { baseSensor, branchSensor, recordObservation } from "../../src/runtime/sensors.ts";
import type { EntryOf, Json } from "../../src/schema/index.ts";
import { diffId, git, gitRaw } from "../../src/util/git.ts";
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
  return { door: "open-pr", goal: "pr", key: `issue-1/pr/${n}`, params, versions: { tree: w.branchTree() } };
}

function updateBranch(n: number, base: string): DoorRequest {
  const tree = w.branchTree();
  return { door: "update-branch", goal: "up-to-date", key: `issue-1/up-to-date/${n}`, params: {}, versions: { code: tree, base, tree } };
}

function kinds(ctx: SubjectContext): string[] {
  return ctx.journal.entries.map((e) => e.kind);
}

describe("open-pr (SPEC §8)", () => {
  beforeEach(() => (w = makeWorld()));

  test("pushes the story branch and opens one draft PR; the receipt is the tree", () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    const [req, fin] = crossDoor(w.ctx, openPr(1));
    expect(req.kind).toBe("door.requested");
    expect(fin.data).toEqual({
      door: "open-pr",
      goal: "pr",
      key: "issue-1/pr/1",
      ok: true,
      result: { summary: `PR #1 (draft) at ${tree}`, pr: 1, tree, opened: true },
      replayed: false,
      versions: { tree },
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

  test("replay after a crash between the effect and the journal: one PR, door.finished from what is there (GOLDENS 5)", () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    expect(() => crossDoor(w.ctx, openPr(1), { afterEffect: crash })).toThrow("killed");
    const next = w.reopen();
    expect(kinds(next).at(-1)).toBe("door.requested");
    expect(unfinishedDoors(next.journal.entries).map((e) => e.data.key)).toEqual(["issue-1/pr/1"]);
    const [fin] = replayDoors(next);
    expect(fin!.data).toMatchObject({ key: "issue-1/pr/1", ok: true, replayed: true, versions: { tree } });
    expect(fin!.data.result).toMatchObject({ summary: `PR #1 (draft) at ${tree}`, pr: 1 });
    expect(w.forge.list()).toHaveLength(1);
    expect(replayDoors(w.reopen())).toEqual([]);
  });

  test("replay of a push to an existing PR is told apart from someone else's push", () => {
    w.build({ "ok.txt": "ok\n" });
    crossDoor(w.ctx, openPr(1));
    const t2 = w.build({ "c.txt": "c\n" }, "rework");
    expect(() => crossDoor(w.ctx, openPr(2), { afterEffect: crash })).toThrow();
    const [fin] = replayDoors(w.reopen());
    expect(fin!.data.result).toMatchObject({ summary: `pushed ${t2} to PR #1` });
  });

  test("replay when the effect never happened does it now", () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    w.ctx.journal.append("runtime", { kind: "door.requested", data: { door: "open-pr", goal: "pr", key: "issue-1/pr/1", params: {} } });
    const [fin] = replayDoors(w.reopen());
    expect(fin!.data).toMatchObject({ ok: true, replayed: true, versions: { tree } });
    expect(w.forge.list()).toHaveLength(1);
  });

  test("the wall: a term in an added line fails the door before anything is pushed (§8.1)", () => {
    const tree = w.build({ "ok.txt": "ok\n", "notes.txt": "internal-only: do not ship\n" });
    const [, fin] = crossDoor(w.ctx, openPr(1, { wall: ["INTERNAL-ONLY", "secret"] }));
    expect(fin.data.ok).toBe(false);
    expect(fin.data.result).toEqual({ error: 'wall: "INTERNAL-ONLY" in notes.txt', hits: [{ term: "INTERNAL-ONLY", file: "notes.txt" }] });
    expect(fin.data.versions).toEqual({ tree });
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
    ctx.journal.append("agent:issue-1-r1", { kind: "outcome.recorded", data: { outcome: "accept" }, note: "Reproducible crash; clear enough to plan." });
  }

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

