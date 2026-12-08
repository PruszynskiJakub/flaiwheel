/**
 * Cleanup on close through the CLI (SPEC §13, §12; rebuild-rulings R17): the tick that closes an issue merged removes
 * its worktree and story branch and prints nothing for it; an uncommitted file keeps them with one note on stderr
 * (once across ticks); a locked worktree is a note and the tick goes on. The journal is never written by cleanup.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git, gitRaw } from "../../src/util/git.ts";
import { CliWorld, HAPPY } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  w?.cleanup();
  w = undefined;
});

const worktree = (cw: CliWorld) => join(cw.state, "worktrees", "issue-1");
const branchThere = (cw: CliWorld) => gitRaw(["rev-parse", "--verify", "-q", "refs/heads/story/issue-1"], { cwd: cw.repo }).code === 0;

/** GOLDENS 1 up to the PR waiting to be merged (issue-1:34). */
function toMergeable(cw: CliWorld): void {
  cw.tick();
  cw.ok(["approve", "issue-1", "spec-approved"]);
  cw.tick();
  cw.tick();
  cw.tick();
  cw.ok(["approve", "issue-1", "ready-approved"]);
  cw.tick();
  expect(cw.kinds().at(-1)).toBe("waiting");
  expect(existsSync(worktree(cw))).toBe(true);
}

function tick(cw: CliWorld): { stdout: string; stderr: string } {
  const r = cw.run(["tick"]);
  if (r.code !== 0) throw new Error(`tick exited ${r.code}\n${r.stdout}${r.stderr}`);
  return { stdout: r.stdout, stderr: r.stderr };
}

const LONG = 60_000;

describe("cleanup on close (SPEC §13)", () => {
  test("merged: the closing tick removes the worktree and story/issue-1, printing only the journal's lines", () => {
    w = new CliWorld({ agents: HAPPY });
    const cw = w;
    toMergeable(cw);
    cw.ok(["world", "merge", "1"]);
    const r = tick(cw);
    expect(cw.named(r.stdout.trimEnd().split("\n"))).toEqual(["issue-1:35 world observed pr-merged #1 · merged", "issue-1:36 runtime issue.closed merged"]);
    expect(r.stderr).toBe("");
    expect(existsSync(worktree(cw))).toBe(false);
    expect(branchThere(cw)).toBe(false);
    expect(git(["worktree", "list"], { cwd: cw.repo }).split("\n")).toHaveLength(1);
    expect(tick(cw)).toEqual({ stdout: "nothing to do\n", stderr: "" });
    expect(cw.kinds()).toHaveLength(36);
  }, LONG);

  test("an uncommitted file keeps both with one note across ticks; removed once it is gone", () => {
    w = new CliWorld({ agents: HAPPY });
    const cw = w;
    toMergeable(cw);
    writeFileSync(join(worktree(cw), "notes.txt"), "mine\n");
    cw.ok(["world", "merge", "1"]);
    const first = tick(cw);
    expect(first.stderr).toBe("issue-1: uncommitted files in worktrees/issue-1 (notes.txt); worktrees/issue-1 and story/issue-1 kept\n");
    expect(tick(cw)).toEqual({ stdout: "nothing to do\n", stderr: "" });
    expect(existsSync(join(worktree(cw), "notes.txt"))).toBe(true);
    expect(branchThere(cw)).toBe(true);
    rmSync(join(worktree(cw), "notes.txt"));
    expect(tick(cw)).toEqual({ stdout: "nothing to do\n", stderr: "" });
    expect(existsSync(worktree(cw))).toBe(false);
    expect(branchThere(cw)).toBe(false);
  }, LONG);

  test("a locked worktree: a note, the tick goes on (exit 0, the close printed); removed once unlocked", () => {
    w = new CliWorld({ agents: HAPPY });
    const cw = w;
    toMergeable(cw);
    git(["worktree", "lock", worktree(cw)], { cwd: cw.repo });
    cw.ok(["world", "merge", "1"]);
    const r = tick(cw);
    expect(r.stdout).toContain("runtime issue.closed merged");
    expect(r.stderr).toMatch(/^issue-1: cleanup failed: git worktree remove .*locked.*; left for the next tick\n$/);
    expect(tick(cw).stderr).toBe("");
    expect(existsSync(worktree(cw))).toBe(true);
    git(["worktree", "unlock", worktree(cw)], { cwd: cw.repo });
    expect(tick(cw)).toEqual({ stdout: "nothing to do\n", stderr: "" });
    expect(existsSync(worktree(cw))).toBe(false);
    expect(branchThere(cw)).toBe(false);
  }, LONG);
});
