/**
 * The runtime's view of one repo and one home: where they are, the repo's config and policies, the clock.
 * The repo is `FLAIWHEEL_REPO` when set, else the nearest folder up from the cwd with `.flaiwheel/repo.yaml`.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { repoAdapters } from "../adapters/registry.ts";
import { loadRepo } from "../config/read.ts";
import type { LoadResult } from "../loader/index.ts";
import { pinnedGraph } from "../kernel/index.ts";
import { compareSubjects, isSubjectId, type Entry, type RepoFile } from "../schema/index.ts";
import { envClock, type Clock } from "../util/clock.ts";
import { homePaths, repoPaths, resolveHome, type HomePaths } from "../util/fs.ts";
import { TRIGGERS } from "../vocab/triggers/index.ts";
import type { TriggerModule } from "../vocab/types.ts";
import { relationOf, SubjectJournal, type RepoContext, type SubjectContext } from "./context.ts";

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
  const paths = homePaths(resolveHome(env));
  return { repo, paths, config, ...repoAdapters({ repo, home: paths.home }, config), env, clock: envClock(env), load };
}

/**
 * A subject's context. Its `config.base` is the subject's base, as the trigger of its pinned graph declares it
 * (fanout-goals §4.4): the repo's base for an issue, `story/<parent>` for a child. It shares the repo's adapters
 * (none of them reads the base).
 */
export function subjectContext(rt: RepoContext & { clock: Clock }, subject: string): SubjectContext {
  const journal = new SubjectJournal(rt.paths, subject, rt.clock);
  const base = subjectBase(rt.config, journal.entries);
  const config = base === rt.config.base ? rt.config : { ...rt.config, base };
  return { repo: rt.repo, paths: rt.paths, config, tracker: rt.tracker, forge: rt.forge, remote: rt.remote, subject, journal };
}

/** The trigger a subject started under (its pinned graph's `starts:`), its params, and its relation. */
export function subjectTrigger(entries: readonly Entry[]): { trigger: TriggerModule; params: Record<string, unknown>; relation: unknown } | undefined {
  const starts = pinnedGraph(entries)?.starts;
  const [name, params] = Object.entries(starts ?? {})[0] ?? [];
  const trigger = name !== undefined ? TRIGGERS[name] : undefined;
  if (!trigger || name === undefined) return undefined;
  return { trigger, params: (params ?? {}) as Record<string, unknown>, relation: relationOf(entries, name) };
}

/** The subject's base branch: what its trigger declares; the repo's base before it started or with no trigger. */
export function subjectBase(config: RepoFile, entries: readonly Entry[]): string {
  const t = subjectTrigger(entries);
  return t ? t.trigger.base(t.params, t.relation, config) : config.base;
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
