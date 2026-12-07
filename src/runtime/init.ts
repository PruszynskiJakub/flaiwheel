/**
 * `flaiwheel init` (SPEC §11): in the home, writes `.flaiwheel/repo.yaml` (owner, tracker, executors) and an empty
 * `.flaiwheel/policies/`. Nothing else: the built-in policies stay in flaiwheel, customised by a home policy of the
 * same name. The home's `.gitignore` gets no line: the state lives outside the repo (§13), so there is nothing of
 * flaiwheel's in the home to ignore. An existing `repo.yaml` is never overwritten: init refuses (exit 3), writing
 * nothing. The home is `FLAIWHEEL_REPO` when set, else the git toplevel of the cwd.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { gitRaw } from "../util/git.ts";
import { repoPaths } from "../util/fs.ts";
import { failed, ok, refused, type CommandResult } from "./owner.ts";

type Env = Record<string, string | undefined>;

/** The owner's name: git's `user.name` as the user configured it, else `$USER`. */
export function ownerName(env: Env, cwd: string): string | undefined {
  // util/git pins git to no global config; the owner's name is exactly what lives there
  const r = gitRaw(["config", "user.name"], { cwd, env: { GIT_CONFIG_GLOBAL: env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: env.GIT_CONFIG_NOSYSTEM, HOME: env.HOME } });
  const name = r.code === 0 ? r.stdout.trim() : "";
  return name || env.USER || undefined;
}

/** `repo.yaml` as init writes it. */
export function repoYaml(owner: string): string {
  return [
    `owner: ${JSON.stringify(owner)}`,
    "tracker: { kind: local, dir: issues }",
    "executors:",
    "  default: { harness: claude }",
    "# checks: the commands a `check:` goal runs; the built-in pr-delivery needs `tests`, e.g.",
    "# checks:",
    "#   tests: bun test",
    "",
  ].join("\n");
}

function homeOf(env: Env, cwd: string): string | undefined {
  if (env.FLAIWHEEL_REPO) return resolve(env.FLAIWHEEL_REPO);
  const r = gitRaw(["rev-parse", "--show-toplevel"], { cwd });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

export function init(env: Env, cwd: string): CommandResult {
  const home = homeOf(env, cwd);
  if (!home) return failed(`init: ${cwd} is not in a git repo (run it in the home, or set FLAIWHEEL_REPO)`);
  const p = repoPaths(home);
  const rel = (path: string) => relative(home, path);
  if (existsSync(p.repoFile)) return refused(`refused: ${rel(p.repoFile)} already exists; init writes nothing`);
  const owner = ownerName(env, home);
  if (!owner) return failed("init: no owner name: set git's user.name or $USER");
  mkdirSync(p.policiesDir, { recursive: true });
  const keep = resolve(p.policiesDir, ".gitkeep");
  if (!existsSync(keep)) writeFileSync(keep, "");
  writeFileSync(p.repoFile, repoYaml(owner), { flag: "wx" });
  return ok(`wrote ${rel(p.repoFile)} (owner ${owner}, tracker local issues, executors default: claude)`, `made ${rel(p.policiesDir)}/`);
}
