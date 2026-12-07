/**
 * The runtime's view of one home and its state: where they are, the home's config and policies, the clock.
 * The home is `FLAIWHEEL_REPO` when set, else the nearest folder up from the cwd with `.flaiwheel/repo.yaml`;
 * the state is `FLAIWHEEL_STATE`, else `~/.local/state/flaiwheel/<home-id>` (SPEC §13).
 */
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { repoAdapters } from "../adapters/registry.ts";
import { loadRepo } from "../config/read.ts";
import type { LoadResult } from "../loader/index.ts";
import type { RepoFile } from "../schema/index.ts";
import { knownIssuesIn } from "../adapters/journals.ts";
import { envClock, type Clock } from "../util/clock.ts";
import { repoPaths, resolveState, statePaths, type StatePaths } from "../util/fs.ts";
import { IssueJournal, type IssueContext, type RepoContext } from "./context.ts";

export type Env = Record<string, string | undefined>;

export interface Runtime extends RepoContext {
  env: Env;
  clock: Clock;
  load: LoadResult;
}

export class UsageError extends Error {}

export function findRepo(env: Env, cwd: string): string {
  if (env.FLAIWHEEL_REPO) return resolve(env.FLAIWHEEL_REPO);
  let dir = resolve(cwd);
  for (;;) {
    if (existsSync(repoPaths(dir).repoFile)) return dir;
    const up = dirname(dir);
    if (up === dir) throw new Error("no .flaiwheel/repo.yaml here or above (set FLAIWHEEL_REPO)");
    dir = up;
  }
}

/** The state's paths for the home the env and cwd name, without reading the home's config. */
export function statePathsFor(env: Env, cwd: string): StatePaths | undefined {
  try {
    return statePaths(resolveState(env, findRepo(env, cwd)));
  } catch {
    return undefined;
  }
}

export function openRuntime(env: Env, cwd: string): Runtime {
  const repo = findRepo(env, cwd);
  const load = loadRepo(repo);
  if (!load.repo) throw new Error(`.flaiwheel/repo.yaml is refused: ${load.refusals.map((r) => r.message).join("; ")}`);
  const config: RepoFile = load.repo;
  const paths = statePaths(resolveState(env, repo));
  return { repo, paths, config, ...repoAdapters({ repo, state: paths.root }, config), env, clock: envClock(env), load };
}

/** An issue's context: its journal, sharing the home's adapters. */
export function issueContext(rt: RepoContext & { clock: Clock }, issue: string): IssueContext {
  const journal = new IssueJournal(rt.paths, issue, rt.clock);
  return { repo: rt.repo, paths: rt.paths, config: rt.config, tracker: rt.tracker, forge: rt.forge, remote: rt.remote, issue, journal };
}

/** Every issue with a journal in the state, by issue number. */
export function knownIssues(paths: StatePaths): string[] {
  return knownIssuesIn(paths);
}

/** `src/cli.ts`, for the `flaiwheel` shim a run gets first on PATH. */
export const CLI_PATH = join(import.meta.dir, "..", "cli.ts");
