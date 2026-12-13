/**
 * `flaiwheel init` (SPEC §11): in the home, writes `.flaiwheel/repo.yaml` (owner, tracker, executors) and an empty
 * `.flaiwheel/policies/`. Nothing else: the built-in policies stay in flaiwheel; a home changes one by copying it
 * (`flaiwheel policy copy`) into a home policy of the same name, which replaces it whole. The home's `.gitignore` gets no line: the state lives outside the repo (§13), so there is nothing of
 * flaiwheel's in the home to ignore. An existing `repo.yaml` is never overwritten: init refuses (exit 3), writing
 * nothing. The home is `FLAIWHEEL_REPO` when set, else the git toplevel of the cwd.
 *
 * `init --github <owner>/<name>` writes the github tracker and forge instead (ruling R10), with `owner` the GitHub
 * login `gh` is logged in as (`gh api user`): the github tracker lists the issues assigned to it (ruling R11).
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { makeGh } from "../adapters/gh.ts";
import { GithubRepo } from "../schema/index.ts";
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

/** The GitHub login `gh` is logged in as. Throws with gh's message when it is not. */
export function githubLogin(env: Env): string {
  const user = makeGh(env).json<{ login?: unknown }>(["api", "user"]);
  if (typeof user.login !== "string" || !user.login) throw new Error("gh api user gave no login");
  return user.login;
}

/** `repo.yaml` as init writes it: the local tracker, or with `github` the github tracker and forge. */
export function repoYaml(owner: string, github?: string): string {
  const where = github
    ? [`tracker: { kind: github, repo: ${github} }`, `forge: { kind: github, repo: ${github} }`]
    : ["tracker: { kind: local, dir: issues }"];
  return [
    `owner: ${JSON.stringify(owner)}`,
    ...where,
    "executors:",
    "  default: { harness: claude }",
    "# checks: the commands a `run:` goal runs; the built-in story and hotfix need `tests`, e.g.",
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

export interface InitOptions {
  /** `--github <owner>/<name>`: the github tracker and forge. */
  github?: string;
}

export function init(env: Env, cwd: string, options: InitOptions = {}): CommandResult {
  const { github } = options;
  if (github !== undefined && !GithubRepo.safeParse(github).success) return failed(`init: --github needs <owner>/<name>, not ${JSON.stringify(github)}`, 2);
  const home = homeOf(env, cwd);
  if (!home) return failed(`init: ${cwd} is not in a git repo (run it in the home, or set FLAIWHEEL_REPO)`);
  const p = repoPaths(home);
  const rel = (path: string) => relative(home, path);
  if (existsSync(p.repoFile)) return refused(`refused: ${rel(p.repoFile)} already exists; init writes nothing`);
  let owner: string | undefined;
  if (github !== undefined) {
    try {
      owner = githubLogin(env);
    } catch (err) {
      return failed(`init: no GitHub login (run \`gh auth login\`): ${err instanceof Error ? err.message : String(err)}`);
    }
  } else {
    owner = ownerName(env, home);
    if (!owner) return failed("init: no owner name: set git's user.name or $USER");
  }
  mkdirSync(p.policiesDir, { recursive: true });
  const keep = resolve(p.policiesDir, ".gitkeep");
  if (!existsSync(keep)) writeFileSync(keep, "");
  writeFileSync(p.repoFile, repoYaml(owner, github), { flag: "wx" });
  const where = github !== undefined ? `tracker and forge github ${github}` : "tracker local issues";
  return ok(`wrote ${rel(p.repoFile)} (owner ${owner}, ${where}, executors default: claude)`, `made ${rel(p.policiesDir)}/`);
}
