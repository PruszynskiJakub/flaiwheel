/**
 * The runtime's view of one repo and one home: where they are, the repo's config and policies, the clock.
 * The repo is `FLAIWHEEL_REPO` when set, else the nearest folder up from the cwd with `.flaiwheel/repo.yaml`.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { loadRepo } from "../config/read.ts";
import type { LoadResult } from "../loader/index.ts";
import { compareSubjects, isSubjectId, type RepoFile } from "../schema/index.ts";
import { envClock, type Clock } from "../util/clock.ts";
import { homePaths, repoPaths, resolveHome, type HomePaths } from "../util/fs.ts";
import { SubjectJournal, type RepoContext, type SubjectContext } from "./context.ts";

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

export function openRuntime(env: Env, cwd: string): Runtime {
  const repo = findRepo(env, cwd);
  const load = loadRepo(repo, env);
  if (!load.repo) throw new Error(`.flaiwheel/repo.yaml is refused: ${load.refusals.map((r) => r.message).join("; ")}`);
  const config: RepoFile = load.repo;
  return { repo, paths: homePaths(resolveHome(env)), config, env, clock: envClock(env), load };
}

export function subjectContext(rt: RepoContext & { clock: Clock }, subject: string): SubjectContext {
  return { repo: rt.repo, paths: rt.paths, config: rt.config, subject, journal: new SubjectJournal(rt.paths, subject, rt.clock) };
}

/** Every subject with a journal in the home (children `issue-<n>-<slice>` too), in subject order. */
export function knownSubjects(paths: HomePaths): string[] {
  if (!existsSync(paths.journalsDir)) return [];
  return readdirSync(paths.journalsDir)
    .map((f) => (f.endsWith(".jsonl") ? f.slice(0, -".jsonl".length) : undefined))
    .filter((s): s is string => s !== undefined && isSubjectId(s))
    .sort(compareSubjects);
}

/** `src/cli.ts`, for the `flaiwheel` shim a run gets first on PATH. */
export const CLI_PATH = join(import.meta.dir, "..", "cli.ts");
