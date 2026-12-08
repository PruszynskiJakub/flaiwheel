/**
 * Cleanup on close (SPEC §13, rebuild-rulings R17), on real git: a merged issue's worktree and story branch go; an
 * uncommitted file, a branch with commits nowhere else, or a close without merging keeps them with one note (said
 * once across calls); a run still there waits; a refusal of git's (a locked worktree) is a note and nothing throws.
 * Not journaled: the journal is never written.
 */
import { afterEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanupClosed, cleanupIssue, keptPath } from "../../src/runtime/cleanup.ts";
import { git } from "../../src/util/git.ts";
import { branchExists, storyBranch } from "../../src/util/worktree.ts";
import { makeWorld, type World } from "../helpers/world.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let w: World;
afterEach(() => w.cleanup());

const BRANCH = storyBranch("issue-1");

function world(): World {
  w = makeWorld({ policy: "pr-delivery" });
  return w;
}

function close(reason: string): void {
  w.ctx.journal.append("runtime", { kind: "issue.closed", data: { reason } });
}

/** The story branch's head on the remote's base (a merge that kept the commits), the base fetched. */
function mergeIntoBase(): void {
  git(["push", "-q", "origin", `${w.branchHead()}:refs/heads/main`], { cwd: w.repo });
  git(["fetch", "-q", "origin"], { cwd: w.repo });
}

function collect(): { notes: string[]; note: (l: string) => void } {
  const notes: string[] = [];
  return { notes, note: (l) => notes.push(l) };
}

const gone = () => !existsSync(w.ctx.paths.worktree("issue-1")) && !branchExists(w.repo, BRANCH);

describe("cleanup on close (SPEC §13)", () => {
  test("merged: worktree removed and story branch deleted, nothing said, idempotent, journal untouched", () => {
    world();
    w.build({ "ok.txt": "ok\n" });
    mergeIntoBase();
    close("merged");
    const before = w.ctx.journal.entries.length;
    const { notes, note } = collect();
    expect(cleanupIssue(w.ctx, note)).toBe("removed");
    expect(gone()).toBe(true);
    expect(git(["worktree", "list", "--porcelain"], { cwd: w.repo })).not.toContain("worktrees/issue-1");
    expect(cleanupIssue(w.ctx, note)).toBe("clean");
    expect(notes).toEqual([]);
    expect(w.reopen().journal.entries.length).toBe(before);
  });

  test("merged by squash: the head is on the remote's branch (its tracking ref), not in the base: removed", () => {
    world();
    w.build({ "ok.txt": "ok\n" });
    git(["push", "-q", "origin", `${BRANCH}:${BRANCH}`], { cwd: w.repo });
    git(["fetch", "-q", "origin"], { cwd: w.repo });
    close("merged");
    const { notes, note } = collect();
    expect(cleanupIssue(w.ctx, note)).toBe("removed");
    expect(gone()).toBe(true);
    expect(notes).toEqual([]);
  });

  test("an uncommitted file keeps both, with one note across ticks; gone once it is committed and merged", () => {
    world();
    w.build({ "ok.txt": "ok\n" });
    mergeIntoBase();
    close("merged");
    writeFileSync(join(w.worktree(), "scratch.txt"), "mine\n");
    const { notes, note } = collect();
    expect(cleanupIssue(w.ctx, note)).toEqual({ kept: "issue-1: uncommitted files in worktrees/issue-1 (scratch.txt); worktrees/issue-1 and story/issue-1 kept" });
    expect(cleanupIssue(w.ctx, note)).toHaveProperty("kept");
    expect(notes).toHaveLength(1);
    expect(existsSync(join(w.worktree(), "scratch.txt"))).toBe(true);
    expect(branchExists(w.repo, BRANCH)).toBe(true);
    // the owner commits it and it lands: removed, the kept note forgotten
    w.build({});
    mergeIntoBase();
    expect(cleanupIssue(w.ctx, note)).toBe("removed");
    expect(existsSync(keptPath(w.ctx))).toBe(false);
    expect(notes).toHaveLength(1);
  });

  test("a branch with commits nowhere else (not in the base, not pushed) keeps both", () => {
    world();
    w.build({ "ok.txt": "ok\n" });
    mergeIntoBase();
    w.build({ "more.txt": "more\n" }, "later work");
    close("merged");
    const { notes, note } = collect();
    const out = cleanupIssue(w.ctx, note);
    expect(out).toHaveProperty("kept");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^issue-1: story\/issue-1 has commits nowhere else \([0-9a-f]{7} is not in origin\/main\); worktrees\/issue-1 and story\/issue-1 kept$/);
    expect(existsSync(w.ctx.paths.worktree("issue-1"))).toBe(true);
  });

  for (const reason of ["skipped", "abandoned"]) {
    test(`closed ${reason}, not merged: kept with one note`, () => {
      world();
      w.build({ "ok.txt": "ok\n" });
      close(reason);
      const { notes, note } = collect();
      cleanupIssue(w.ctx, note);
      cleanupIssue(w.ctx, note);
      expect(notes).toEqual([`issue-1: closed ${reason}, not merged; worktrees/issue-1 and story/issue-1 kept`]);
      expect(existsSync(w.ctx.paths.worktree("issue-1"))).toBe(true);
      expect(branchExists(w.repo, BRANCH)).toBe(true);
    });
  }

  test("a triage close (done: comment) with nothing left: clean, nothing said", () => {
    w = makeWorld({ policy: "triage" });
    close("comment");
    const { notes, note } = collect();
    expect(cleanupIssue(w.ctx, note)).toBe("clean");
    expect(notes).toEqual([]);
  });

  test("an open issue waits", () => {
    world();
    w.build({ "ok.txt": "ok\n" });
    const { notes, note } = collect();
    expect(cleanupIssue(w.ctx, note)).toBe("waits");
    expect(existsSync(w.ctx.paths.worktree("issue-1"))).toBe(true);
    expect(notes).toEqual([]);
  });

  test("a run whose process is still there waits, without a note; cleaned once it is gone", async () => {
    world();
    w.build({ "ok.txt": "ok\n" });
    mergeIntoBase();
    const run = "issue-1-r1";
    w.ctx.journal.append("runtime", { kind: "run.planned", data: { run, goal: "code", reason: "due, never produced", rework: false } });
    w.ctx.journal.append("runtime", {
      kind: "run.started",
      data: { run, goal: "code", executor: "coder", harness: "claude", model: null, workspace: "worktree", cwd: w.worktree(), versions: {} },
    });
    close("merged");
    const child = Bun.spawn(["sleep", "30"], { stdio: ["ignore", "ignore", "ignore"], detached: true });
    mkdirSync(w.ctx.paths.run(run).dir, { recursive: true });
    writeFileSync(w.ctx.paths.run(run).pid, `${child.pid}\n`);
    const { notes, note } = collect();
    try {
      expect(cleanupIssue(w.ctx, note)).toBe("waits");
      expect(existsSync(w.ctx.paths.worktree("issue-1"))).toBe(true);
    } finally {
      child.kill("SIGKILL");
      await child.exited;
    }
    expect(cleanupIssue(w.ctx, note)).toBe("removed");
    expect(notes).toEqual([]);
  });

  test("a locked worktree: git refuses, one note, nothing throws, the branch kept; removed once unlocked", () => {
    world();
    w.build({ "ok.txt": "ok\n" });
    mergeIntoBase();
    close("merged");
    git(["worktree", "lock", w.ctx.paths.worktree("issue-1")], { cwd: w.repo });
    const { notes, note } = collect();
    expect(cleanupIssue(w.ctx, note)).toHaveProperty("kept");
    expect(cleanupIssue(w.ctx, note)).toHaveProperty("kept");
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatch(/^issue-1: cleanup failed: git worktree remove .*locked.*; left for the next tick$/);
    expect(branchExists(w.repo, BRANCH)).toBe(true);
    git(["worktree", "unlock", w.ctx.paths.worktree("issue-1")], { cwd: w.repo });
    expect(cleanupIssue(w.ctx, note)).toBe("removed");
    expect(gone()).toBe(true);
  });

  test("cleanupClosed: only issues with something left are opened; one busy (no context) is skipped", () => {
    world();
    w.build({ "ok.txt": "ok\n" });
    mergeIntoBase();
    close("merged");
    const opened: string[] = [];
    const { notes, note } = collect();
    cleanupClosed(w.ctx, () => undefined, note);
    expect(existsSync(w.ctx.paths.worktree("issue-1"))).toBe(true);
    cleanupClosed(
      w.ctx,
      (issue) => {
        opened.push(issue);
        return w.reopen();
      },
      note,
    );
    expect(opened).toEqual(["issue-1"]);
    expect(gone()).toBe(true);
    opened.length = 0;
    cleanupClosed(w.ctx, (issue) => (opened.push(issue), w.reopen()), note);
    expect(opened).toEqual([]);
    expect(notes).toEqual([]);
  });
});
