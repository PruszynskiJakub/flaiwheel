/**
 * The repo's git remote as the runtime and the vocabulary's IO halves use it (SPEC §3 `remote:`): fetch into
 * remote-tracking refs, read a branch's head on the remote, push one exact commit (never forced), and the
 * world's commit on the base. repo.yaml names the remote and gives it no kind; v1 builds the local one.
 */
export interface Remote {
  /** The remote-tracking ref of a remote branch. */
  trackingRef(branch: string): string;
  /** Fetch one branch into its remote-tracking ref; its sha, or undefined when the remote has no such branch. */
  fetch(branch: string): string | undefined;
  /** Fetch the base; throws when the remote has no base branch. */
  fetchBase(base: string): string;
  /** The sha of a branch on the remote; undefined when it doesn't exist. */
  head(branch: string): string | undefined;
  /** Push one exact commit to a branch on the remote. Never forced: a non-fast-forward throws. */
  pushCommit(sha: string, branch: string): void;
  /** Whether `sha` is in the history of `ref` (both in the repo). */
  contains(ref: string, sha: string): boolean;
  /** The world's side: a commit on the remote's base that writes `files`; the new base sha. */
  commitOnBase(base: string, files: Record<string, string>, message: string): string;
}
