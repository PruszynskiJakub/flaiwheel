/** Git worktrees in the home (SPEC §13): the subject's worktree, and fresh detached checkouts for checks. */
import { existsSync } from "node:fs";
import { dirname } from "node:path";
import { ensureDir, removePath } from "./fs.ts";
import { git, GitError, gitRaw } from "./git.ts";

/** The story branch of a subject (SPEC §8). */
export function storyBranch(subject: string): string {
  return `story/${subject}`;
}

export function branchExists(repo: string, branch: string): boolean {
  return gitRaw(["rev-parse", "--verify", "-q", `refs/heads/${branch}^{commit}`], { cwd: repo }).code === 0;
}

/**
 * The subject's worktree at `path` on `branch`: kept when it is there, else added (the branch is created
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

/** A fresh detached checkout of `commit` at `path`, removed after `body` returns or throws (SPEC §9). */
export function withCheckout<T>(repo: string, path: string, commit: string, body: (dir: string) => T): T {
  dropWorktree(repo, path);
  ensureDir(dirname(path));
  git(["worktree", "add", "-q", "--detach", path, commit], { cwd: repo });
  try {
    return body(path);
  } finally {
    dropWorktree(repo, path);
  }
}

/** The newest commit on `ref` whose tree is `tree`; undefined when none is. */
export function commitWithTree(repo: string, ref: string, tree: string): string | undefined {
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
