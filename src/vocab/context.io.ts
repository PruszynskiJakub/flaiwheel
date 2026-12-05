/**
 * What the IO halves of vocabulary modules see, and the contracts they implement: the repo, the home, the repo's
 * config and its tracker, forge and remote adapters (src/adapters/), one subject and its journal; door effects and
 * sensors. Built by the runtime (src/runtime/repo.ts); the pure kernel never sees it. No vocab file imports
 * src/runtime: what both need lives here.
 */
import type { RepoAdapters } from "../adapters/registry.ts";
import { appendEntry, readJournal, type AppendInput } from "../journal/index.ts";
import { SENSOR } from "../kernel/index.ts";
import type { Author, Entry, Json, RepoFile, Versions } from "../schema/index.ts";
import type { Clock } from "../util/clock.ts";
import type { HomePaths } from "../util/fs.ts";
import { changedLines, changedPaths, diffId, gitRaw, revParse, treeOf } from "../util/git.ts";
import { branchExists, storyBranch } from "../util/worktree.ts";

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

export interface RepoContext extends RepoAdapters {
  /** The repo's main checkout (the one with `.flaiwheel/`). */
  repo: string;
  paths: HomePaths;
  config: RepoFile;
}

export interface SubjectContext extends RepoContext {
  subject: string;
  journal: SubjectJournal;
}

/** A door crossing as the kernel asked for it (`cross_door`), or as a `door.requested` replays it. */
export interface DoorRequest {
  door: string;
  goal: string;
  key: string;
  params: Record<string, Json>;
  /** The goal's versions before the effect. */
  versions: Versions;
}

/** What `door.finished` records. `result.summary` is the one-line receipt; a failure has `result.error`. */
export interface DoorOutcome {
  ok: boolean;
  result: { summary?: string; error?: string; [k: string]: Json | undefined };
  versions: Versions;
}

export interface DoorEffect {
  /** Whether the effect already happened (SPEC §8 replay): what is there, as an outcome; undefined if not. */
  lookup(ctx: SubjectContext, req: DoorRequest): DoorOutcome | undefined;
  /** Do it. Throwing fails the door with the message. */
  effect(ctx: SubjectContext, req: DoorRequest): DoorOutcome;
}

/** The value a sensor reports, written as an `observed` entry when it changed. */
export interface Observation {
  sensor: string;
  key: string;
  value: Json;
}

/** A sensor reads the world for one subject; undefined when there is nothing to observe yet (no PR, no branch). */
export type Sensor = (ctx: SubjectContext) => Observation | undefined;

/** The ref the base is read from: the remote-tracking ref when fetched, else the local base branch. */
export function baseRef(ctx: RepoContext): string {
  const tracking = ctx.remote.trackingRef(ctx.config.base);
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

/**
 * The kernel's `branch` sensor as of `commit` (default the story branch's head): diff id against the base (null
 * when empty), tree, head commit, changed paths, changed lines. A builder's evidence is for its head at its end.
 */
export function branchSensorAt(ctx: SubjectContext, commit?: string): Observation | undefined {
  const branch = storyBranch(ctx.subject);
  if (!branchExists(ctx.repo, branch)) return undefined;
  const head = commit ?? `refs/heads/${branch}`;
  const base = baseRef(ctx);
  return {
    sensor: SENSOR.branch,
    key: branch,
    value: {
      diff: diffId(ctx.repo, base, head),
      tree: treeOf(ctx.repo, head),
      head: revParse(ctx.repo, head),
      paths: changedPaths(ctx.repo, base, head),
      size: changedLines(ctx.repo, base, head),
    },
  };
}

export { storyBranch };
