/**
 * Action effects over real git (SPEC §8, §8.1): each action's lookup and effect, called as taking it calls them
 * (`action.requested`, the lookup, else the effect, then `action.finished`), and replayed after a crash.
 */
import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Entry, EntryOf, Json } from "../../src/schema/index.ts";
import { diffId, git, gitRaw } from "../../src/util/git.ts";
import { IssueJournal, type ActionRequest, type ActionResult, type IssueContext } from "../../src/vocab/context.io.ts";
import { ACTION_EFFECTS } from "../../src/vocab/actions/index.io.ts";
import { openPrAt, openPrEffect } from "../../src/vocab/actions/open-pr.io.ts";
import { makeActionWorld, type ActionWorld } from "../helpers/git-repo.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let w: ActionWorld;
afterEach(() => w.cleanup());

const crash = () => {
  throw new Error("killed after the effect");
};

/** A fresh journal reader over the same files (as the next tick would see them). */
function reopen(): IssueContext {
  return { ...w.ctx, journal: new IssueJournal(w.ctx.paths, w.ctx.issue, w.ctx.journal.clock) };
}

function finish(ctx: IssueContext, req: ActionRequest, requested: Entry, out: ActionResult, replayed: boolean): EntryOf<"action.finished"> {
  const { action, goal, key } = req;
  return ctx.journal.append("runtime", {
    kind: "action.finished",
    cause: requested.seq,
    data: { action, goal, key, ok: out.ok, result: out.result as Json, replayed, versions: out.versions },
  }) as EntryOf<"action.finished">;
}

/** Taking an action as the runtime does it: requested, the lookup, else the effect (and the after-effect hook), finished. */
async function take(ctx: IssueContext, req: ActionRequest, o: { afterEffect?: () => void } = {}): Promise<[Entry, EntryOf<"action.finished">]> {
  const requested = ctx.journal.append("runtime", { kind: "action.requested", data: { action: req.action, goal: req.goal, key: req.key, params: req.params } });
  const fx = ACTION_EFFECTS[req.action]!;
  let out = await fx.lookup(ctx, req);
  if (!out) {
    try {
      out = await fx.effect(ctx, req);
    } catch (err) {
      out = { ok: false, result: { error: (err as Error).message }, versions: req.versions };
    }
    if (out.ok) o.afterEffect?.();
  }
  return [requested, finish(ctx, req, requested, out, false)];
}

/** Finish every `action.requested` without a `action.finished`: the lookup first, else the effect now. */
async function replay(ctx: IssueContext, versions: (key: string) => ActionRequest["versions"] = () => ({})): Promise<EntryOf<"action.finished">[]> {
  const done = new Set(ctx.journal.entries.filter((e) => e.kind === "action.finished").map((e) => (e as EntryOf<"action.finished">).data.key));
  const out: EntryOf<"action.finished">[] = [];
  for (const e of [...ctx.journal.entries]) {
    if (e.kind !== "action.requested" || done.has(e.data.key)) continue;
    const req: ActionRequest = { action: e.data.action, goal: e.data.goal, key: e.data.key, params: e.data.params, versions: versions(e.data.key) };
    const fx = ACTION_EFFECTS[req.action]!;
    const r = (await fx.lookup(ctx, req)) ?? (await fx.effect(ctx, req));
    out.push(finish(ctx, req, e, r, true));
  }
  return out;
}

function openPr(n: number, params: Record<string, Json> = {}): ActionRequest {
  return { action: "open-pr", goal: "pr", key: `issue-1/pr/${n}`, params, versions: {} };
}

function updateBranch(n: number, base: string): ActionRequest {
  const tree = w.branchTree();
  return { action: "update-branch", goal: "up-to-date", key: `issue-1/up-to-date/${n}`, params: {}, versions: { $main: base, $files: tree } };
}

let runs = 0;
/** story's description: a run delivers pr.md, the text the open-pr action reads as the PR body. */
function writePrMd(text: string): void {
  runs += 1;
  w.deliver("description", `issue-1-r${runs}`, "pr.md", text);
}

function kinds(ctx: IssueContext): string[] {
  return ctx.journal.entries.map((e) => e.kind);
}

describe("open-pr (SPEC §8)", () => {
  beforeEach(() => {
    w = makeActionWorld();
    runs = 0;
  });

  test("pushes the story branch and opens one draft PR; the receipt names the tree, the versions the head commit (R1)", async () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    const head = w.branchHead();
    const [req, fin] = await take(w.ctx, openPr(1));
    expect(req.kind).toBe("action.requested");
    expect(fin.data).toEqual({
      action: "open-pr",
      goal: "pr",
      key: "issue-1/pr/1",
      ok: true,
      result: { summary: `PR #1 (draft) at ${tree}`, pr: 1, tree, opened: true },
      replayed: false,
      versions: { $branch: head },
    });
    expect(fin.cause).toBe(req.seq);
    expect(w.remote.tree("story/issue-1")).toBe(tree);
    expect(w.forge.list().map((p) => [p.number, p.issue, p.branch, p.base, p.title, p.draft, p.state])).toEqual([
      [1, "issue-1", "story/issue-1", "main", "Add ok file", true, "open"],
    ]);
  });

  test("after a rework it only pushes; when the remote is already at the tree it says so", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(w.ctx, openPr(1));
    const t2 = w.build({ "ok.txt": "ok\n", "b.txt": "b\n" }, "rework");
    const [, again] = await take(w.ctx, openPr(2));
    expect(again.data.result).toEqual({ summary: `pushed ${t2} to PR #1`, pr: 1, tree: t2 });
    expect(w.remote.tree("story/issue-1")).toBe(t2);
    const [, same] = await take(w.ctx, openPr(3));
    expect(same.data.result).toEqual({ summary: `PR #1 already at ${t2}`, pr: 1, tree: t2 });
    expect(w.forge.list()).toHaveLength(1);
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
  });

  test("the body is pr.md, the description's text, then flaiwheel's footer; without pr.md, the footer alone", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(w.ctx, openPr(1));
    expect(w.forge.get(1).body).toBe("Closes #1.\n\nOpened by flaiwheel for issue-1.\n");
    writePrMd("## Summary\n\nAdds ok.txt.\n");
    w.build({ "ok.txt": "ok\n", "b.txt": "b\n" }, "rework");
    await take(w.ctx, openPr(2));
    expect(w.forge.get(1).body).toBe("## Summary\n\nAdds ok.txt.\n\n---\n\nCloses #1.\n\nOpened by flaiwheel for issue-1.\n");
  });

  test("the body is read from <state>/runs/<run>/out/pr.md of the run whose evidence the action is keyed on", async () => {
    w.build({ "ok.txt": "ok\n" });
    writePrMd("first body\n");
    const first = w.ctx.journal.entries.findLast((e) => e.kind === "evidence") as EntryOf<"evidence">;
    writePrMd("second body\n");
    // keyed on the first text's hash (the kernel's versions for the pr goal): that run's file, not the latest
    await take(w.ctx, { ...openPr(1), versions: { description: first.data.version.text! } });
    expect(w.forge.get(1).body.startsWith("first body\n\n---\n")).toBe(true);
    expect(existsSync(join(w.ctx.paths.run("issue-1-r1").out, "pr.md"))).toBe(true);
    // keyed on nothing it knows: the latest ok evidence's file
    await take(w.ctx, openPr(2));
    expect(w.forge.get(1).body.startsWith("second body\n\n---\n")).toBe(true);
  });

  test("a rewritten pr.md at the same head: the lookup misses, the effect sets the body without a new PR", async () => {
    w.build({ "ok.txt": "ok\n" });
    writePrMd("first\n");
    await take(w.ctx, openPr(1));
    writePrMd("second\n");
    expect(await openPrEffect.lookup(w.ctx, openPr(2))).toBeUndefined();
    const [, fin] = await take(w.ctx, openPr(2));
    expect(fin.data).toMatchObject({ ok: true, replayed: false });
    expect(w.forge.list()).toHaveLength(1);
    expect(w.forge.get(1).body.startsWith("second\n\n---\n")).toBe(true);
    // set: the next time it is taken finds it as it would set it
    expect(await openPrEffect.lookup(w.ctx, openPr(3))).toBeDefined();
  });

  test("forbid scans the body", async () => {
    w.build({ "ok.txt": "ok\n" });
    writePrMd("mentions INTERNAL-ONLY\n");
    const [, fin] = await take(w.ctx, openPr(1, { forbid: ["INTERNAL-ONLY"] }));
    expect(fin.data).toMatchObject({ ok: false, result: { error: 'forbidden word "INTERNAL-ONLY" in PR body' } });
    expect(w.forge.list()).toHaveLength(0);
  });

  test("replay after a crash between the effect and the journal: one PR, action.finished from what is there (GOLDENS 5)", async () => {
    const tree = w.build({ "ok.txt": "ok\n" });
    const head = w.branchHead();
    await expect(take(w.ctx, openPr(1), { afterEffect: crash })).rejects.toThrow("killed");
    const next = reopen();
    expect(kinds(next).at(-1)).toBe("action.requested");
    const [fin] = await replay(next);
    expect(fin!.data).toMatchObject({ key: "issue-1/pr/1", ok: true, replayed: true, versions: { $branch: head } });
    expect(fin!.data.result).toMatchObject({ summary: `PR #1 (draft) at ${tree}`, pr: 1 });
    expect(w.forge.list()).toHaveLength(1);
    expect(await replay(reopen())).toEqual([]);
  });

  test("a new commit at the tree already pushed is pushed: the lookup compares head commits, not trees (R1, GOLDENS 12)", async () => {
    const t1 = w.build({ "ok.txt": "ok\n" });
    await take(w.ctx, openPr(1));
    const c1 = w.branchHead();
    // a commit that brings the same tree back (as a conflict resolution undoing the base's change does)
    git(["commit", "-q", "--allow-empty", "-m", "same tree"], { cwd: w.worktree() });
    const c2 = w.branchHead();
    expect(c2).not.toBe(c1);
    expect(w.branchTree()).toBe(t1);
    const [, fin] = await take(w.ctx, openPr(2));
    expect(fin.data).toMatchObject({ ok: true, replayed: false, versions: { $branch: c2 } });
    expect(fin.data.result).toEqual({ summary: `pushed ${t1} to PR #1`, pr: 1, tree: t1 });
    expect(w.remote.head("story/issue-1")).toBe(c2);
  });

  test("replay of a push to an existing PR is told apart from someone else's push", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(w.ctx, openPr(1));
    const t2 = w.build({ "c.txt": "c\n" }, "rework");
    await expect(take(w.ctx, openPr(2), { afterEffect: crash })).rejects.toThrow();
    const [fin] = await replay(reopen());
    expect(fin!.data.result).toMatchObject({ summary: `pushed ${t2} to PR #1` });
    // someone else pushes the branch while action 3 is requested and unfinished: its replay finds the PR already there
    const t3 = w.build({ "d.txt": "d\n" }, "pushed by hand");
    w.ctx.journal.reload();
    w.ctx.journal.append("runtime", { kind: "action.requested", data: { action: "open-pr", goal: "pr", key: "issue-1/pr/3", params: {} } });
    git(["push", "-q", "origin", "story/issue-1"], { cwd: w.repo });
    const [other] = await replay(reopen());
    expect(other!.data).toMatchObject({ key: "issue-1/pr/3", ok: true, replayed: true, versions: { $branch: w.branchHead() } });
    expect(other!.data.result).toEqual({ summary: `PR #1 already at ${t3}`, pr: 1, tree: t3 });
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1", "issue-1/pr/2"]);
  });

  test("scans, pushes and records one commit: a commit made after the head was read is neither pushed nor recorded", async () => {
    w.build({ "ok.txt": "ok\n" });
    const c1 = w.branchHead();
    const t1 = w.branchTree();
    // a live run commits between the effect reading the head and the push
    const t2 = w.build({ "notes.txt": "internal-only\n" }, "late commit");
    const out = openPrAt(w.ctx, openPr(1, { forbid: ["internal-only"] }), c1);
    expect(out).toMatchObject({ ok: true, versions: { $branch: c1 }, result: { summary: `PR #1 (draft) at ${t1}` } });
    expect(w.remote.head("story/issue-1")).toBe(c1);
    expect(t2).not.toBe(t1);
    // the next time it is taken sees the remote behind the branch and scans the late commit: the scan holds
    const [, fin] = await take(w.ctx, openPr(2, { forbid: ["internal-only"] }));
    expect(fin.data).toMatchObject({ ok: false, result: { error: 'forbidden word "internal-only" in notes.txt' } });
    expect(w.remote.head("story/issue-1")).toBe(c1);
  });

  test("forbid runs when pushing to an existing PR", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(w.ctx, openPr(1, { forbid: ["secret"] }));
    const c1 = w.branchHead();
    w.build({ "b.txt": "a Secret here\n" }, "rework");
    const [, fin] = await take(w.ctx, openPr(2, { forbid: ["secret"] }));
    expect(fin.data).toMatchObject({ ok: false, result: { error: 'forbidden word "secret" in b.txt' } });
    expect(w.remote.head("story/issue-1")).toBe(c1);
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1"]);
  });

  test("forbid names files git quotes by their real path, once", async () => {
    w.build({ 'a"b.txt': "secret\n", "with space.txt": "secret\n" });
    const [, fin] = await take(w.ctx, openPr(1, { forbid: ["secret"] }));
    expect(fin.data.result).toMatchObject({ error: 'forbidden word "secret" in a"b.txt; forbidden word "secret" in with space.txt' });
  });

  test("content someone else pushed is scanned too: 'already at' only when it passes the forbid scan", async () => {
    w.build({ "ok.txt": "ok\n" });
    await take(w.ctx, openPr(1, { forbid: ["secret"] }));
    w.build({ "b.txt": "secret\n" }, "pushed by hand");
    git(["push", "-q", "origin", "story/issue-1"], { cwd: w.repo });
    const [, fin] = await take(w.ctx, openPr(2, { forbid: ["secret"] }));
    expect(fin.data).toMatchObject({ ok: false, result: { error: 'forbidden word "secret" in b.txt' } });
  });

  test("replay when the effect never happened does it now", async () => {
    w.build({ "ok.txt": "ok\n" });
    w.ctx.journal.append("runtime", { kind: "action.requested", data: { action: "open-pr", goal: "pr", key: "issue-1/pr/1", params: {} } });
    const [fin] = await replay(reopen());
    expect(fin!.data).toMatchObject({ ok: true, replayed: true, versions: { $branch: w.branchHead() } });
    expect(w.forge.list()).toHaveLength(1);
  });

  test("forbid: a term in an added line fails the action before anything is pushed (§8.1)", async () => {
    w.build({ "ok.txt": "ok\n", "notes.txt": "internal-only: do not ship\n" });
    const [, fin] = await take(w.ctx, openPr(1, { forbid: ["INTERNAL-ONLY", "secret"] }));
    expect(fin.data.ok).toBe(false);
    expect(fin.data.result).toEqual({ error: 'forbidden word "INTERNAL-ONLY" in notes.txt', hits: [{ term: "INTERNAL-ONLY", file: "notes.txt" }] });
    expect(fin.data.versions).toEqual({});
    expect(w.remote.head("story/issue-1")).toBeUndefined();
    expect(w.forge.list()).toEqual([]);
    // the coder removes it; the next attempt opens a clean PR
    git(["rm", "-q", "notes.txt"], { cwd: w.worktree() });
    git(["commit", "-q", "-m", "remove notes.txt"], { cwd: w.worktree() });
    const [, ok] = await take(w.ctx, openPr(2, { forbid: ["INTERNAL-ONLY"] }));
    expect(ok.data.ok).toBe(true);
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/2"]);
  });

  test("forbid scans paths and the PR title, once per term and file, but not removed lines", async () => {
    w = (w.cleanup(), makeActionWorld({ title: "Add the Secret ok file", files: { "old.txt": "secret stuff\n" } }));
    w.build({ "secret/a.txt": "x\nsecret\n" });
    git(["rm", "-q", "old.txt"], { cwd: w.worktree() });
    git(["commit", "-q", "-m", "drop old"], { cwd: w.worktree() });
    const [, fin] = await take(w.ctx, openPr(1, { forbid: ["secret"] }));
    expect(fin.data.result).toMatchObject({ error: 'forbidden word "secret" in secret/a.txt; forbidden word "secret" in PR title' });
  });
});

describe("update-branch (SPEC §8)", () => {
  beforeEach(async () => {
    w = makeActionWorld();
    w.build({ "ok.txt": "ok\n" });
    await take(w.ctx, openPr(1));
  });

  test("already contains the base: ok, no change", async () => {
    const base = w.remote.head("main")!;
    const tree = w.branchTree();
    const [, fin] = await take(w.ctx, updateBranch(1, base));
    expect(fin.data).toMatchObject({ ok: true, replayed: false, versions: { $main: base, $files: tree } });
    expect(fin.data.result).toEqual({ summary: `already contains ${base}`, base, tree, merged: false });
  });

  test("already contains the base, by the effect (not the lookup): nothing is pushed", async () => {
    const base = w.remote.head("main")!;
    const pushed = w.remote.head("story/issue-1");
    // a coder commit open-pr never scanned: the lookup misses (the remote is behind), the effect must not push it
    const t2 = w.build({ "late.txt": "late\n" }, "late");
    const [, fin] = await take(w.ctx, updateBranch(1, base));
    expect(fin.data).toMatchObject({ ok: true, versions: { $files: t2, $main: base } });
    expect(fin.data.result).toEqual({ summary: `already contains ${base}`, base, tree: t2, merged: false });
    expect(w.remote.head("story/issue-1")).toBe(pushed);
  });

  test("a merge over commits the remote lacks fails without merging or pushing", async () => {
    const pushed = w.remote.head("story/issue-1");
    w.build({ "late.txt": "late\n" }, "late");
    const head = w.branchHead();
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    const [, fin] = await take(w.ctx, updateBranch(2, c2));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "story/issue-1 has commits open-pr has not pushed" } });
    expect(w.branchHead()).toBe(head);
    expect(w.remote.head("story/issue-1")).toBe(pushed);
  });

  test("a clean merge: the branch gets the base, is pushed, and the new tree is in the versions", async () => {
    const t1 = w.branchTree();
    const d1 = diffId(w.repo, "refs/remotes/origin/main", "refs/heads/story/issue-1");
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    const [, fin] = await take(w.ctx, updateBranch(2, c2));
    const t3 = w.branchTree();
    expect(t3).not.toBe(t1);
    expect(fin.data).toMatchObject({ ok: true, versions: { $main: c2, $files: t3 } });
    expect(fin.data.result).toEqual({ summary: `merged ${c2}, branch at ${t3}`, base: c2, tree: t3, merged: true });
    expect(w.remote.tree("story/issue-1")).toBe(t3);
    expect(w.remote.contains("refs/heads/story/issue-1", c2)).toBe(true);
    expect(diffId(w.repo, "refs/remotes/origin/main", "refs/heads/story/issue-1")).toBe(d1);
    expect(git(["show", "HEAD:other.txt"], { cwd: w.worktree() })).toBe("x");
  });

  test("the merge commit is the owner's (git's user.name and user.email), not flaiwheel's (live run 7, finding 7)", async () => {
    git(["config", "user.name", "Ada Owner"], { cwd: w.repo });
    git(["config", "user.email", "ada@example.com"], { cwd: w.repo });
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    const [, fin] = await take(w.ctx, updateBranch(2, c2));
    expect(fin.data.ok).toBe(true);
    expect(git(["log", "-1", "--format=%an <%ae>|%cn <%ce>", "refs/heads/story/issue-1"], { cwd: w.repo })).toBe("Ada Owner <ada@example.com>|Ada Owner <ada@example.com>");
  });

  test("a conflict: the merge is aborted and the action fails with the conflicted paths", async () => {
    const head = w.branchHead();
    const t1 = w.branchTree();
    const c2 = w.remote.commitOnBase("main", { "ok.txt": "ko\n" }, "base edits ok.txt");
    const req = updateBranch(2, c2);
    const [, fin] = await take(w.ctx, req);
    expect(fin.data.ok).toBe(false);
    expect(fin.data.result).toEqual({ error: "merge conflict: ok.txt", conflicts: ["ok.txt"] });
    expect(fin.data.versions).toEqual(req.versions);
    expect(w.branchHead()).toBe(head);
    expect(w.branchTree()).toBe(t1);
    expect(gitRaw(["status", "--porcelain"], { cwd: w.worktree() }).stdout).toBe("");
    expect(existsSync(join(w.repo, ".git", "worktrees", "issue-1", "MERGE_HEAD"))).toBe(false);
  });

  test("replay after a crash between the merge and the journal", async () => {
    const c2 = w.remote.commitOnBase("main", { "other.txt": "x" }, "base moves");
    await expect(take(w.ctx, updateBranch(2, c2), { afterEffect: crash })).rejects.toThrow();
    const next = reopen();
    const t3 = w.branchTree();
    const [fin] = await replay(next);
    expect(fin!.data).toMatchObject({ key: "issue-1/up-to-date/2", ok: true, replayed: true, versions: { $main: c2, $files: t3 } });
    expect(fin!.data.result).toMatchObject({ summary: `already contains ${c2}`, tree: t3 });
    // exactly one merge commit on the branch
    expect(git(["rev-list", "--merges", "--count", "refs/heads/story/issue-1"], { cwd: w.repo })).toBe("1");
  });
});

describe("mark-ready (SPEC §8)", () => {
  beforeEach(() => {
    w = makeActionWorld();
    w.build({ "ok.txt": "ok\n" });
  });
  const req = (n: number): ActionRequest => ({ action: "mark-ready", goal: "ready", key: `issue-1/ready/${n}`, params: {}, versions: {} });

  test("no PR: fails", async () => {
    const [, fin] = await take(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "no PR for issue-1" } });
  });

  test("marks the PR ready; replay after a crash finds it ready", async () => {
    await take(w.ctx, openPr(1));
    const [, fin] = await take(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: true, result: { summary: "PR #1 ready", pr: 1 } });
    expect(w.forge.get(1).draft).toBe(false);
    w.forge.markReady(1);
    await take(w.ctx, req(2), { afterEffect: crash }); // already ready: a lookup, no effect
    w.ctx.journal.append("runtime", { kind: "action.requested", data: { action: "mark-ready", goal: "ready", key: "issue-1/ready/3", params: {} } });
    const [rep] = await replay(reopen());
    expect(rep!.data).toMatchObject({ key: "issue-1/ready/3", ok: true, replayed: true, result: { summary: "PR #1 ready" } });
  });

  test("a PR already ready is ok with no forge write: the lookup and the effect alike (ruling R14)", async () => {
    await take(w.ctx, openPr(1));
    await take(w.ctx, req(1));
    const before = w.forge.get(1);
    const [, fin] = await take(w.ctx, req(2)); // ready taken again after a clean base move
    expect(fin.data).toMatchObject({ ok: true, result: { summary: "PR #1 ready", pr: 1 } });
    // the effect checks first too: called directly on a ready PR, it writes nothing
    const out = await ACTION_EFFECTS["mark-ready"]!.effect(w.ctx, req(3));
    expect(out).toMatchObject({ ok: true, result: { summary: "PR #1 already ready", pr: 1 } });
    expect(w.forge.get(1)).toEqual(before);
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1", "issue-1/ready/1"]);
  });

  test("a closed PR is not 'ready': the lookup misses and the effect fails", async () => {
    await take(w.ctx, openPr(1));
    w.forge.markReady(1);
    const f = w.forge.get(1);
    writeFileSync(w.ctx.paths.forgePr(1), JSON.stringify({ ...f, state: "closed" }));
    const [, fin] = await take(w.ctx, req(1));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "PR #1 is closed" } });
  });

  const undo = (n: number): ActionRequest => ({ action: "mark-ready", goal: "ready", key: `issue-1/ready/undo-${n}`, params: {}, versions: {} });

  test("its undo returns the PR to draft; ready again after (SPEC §7.4, ruling R8)", async () => {
    await take(w.ctx, openPr(1));
    await take(w.ctx, req(1));
    const [, fin] = await take(w.ctx, undo(1));
    expect(fin.data).toMatchObject({ key: "issue-1/ready/undo-1", ok: true, result: { summary: "PR #1 back to draft", pr: 1 } });
    expect(w.forge.get(1)).toMatchObject({ draft: true, keys: ["issue-1/pr/1", "issue-1/ready/1", "issue-1/ready/undo-1"] });
    const [, again] = await take(w.ctx, req(2));
    expect(again.data).toMatchObject({ ok: true, result: { summary: "PR #1 ready" } });
    expect(w.forge.get(1).draft).toBe(false);
  });

  test("an undo's lookup finds the PR a draft: no effect; a crash after the undo is replayed without acting again", async () => {
    await take(w.ctx, openPr(1)); // a draft already
    await take(w.ctx, undo(1), { afterEffect: crash }); // the lookup, no effect
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1"]);
    await take(w.ctx, req(1));
    await expect(take(w.ctx, undo(2), { afterEffect: crash })).rejects.toThrow();
    expect(w.forge.get(1).draft).toBe(true);
    const [rep] = await replay(reopen());
    expect(rep!.data).toMatchObject({ key: "issue-1/ready/undo-2", ok: true, replayed: true, result: { summary: "PR #1 back to draft" } });
  });

  test("an undo of a merged PR fails", async () => {
    await take(w.ctx, openPr(1));
    await take(w.ctx, req(1));
    w.forge.merge(1);
    const [, fin] = await take(w.ctx, undo(1));
    expect(fin.data).toMatchObject({ ok: false, result: { error: "PR #1 is merged" } });
  });

  test("a crash right after marking: replay records it without marking again", async () => {
    await take(w.ctx, openPr(1));
    await expect(take(w.ctx, req(1), { afterEffect: crash })).rejects.toThrow();
    const [rep] = await replay(reopen());
    expect(rep!.data).toMatchObject({ ok: true, replayed: true });
    expect(w.forge.get(1).keys).toEqual(["issue-1/pr/1", "issue-1/ready/1"]);
  });
});

