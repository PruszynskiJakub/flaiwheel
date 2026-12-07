/**
 * Where a run works (SPEC §10.1): the issue's worktree for a `commits: true` goal, else a copy.
 *
 * A copy is a new repository at `<state>/copies/<run>/`: `git init`, then the head commit (and the base commit)
 * fetched by sha from the home's clone into the copy's own refs, checked out detached. No remote, no alternates, no
 * hooks (`core.hooksPath` empty), no reflog, no path back to the home's clone. Its files are writable; nothing of it
 * comes back, and it is deleted after the run.
 */
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { ensureDir, removePath } from "../util/fs.ts";
import { git, gitRaw } from "../util/git.ts";
import { baseRef, storyBranch, type IssueContext } from "./context.ts";

/** The code's head: the story branch, or the base before it exists. */
export function codeHead(ctx: IssueContext): string {
  const branch = `refs/heads/${storyBranch(ctx.issue)}`;
  return gitRaw(["rev-parse", "--verify", "-q", `${branch}^{commit}`], { cwd: ctx.repo }).code === 0 ? branch : baseRef(ctx);
}

/** Make the run's copy at `commit` (and fetch `base` too, for a diff against it); returns its path. */
export function makeCopy(ctx: IssueContext, run: string, commit: string, base?: string): string {
  const dir = ctx.paths.copy(run);
  dropCopy(ctx, run);
  ensureDir(dirname(dir));
  const sha = git(["rev-parse", "--verify", `${commit}^{commit}`], { cwd: ctx.repo }).trim();
  const baseSha = base ? gitRaw(["rev-parse", "--verify", "-q", `${base}^{commit}`], { cwd: ctx.repo }).stdout.trim() : "";
  git(["init", "-q", dir], { cwd: ctx.repo });
  git(["config", "core.hooksPath", ""], { cwd: dir });
  git(["config", "core.logAllRefUpdates", "false"], { cwd: dir });
  git(["fetch", "-q", "--no-tags", ctx.repo, `${sha}:refs/flaiwheel/head`], { cwd: dir });
  if (baseSha && baseSha !== sha) git(["fetch", "-q", "--no-tags", ctx.repo, `${baseSha}:refs/flaiwheel/base`], { cwd: dir });
  git(["checkout", "-q", "--detach", sha], { cwd: dir });
  return dir;
}

/** Remove a run's copy, if it has one. */
export function dropCopy(ctx: IssueContext, run: string): void {
  const dir = ctx.paths.copy(run);
  if (existsSync(dir)) removePath(dir);
}
