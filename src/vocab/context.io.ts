/**
 * What the IO halves of vocabulary modules see, and the contracts they implement: the home, the state, the home's
 * config and its tracker, forge and remote adapters (src/adapters/), one issue and its journal; action effects and the
 * reads of the world (`WorldReader`). Built by the runtime (src/runtime/repo.ts); the pure kernel never sees it. No vocab
 * file imports src/runtime: what both need lives here.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { RepoAdapters } from "../adapters/registry.ts";
import { appendEntry, readJournal, type AppendInput } from "../journal/index.ts";
import { issueNumber, type Author, type Entry, type FlatGraph, type Json, type RepoFile, type Versions } from "../schema/index.ts";
import type { Clock } from "../util/clock.ts";
import type { StatePaths } from "../util/fs.ts";
import { diffId, gitRaw, revParse, treeOf } from "../util/git.ts";
import { branchExists, storyBranch } from "../util/worktree.ts";
import { namedFiles, primaryOf } from "./delivered/index.ts";

/** One issue's journal as the runtime writes it: entries read once, then kept in step with each append. */
export class IssueJournal {
  private list: Entry[];
  constructor(
    readonly paths: StatePaths,
    readonly issue: string,
    readonly clock: Clock,
  ) {
    this.list = readJournal(paths, issue);
  }

  get entries(): readonly Entry[] {
    return this.list;
  }

  /** Append at the head this journal has seen (a JournalConflict means someone else wrote: re-read and decide again). */
  append(author: Author, input: AppendInput): Entry {
    const e = appendEntry({ paths: this.paths, issue: this.issue, author, input, expectedHead: this.list.length, clock: this.clock });
    this.list.push(e);
    return e;
  }

  reload(): void {
    this.list = readJournal(this.paths, this.issue);
  }
}

export interface RepoContext extends RepoAdapters {
  /** The home's main checkout (the one with `.flaiwheel/`). */
  repo: string;
  /** The state's paths (SPEC §13). */
  paths: StatePaths;
  config: RepoFile;
}

export interface IssueContext extends RepoContext {
  issue: string;
  journal: IssueJournal;
}

/** An action taken as the kernel asked for it (`take_action`), or as an `action.requested` replays it. */
export interface ActionRequest {
  action: string;
  goal: string;
  key: string;
  params: Record<string, Json>;
  /** The goal's versions before the effect. */
  versions: Versions;
}

/** What `action.finished` records. `result.summary` is the one-line receipt; a failure has `result.error`. */
export interface ActionResult {
  ok: boolean;
  result: { summary?: string; error?: string; [k: string]: Json | undefined };
  versions: Versions;
}

export interface ActionEffect {
  /** Whether the effect already happened (SPEC §8 replay): what is there, as a result; undefined if not. */
  lookup(ctx: IssueContext, req: ActionRequest): Promise<ActionResult | undefined>;
  /** Do it. Throwing fails the action with the message. */
  effect(ctx: IssueContext, req: ActionRequest): Promise<ActionResult>;
  /**
   * What takes the effect back, for an action whose pure half declares `undo` (SPEC §5, §7.4): its own lookup (the
   * effect is already taken back) and effect, run for a request whose key is an undo's (`<issue>/<goal>/undo-<n>`).
   */
  undo?: { lookup(ctx: IssueContext, req: ActionRequest): Promise<ActionResult | undefined>; effect(ctx: IssueContext, req: ActionRequest): Promise<ActionResult> };
}

/** The value read from the world, written as an `observed` entry (`{ name, key, value }`) when it changed. */
export interface Observation {
  name: string;
  key: string;
  value: Json;
}

/** Reads the world for one issue; undefined when there is nothing to observe yet (no PR, no branch). */
export type WorldReader = (ctx: IssueContext) => Observation | undefined;

/** The ref the base is read from: the remote-tracking ref when fetched, else the local base branch. */
export function baseRef(ctx: RepoContext): string {
  const tracking = ctx.remote.trackingRef(ctx.config.base);
  return refExists(ctx.repo, tracking) ? tracking : `refs/heads/${ctx.config.base}`;
}

function refExists(repo: string, ref: string): boolean {
  return gitRaw(["rev-parse", "--verify", "-q", `${ref}^{commit}`], { cwd: repo }).code === 0;
}

/** The tracker issue number: `issue.started.data.number`, else the number in the issue id. */
export function issueNumberOf(ctx: IssueContext): number {
  for (const e of ctx.journal.entries) if (e.kind === "issue.started") return e.data.number;
  return issueNumber(ctx.issue);
}

/** The pinned graph: the latest `policy.migrated` or `policy.swapped`, else `issue.started`'s; undefined before the issue started. */
export function pinnedGraph(entries: readonly Entry[]): FlatGraph | undefined {
  const pin = entries.findLast((e) => e.kind === "policy.migrated" || e.kind === "policy.swapped" || e.kind === "issue.started");
  return pin?.kind === "policy.migrated" || pin?.kind === "policy.swapped" || pin?.kind === "issue.started" ? pin.data.graph : undefined;
}

/** A delivered file an action reads: the run that wrote it, its path and its text. */
export interface DeliveredText {
  run: string;
  file: string;
  text: string;
}

/**
 * The text an action posts (SPEC §8: `open-pr`'s `pr.md`, `comment`'s `comment.md`): the first file of the file goal
 * its `redo-when:` names, at `<state>/runs/<run>/out/<file>`, of the run that vouched for that goal's ok evidence.
 * `versions` (the action's request): the evidence whose text hash is the one the action is keyed on; without a
 * match, the latest ok evidence. Undefined when the action names no such goal, or the file is gone.
 */
export function deliveredTextOn(ctx: IssueContext, actionGoal: string, versions: Versions = {}): DeliveredText | undefined {
  const graph = pinnedGraph(ctx.journal.entries);
  const goal = graph?.goals.find((g) => g.name === actionGoal);
  for (const t of goal?.redoWhen ?? []) {
    const target = graph!.goals.find((g) => g.name === t);
    const file = target?.kind === "ai" && primaryOf(target).key === "files" ? namedFiles(target)[0] : undefined;
    if (!target || file === undefined) continue;
    const oks = ctx.journal.entries.filter((e) => e.kind === "evidence" && e.data.goal === t && e.data.ok && e.data.run !== undefined);
    const keyed = versions[t];
    const ev = oks.findLast((e) => e.kind === "evidence" && keyed !== undefined && e.data.version.text === keyed) ?? oks.at(-1);
    const run = ev?.kind === "evidence" ? ev.data.run : undefined;
    if (run === undefined) return undefined;
    const path = join(ctx.paths.run(run).out, file);
    if (!existsSync(path)) return undefined;
    return { run, file: path, text: readFileSync(path, "utf8") };
  }
  return undefined;
}

/** The name of the branch's `observed` entries (the kernel reads the code's versions from it). */
export const BRANCH_OBSERVED = "branch";

/**
 * The branch as of `commit` (default the story branch's head): diff id against the base (null when empty), tree,
 * head commit. A `make: $code` run's evidence is for its head at its end.
 */
export function readBranchAt(ctx: IssueContext, commit?: string): Observation | undefined {
  const branch = storyBranch(ctx.issue);
  if (!branchExists(ctx.repo, branch)) return undefined;
  const head = commit ?? `refs/heads/${branch}`;
  const base = baseRef(ctx);
  return {
    name: BRANCH_OBSERVED,
    key: branch,
    value: {
      diff: diffId(ctx.repo, base, head),
      tree: treeOf(ctx.repo, head),
      head: revParse(ctx.repo, head),
    },
  };
}

export { storyBranch };
