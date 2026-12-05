/**
 * The repo's git remote (SPEC §3 `remote: origin`), offline: a bare repo on disk named by the remote's URL.
 * flaiwheel pushes the story branch (never forced) and fetches the base. The world's side can commit on the base.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { ensureDir, removePath } from "../util/fs.ts";
import { git, gitRaw } from "../util/git.ts";
import type { Remote } from "./remote.ts";

export class LocalRemote implements Remote {
  constructor(
    /** The repo's main checkout (the one with `.flaiwheel/`). */
    readonly repo: string,
    /** The remote's name in that repo. */
    readonly name: string,
  ) {}

  /** The remote's URL (a path to a bare repo). */
  url(): string {
    return git(["remote", "get-url", this.name], { cwd: this.repo });
  }

  /** The remote-tracking ref of a remote branch: `refs/remotes/<remote>/<branch>`. */
  trackingRef(branch: string): string {
    return `refs/remotes/${this.name}/${branch}`;
  }

  /** Fetch one branch into its remote-tracking ref; returns its sha, or undefined when the remote has no such branch. */
  fetch(branch: string): string | undefined {
    if (this.head(branch) === undefined) return undefined;
    git(["fetch", "-q", "--no-tags", this.name, `+refs/heads/${branch}:${this.trackingRef(branch)}`], { cwd: this.repo });
    return git(["rev-parse", "--verify", `${this.trackingRef(branch)}^{commit}`], { cwd: this.repo });
  }

  /** Fetch the base (SPEC §8 update-branch, §12 observe); throws when the remote has no base branch. */
  fetchBase(base: string): string {
    const sha = this.fetch(base);
    if (sha === undefined) throw new Error(`the remote ${this.name} has no branch ${base}`);
    return sha;
  }

  /** The sha of a branch on the remote, read from the remote itself; undefined when it doesn't exist. */
  head(branch: string): string | undefined {
    const out = git(["ls-remote", this.name, `refs/heads/${branch}`], { cwd: this.repo });
    const sha = out.split(/\s+/)[0];
    return sha ? sha : undefined;
  }

  /** The tree of a branch on the remote (fetched first); undefined when it doesn't exist. */
  tree(branch: string): string | undefined {
    const sha = this.fetch(branch);
    return sha === undefined ? undefined : git(["rev-parse", "--verify", `${sha}^{tree}`], { cwd: this.repo });
  }

  /** Push a local branch to the same name on the remote. Never forced: a non-fast-forward throws. */
  push(branch: string): void {
    git(["push", "-q", this.name, `refs/heads/${branch}:refs/heads/${branch}`], { cwd: this.repo });
  }

  /**
   * Push one exact commit to a branch on the remote (never forced). Doors that checked a commit push that commit,
   * not the branch by name, so a commit made in between is never pushed unchecked.
   */
  pushCommit(sha: string, branch: string): void {
    git(["push", "-q", this.name, `${sha}:refs/heads/${branch}`], { cwd: this.repo });
  }

  /** Whether `sha` is in the history of `ref` (both in the repo). */
  contains(ref: string, sha: string): boolean {
    return gitRaw(["merge-base", "--is-ancestor", sha, ref], { cwd: this.repo }).code === 0;
  }

  /**
   * The world's side (`flaiwheel world push-base`): a commit on the remote's base that writes `files`,
   * made in a throwaway clone. Returns the new base sha.
   */
  commitOnBase(base: string, files: Record<string, string>, message: string): string {
    const url = this.url();
    const tmp = mkdtempSync(join(tmpdir(), "flaiwheel-world-"));
    try {
      git(["clone", "-q", "--branch", base, url, tmp], { cwd: this.repo });
      for (const [path, content] of Object.entries(files)) {
        ensureDir(dirname(join(tmp, path)));
        writeFileSync(join(tmp, path), content);
      }
      git(["add", "-A"], { cwd: tmp });
      git(["commit", "-q", "-m", message], { cwd: tmp });
      git(["push", "-q", "origin", `HEAD:refs/heads/${base}`], { cwd: tmp });
      return git(["rev-parse", "HEAD"], { cwd: tmp });
    } finally {
      removePath(tmp);
    }
  }
}
