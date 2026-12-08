/** Git worktrees in the state (SPEC §13): the issue's worktree, and fresh detached checkouts for checks. */
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { ensureDir, removePath } from "./fs.ts";
import { git, GitError, gitRaw } from "./git.ts";

/** The story branch of an issue (SPEC §8, §10.1). */
export function storyBranch(issue: string): string {
  return `story/${issue}`;
}

export function branchExists(repo: string, branch: string): boolean {
  return gitRaw(["rev-parse", "--verify", "-q", `refs/heads/${branch}^{commit}`], { cwd: repo }).code === 0;
}

/**
 * The issue's worktree at `path` on `branch`: kept when it is there, else added (the branch is created
 * at `start` when it doesn't exist yet). Returns the path.
 */
export function ensureWorktree(repo: string, path: string, branch: string, start: string): string {
  if (existsSync(path) && gitRaw(["rev-parse", "--git-dir"], { cwd: path }).code === 0) return path;
  removePath(path);
  git(["worktree", "prune"], { cwd: repo });
  ensureDir(dirname(path));
  if (branchExists(repo, branch)) git(["worktree", "add", "-q", path, branch], { cwd: repo });
  else git(["worktree", "add", "-q", "-b", branch, path, start], { cwd: repo });
  return path;
}

/** Remove a worktree and its registration. */
export function dropWorktree(repo: string, path: string): void {
  removePath(path);
  git(["worktree", "prune"], { cwd: repo });
}

/**
 * Remove the worktree at `path` as git does (`git worktree remove`, never forced): git refuses a locked worktree and one
 * with uncommitted or untracked files, and the refusal is thrown as a GitError. A folder that is no worktree of `repo`
 * any more (its registration pruned) is left alone and thrown too; a path that is gone is fine.
 */
export function removeWorktree(repo: string, path: string): void {
  git(["worktree", "prune"], { cwd: repo });
  if (!existsSync(path)) return;
  git(["worktree", "remove", path], { cwd: repo });
}

/** The local branches under `prefix` (e.g. `story/`), as branch names. */
export function branchesUnder(repo: string, prefix: string): string[] {
  const out = git(["for-each-ref", "--format=%(refname)", `refs/heads/${prefix}`], { cwd: repo });
  return out.split("\n").filter((r) => r !== "").map((r) => r.slice("refs/heads/".length));
}

/** The worktrees of `repo` that have `branch` checked out (the main checkout included), by path. */
export function worktreesOn(repo: string, branch: string): string[] {
  const out = git(["worktree", "list", "--porcelain"], { cwd: repo });
  const paths: string[] = [];
  let path = "";
  for (const line of out.split("\n")) {
    if (line.startsWith("worktree ")) path = line.slice("worktree ".length);
    else if (line === `branch refs/heads/${branch}`) paths.push(path);
  }
  return paths;
}

/** Delete a local branch, only while its head is still `head` (git refuses the delete otherwise). */
export function deleteBranch(repo: string, branch: string, head: string): void {
  git(["update-ref", "-d", `refs/heads/${branch}`, head], { cwd: repo });
}

/** Git config that runs none of the home's hooks (its `.git/hooks` or a `core.hooksPath` of its own config). */
const NO_HOOKS = ["-c", "core.hooksPath=/dev/null"] as const;

/**
 * A fresh detached checkout of `commit` at `path`, removed after `body` returns or throws (SPEC §9). No hook of the
 * home runs (a `post-checkout` would otherwise run in the checkout before the check).
 */
export function withCheckout<T>(repo: string, path: string, commit: string, body: (dir: string) => T): T {
  dropWorktree(repo, path);
  ensureDir(dirname(path));
  git([...NO_HOOKS, "worktree", "add", "-q", "--detach", path, commit], { cwd: repo });
  try {
    return body(path);
  } finally {
    dropWorktree(repo, path);
  }
}

/**
 * The commit to check `tree` at (SPEC §9): the head of `ref` when its tree is `tree`, else the newest commit on `ref`
 * whose tree is `tree` (the branch moved on since it was asked); undefined when none is.
 */
export function commitWithTree(repo: string, ref: string, tree: string): string | undefined {
  const head = gitRaw(["rev-parse", `${ref}^{commit}`, `${ref}^{tree}`], { cwd: repo });
  if (head.code !== 0) return undefined;
  const [c, t] = head.stdout.trim().split("\n");
  if (t === tree && c) return c;
  const out = git(["log", "--format=%H %T", ref], { cwd: repo });
  for (const line of out.split("\n")) {
    const [c, t] = line.split(" ");
    if (t === tree && c) return c;
  }
  return undefined;
}

/** Uncommitted paths in a working tree, untracked included, ignored excluded. */
export function uncommittedFiles(dir: string): string[] {
  const args = ["status", "--porcelain", "-z", "--untracked-files=all"];
  const r = gitRaw(args, { cwd: dir });
  if (r.code !== 0) throw new GitError(args, r);
  const fields = r.stdout.split("\0");
  const files: string[] = [];
  for (let i = 0; i < fields.length; i++) {
    const rec = fields[i]!;
    if (rec.length < 4) continue;
    files.push(rec.slice(3));
    if (rec[0] === "R" || rec[0] === "C") i++; // a rename's source path follows
  }
  return files.sort();
}
