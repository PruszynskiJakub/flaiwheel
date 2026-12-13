/**
 * The runtime's view of one home and its state: where they are, the home's config and policies, the clock.
 * The home is `FLAIWHEEL_REPO` when set (a run's shim sets it), else the git toplevel of the cwd (SPEC §2: the repo
 * `flaiwheel init` ran in); the state is `FLAIWHEEL_STATE`, else `~/.local/state/flaiwheel/<home-id>` (SPEC §13).
 */
import { join, resolve } from "node:path";
import { repoAdapters } from "../adapters/registry.ts";
import { loadRepo } from "../config/read.ts";
import type { LoadResult } from "../loader/index.ts";
import type { RepoFile } from "../schema/index.ts";
import { knownIssuesIn } from "../adapters/journals.ts";
import { envClock, type Clock } from "../util/clock.ts";
import { resolveState, statePaths, type StatePaths } from "../util/fs.ts";
import { gitRaw } from "../util/git.ts";
import { baseRef, IssueJournal, type IssueContext, type RepoContext } from "./context.ts";

export type Env = Record<string, string | undefined>;

export interface Runtime extends RepoContext {
  env: Env;
  clock: Clock;
  load: LoadResult;
}

export class UsageError extends Error {}

/** The home: `FLAIWHEEL_REPO`, else the git toplevel of `cwd`. */
export function findRepo(env: Env, cwd: string): string {
  if (env.FLAIWHEEL_REPO) return resolve(env.FLAIWHEEL_REPO);
  let top = "";
  try {
    const r = gitRaw(["rev-parse", "--show-toplevel"], { cwd: resolve(cwd) });
    if (r.code === 0) top = r.stdout.trim();
  } catch {
    // a cwd that is gone: no home
  }
  if (!top) throw new Error("not in a git repository: run flaiwheel in the home (or set FLAIWHEEL_REPO)");
  return top;
}

/** The state folder of `repo` (SPEC §13): `FLAIWHEEL_STATE`, else `~/.local/state/flaiwheel/<home-id>`. */
export function stateOf(env: Env, repo: string): string {
  return resolveState(env, repo);
}

/** The state's paths for the home the env and cwd name, without reading the home's config. */
export function statePathsFor(env: Env, cwd: string): StatePaths | undefined {
  try {
    return statePaths(stateOf(env, findRepo(env, cwd)));
  } catch {
    return undefined;
  }
}

export function openRuntime(env: Env, cwd: string): Runtime {
  const repo = findRepo(env, cwd);
  const load = loadRepo(repo);
  if (!load.repo) throw new Error(`.flaiwheel/repo.yaml is refused: ${load.refusals.map((r) => r.message).join("; ")}`);
  const config: RepoFile = load.repo;
  const paths = statePaths(stateOf(env, repo));
  return { repo, paths, config, ...repoAdapters({ repo, state: paths.root, env }, config), env, clock: envClock(env), load };
}

/** An issue's context: its journal, sharing the home's adapters. */
export function issueContext(rt: RepoContext & { clock: Clock }, issue: string): IssueContext {
  const journal = new IssueJournal(rt.paths, issue, rt.clock);
  return { repo: rt.repo, paths: rt.paths, config: rt.config, tracker: rt.tracker, forge: rt.forge, remote: rt.remote, issue, journal };
}

/**
 * The issue's base commit: the base sha last observed for it (an issue with a goal whose `redo-when:` has `$main`), else the base as
 * the home's clone has it (the remote-tracking ref when fetched, else the local branch).
 */
export function issueBase(ctx: IssueContext): string {
  const seen = ctx.journal.entries.findLast((e) => e.kind === "observed" && e.data.name === "base");
  if (seen?.kind === "observed" && typeof seen.data.value === "string") return seen.data.value;
  const r = gitRaw(["rev-parse", "--verify", "-q", `${baseRef(ctx)}^{commit}`], { cwd: ctx.repo });
  return r.code === 0 ? r.stdout.trim() : baseRef(ctx);
}

/** Every issue with a journal in the state, by issue number. */
export function knownIssues(paths: StatePaths): string[] {
  return knownIssuesIn(paths);
}

/** `src/cli.ts`, for the `flaiwheel` shim a run gets first on PATH. */
export const CLI_PATH = join(import.meta.dir, "..", "cli.ts");
