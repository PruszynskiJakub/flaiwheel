/**
 * What the IO halves of vocabulary modules see: the repo, the home, the repo's config, one subject and its
 * journal. Built by the runtime; the pure kernel never sees it.
 */
import { LocalForge } from "../adapters/forge-local.ts";
import { LocalRemote } from "../adapters/remote-local.ts";
import { LocalTracker } from "../adapters/tracker-local.ts";
import { appendEntry, readJournal, type AppendInput } from "../journal/index.ts";
import type { Author, Entry, RepoFile } from "../schema/index.ts";
import type { Clock } from "../util/clock.ts";
import type { HomePaths } from "../util/fs.ts";
import { gitRaw } from "../util/git.ts";
import { storyBranch } from "../util/worktree.ts";

/** One subject's journal as the runtime writes it: entries read once, then kept in step with each append. */
export class SubjectJournal {
  private list: Entry[];
  constructor(
    readonly paths: HomePaths,
    readonly subject: string,
    readonly clock: Clock,
  ) {
    this.list = readJournal(paths, subject);
  }

  get entries(): readonly Entry[] {
    return this.list;
  }

  /** Append at the head this journal has seen (a JournalConflict means someone else wrote: re-read and decide again). */
  append(author: Author, input: AppendInput): Entry {
    const e = appendEntry({ paths: this.paths, subject: this.subject, author, input, expectedHead: this.list.length, clock: this.clock });
    this.list.push(e);
    return e;
  }

  reload(): void {
    this.list = readJournal(this.paths, this.subject);
  }
}

export interface RepoContext {
  /** The repo's main checkout (the one with `.flaiwheel/`). */
  repo: string;
  paths: HomePaths;
  config: RepoFile;
}

export interface SubjectContext extends RepoContext {
  subject: string;
  journal: SubjectJournal;
}

export function tracker(ctx: RepoContext): LocalTracker {
  return LocalTracker.of(ctx.repo, ctx.config.tracker);
}

export function forge(ctx: RepoContext): LocalForge {
  return new LocalForge(ctx.paths.home);
}

export function remote(ctx: RepoContext): LocalRemote {
  return new LocalRemote(ctx.repo, ctx.config.remote);
}

/** The ref the base is read from: the remote-tracking ref when fetched, else the local base branch. */
export function baseRef(ctx: RepoContext): string {
  const r = remote(ctx);
  const tracking = r.trackingRef(ctx.config.base);
  return refExists(ctx.repo, tracking) ? tracking : `refs/heads/${ctx.config.base}`;
}

function refExists(repo: string, ref: string): boolean {
  return gitRaw(["rev-parse", "--verify", "-q", `${ref}^{commit}`], { cwd: repo }).code === 0;
}

/**
 * The tracker issue a subject belongs to: `subject.started.data.issue` from its journal (a child subject
 * `issue-<n>-<slice>` shares its parent's issue). Before the subject started, the number in its id.
 */
export function subjectIssue(ctx: SubjectContext): number {
  for (const e of ctx.journal.entries) if (e.kind === "subject.started") return e.data.issue;
  return Number(/^issue-([0-9]+)/.exec(ctx.subject)?.[1]);
}

/**
 * The relation value a subject's first entry carries for `trigger`: `observed` with the trigger's name as sensor
 * (a child's `child-of` entry). Undefined for a subject started from a tracker issue.
 */
export function relationOf(entries: readonly Entry[], trigger: string): unknown {
  const first = entries[0];
  return first?.kind === "observed" && first.data.sensor === trigger ? first.data.value : undefined;
}

/** How a subject closed (`merged`, `landed`, `abandoned`, …); undefined while open. */
export function closedReason(entries: readonly Entry[]): string | undefined {
  const c = entries.findLast((e) => e.kind === "subject.closed");
  return c?.kind === "subject.closed" ? c.data.reason : undefined;
}

export { storyBranch };
