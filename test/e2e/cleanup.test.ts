/**
 * Cleanup on close through the CLI (SPEC §13, §12; rebuild-rulings R17): the tick that closes an issue merged removes
 * its worktree and story branch and prints nothing for it; an uncommitted file keeps them with one note on stderr
 * (once across ticks); a locked worktree is a note and the tick goes on. The journal is never written by cleanup.
 * An issue whose file is gone closes withdrawn (rebuild-rulings R18): a live run stops with it, its worktree and
 * branch are kept with the note, and the file back never starts it again.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git, gitRaw } from "../../src/util/git.ts";
import { CLI, CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";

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
    expect(cw.named(r.stdout.trimEnd().split("\n"))).toEqual([
      "issue-1:35 world observed issue #1 (left the list)",
      "issue-1:36 world observed pr-merged #1 · merged",
      "issue-1:37 runtime issue.closed merged",
    ]);
    expect(r.stderr).toBe("");
    expect(existsSync(worktree(cw))).toBe(false);
    expect(branchThere(cw)).toBe(false);
    expect(git(["worktree", "list"], { cwd: cw.repo }).split("\n")).toHaveLength(1);
    expect(tick(cw)).toEqual({ stdout: "nothing to do\n", stderr: "" });
    expect(cw.kinds()).toHaveLength(37);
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

describe("withdrawn: the issue's file is gone (rebuild-rulings R18)", () => {
  const issueFile = (cw: CliWorld) => join(cw.repo, "issues", "1.json");

  test("the next tick closes withdrawn and prints it; worktree and branch kept with one note; the file back doesn't restart it", () => {
    w = new CliWorld({ agents: HAPPY });
    const cw = w;
    cw.tick();
    cw.ok(["approve", "issue-1", "spec-approved"]);
    cw.tick(); // code, in the worktree
    expect(existsSync(worktree(cw))).toBe(true);
    const n = cw.entries().length;
    const saved = readFileSync(issueFile(cw), "utf8");
    rmSync(issueFile(cw));
    const r = tick(cw);
    expect(r.stdout).toBe(`issue-1:${n + 1} world observed issue #1 (left the list)\nissue-1:${n + 2} runtime issue.closed withdrawn\n`);
    expect(r.stderr).toBe("issue-1: closed withdrawn, not merged; worktrees/issue-1 and story/issue-1 kept\n");
    expect(tick(cw)).toEqual({ stdout: "nothing to do\n", stderr: "" });
    expect(existsSync(worktree(cw))).toBe(true);
    expect(branchThere(cw)).toBe(true);
    expect(cw.waitingMd()).not.toContain("issue-1");

    writeFileSync(issueFile(cw), saved);
    expect(tick(cw)).toEqual({ stdout: "nothing to do\n", stderr: "" });
    expect(cw.entries()).toHaveLength(n + 2);
  }, LONG);

  test("a malformed file is not gone: nothing closes", () => {
    w = new CliWorld({ agents: HAPPY });
    const cw = w;
    cw.tick();
    const n = cw.entries().length;
    writeFileSync(issueFile(cw), "{ not json");
    expect(tick(cw).stdout).toBe("nothing to do\n");
    expect(cw.entries()).toHaveLength(n);
    expect(cw.waitingMd()).toContain("issue #1");
  }, LONG);

  test("a live run is stopped with the close: run.stopped closed, its process tree killed", async () => {
    // the marker is written after the script printed `$ …` to the tick: killing the tick before that print would break
    // its pipe and kill the script, a crash, which a loaded CI runner hit
    w = new CliWorld({ agents: { ...HAPPY, code: [[{ sh: 'touch "$HOME/sleeping"; sleep 60' }]] } });
    const cw = w;
    cw.tick();
    cw.ok(["approve", "issue-1", "spec-approved"]);
    // a tick killed mid-run leaves the run live, its process group still there
    const proc = Bun.spawn([process.execPath, CLI, "tick"], { cwd: cw.repo, env: cw.env(), stdout: "ignore", stderr: "ignore" });
    const pidFile = join(cw.state, "runs", "issue-1-r2", "pid");
    const sleeping = join(cw.root, "sleeping");
    for (let i = 0; i < 400 && !existsSync(sleeping); i++) await Bun.sleep(50);
    expect(existsSync(sleeping)).toBe(true);
    expect(cw.kinds().at(-1)).toBe("run.started");
    proc.kill("SIGKILL");
    await proc.exited;
    const pid = Number(readFileSync(pidFile, "utf8").trim());

    rmSync(issueFile(cw));
    const n = cw.entries().length;
    const r = tick(cw);
    expect(entryLines(r.stdout.trimEnd().split("\n"))).toEqual([
      `issue-1:${n + 1} world observed issue #1 (left the list)`,
      `issue-1:${n + 2} runtime run.stopped issue-1-r2 closed`,
      `issue-1:${n + 3} runtime issue.closed withdrawn`,
    ]);
    await Bun.sleep(100);
    let alive = true;
    try {
      process.kill(-pid, 0);
    } catch {
      alive = false;
    }
    expect(alive).toBe(false);
    // the note once the run's tree is gone: this tick or the next
    const next = tick(cw);
    expect(next.stdout).toBe("nothing to do\n");
    expect(r.stderr + next.stderr).toBe("issue-1: closed withdrawn, not merged; worktrees/issue-1 and story/issue-1 kept\n");
    expect(existsSync(worktree(cw))).toBe(true);
  }, LONG);
});
