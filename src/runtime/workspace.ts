/**
 * Where a run works (SPEC §10.1): the issue's worktree for a `commits: true` goal, else a copy.
 *
 * - The worktree is `<state>/worktrees/<issue>` on branch `story/<issue>`, created at the base when the branch
 *   doesn't exist yet.
 * - A copy is a new repository at `<state>/copies/<run>/`: `git init`, then the head commit (and the base commit)
 *   fetched by sha from the home's clone into the copy's own refs (`refs/flaiwheel/head`, `refs/flaiwheel/base`),
 *   checked out detached. No remote, no alternates, no hooks (`core.hooksPath` empty), no reflog, no path back to the
 *   home's clone. Its files are writable; nothing of it comes back, and it is deleted after the run (the reconciler
 *   drops the copy of an ended run; a launch drops any left before it makes one).
 */
import { closeSync, existsSync, openSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { ensureDir, removePath } from "../util/fs.ts";
import { git, gitRaw } from "../util/git.ts";
import { runSetup } from "../util/setup.ts";
import { ensureWorktree } from "../util/worktree.ts";
import { capLog } from "../vocab/check.io.ts";
import { baseRef, storyBranch, type IssueContext } from "./context.ts";

/** The story branch's ref when it exists, else undefined. */
function branchRef(ctx: IssueContext): string | undefined {
  const branch = `refs/heads/${storyBranch(ctx.issue)}`;
  return gitRaw(["rev-parse", "--verify", "-q", `${branch}^{commit}`], { cwd: ctx.repo }).code === 0 ? branch : undefined;
}

/** The code's head: the story branch, or the base before it exists. */
export function codeHead(ctx: IssueContext): string {
  return branchRef(ctx) ?? baseRef(ctx);
}

/** The issue's worktree (SPEC §10.1), on `story/<issue>`; the branch starts at `base` when it doesn't exist yet. */
export function ensureIssueWorktree(ctx: IssueContext, base: string = baseRef(ctx)): string {
  return ensureWorktree(ctx.repo, ctx.paths.worktree(ctx.issue), storyBranch(ctx.issue), base);
}

function commitOf(repo: string, rev: string): string {
  return git(["rev-parse", "--verify", `${rev}^{commit}`], { cwd: repo }).trim();
}

/**
 * Make the run's copy (SPEC §10.1) at the story branch's head when it exists, else at `base`; the base commit is
 * fetched too, for a diff against it. Any copy left for the run is dropped first. Returns its path and the tree it
 * was taken at.
 */
export function makeCopy(ctx: IssueContext, run: string, base: string): { cwd: string; tree: string; commit: string } {
  const dir = ctx.paths.copy(run);
  dropCopy(ctx, run);
  ensureDir(dirname(dir));
  const sha = commitOf(ctx.repo, branchRef(ctx) ?? base);
  const baseSha = commitOf(ctx.repo, base);
  try {
    git(["init", "-q", "--template=", dir], { cwd: ctx.repo });
    git(["config", "core.hooksPath", ""], { cwd: dir });
    git(["config", "core.logAllRefUpdates", "false"], { cwd: dir });
    // by sha, from the home's clone path: no remote is configured; the base may not be a ref tip, so the
    // upload-pack the fetch starts (it inherits `-c` config) accepts any object it has
    const fetch = (commit: string, ref: string) =>
      git(["-c", "uploadpack.allowAnySHA1InWant=true", "fetch", "-q", "--no-tags", "--no-write-fetch-head", ctx.repo, `${commit}:${ref}`], { cwd: dir });
    fetch(sha, "refs/flaiwheel/head");
    if (baseSha !== sha) fetch(baseSha, "refs/flaiwheel/base");
    git(["checkout", "-q", "--detach", sha], { cwd: dir });
    git(["reflog", "expire", "--expire=now", "--all"], { cwd: dir });
    rmSync(join(dir, ".git", "logs"), { recursive: true, force: true });
    const tree = git(["rev-parse", `${sha}^{tree}`], { cwd: dir }).trim();
    return { cwd: dir, tree, commit: sha };
  } catch (err) {
    dropCopy(ctx, run);
    throw err;
  }
}

/** Remove a run's copy, if it has one. */
export function dropCopy(ctx: Pick<IssueContext, "paths">, run: string): void {
  const dir = ctx.paths.copy(run);
  if (existsSync(dir)) removePath(dir);
}

/**
 * repo.yaml's `setup:` in a run's workspace, before anything runs in it (ruling R19), with the run's env; its output
 * in `runs/<run>/setup.log`, capped at 64 KB (the tail is kept). Undefined when the home names no setup. A failure
 * doesn't stop the run: the launcher records it on `run.started` and the brief says it.
 */
export function setupTree(
  ctx: IssueContext,
  run: string,
  cwd: string,
  env: Record<string, string>,
  timeoutMs?: number,
): { ok: boolean; log: string; reason?: string } | undefined {
  const cmd = ctx.config.setup;
  if (cmd === undefined) return undefined;
  const log = ctx.paths.run(run).setupLog;
  ensureDir(dirname(log));
  const fd = openSync(log, "w");
  let r;
  try {
    r = runSetup({ dir: cwd, cmd, env, fd, ...(timeoutMs !== undefined ? { timeoutMs } : {}) });
  } finally {
    closeSync(fd);
  }
  capLog(log);
  return { ok: r.ok, log, ...(r.reason !== undefined ? { reason: r.reason } : {}) };
}
