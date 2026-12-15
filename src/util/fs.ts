import { closeSync, existsSync, fsyncSync, mkdirSync, openSync, realpathSync, renameSync, rmSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { isIssueId, isRunId } from "../schema/common.ts";
import { sha256 } from "./hash.ts";

/** Refuse an id that is not `issue-<n>` before it becomes part of a path (no `../` escapes the state). */
function issuePart(issue: string): string {
  if (!isIssueId(issue)) throw new Error(`not an issue id: ${JSON.stringify(issue)}`);
  return issue;
}

/** Refuse an id that is not `<issue>-r<k>` before it becomes part of a path. */
function runPart(run: string): string {
  if (!isRunId(run)) throw new Error(`not a run id: ${JSON.stringify(run)}`);
  return run;
}

/** A log's owner is a run or an issue (SPEC §13 `logs/<run or issue>-<check>-<n>.log`). */
function runOrIssuePart(who: string): string {
  if (!isRunId(who) && !isIssueId(who)) throw new Error(`not a run or issue id: ${JSON.stringify(who)}`);
  return who;
}

function namePart(name: string): string {
  if (!/^[a-z][a-z0-9-]*$/.test(name)) throw new Error(`not a kebab name: ${JSON.stringify(name)}`);
  return name;
}

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

export function removePath(path: string): void {
  rmSync(path, { recursive: true, force: true });
}

/** Write via a temp file, fsync and rename, so readers never see a half-written file. */
export function writeFileAtomic(path: string, content: string): void {
  ensureDir(dirname(path));
  const tmp = `${path}.tmp-${process.pid}-${Math.random().toString(36).slice(2)}`;
  const fd = openSync(tmp, "w");
  try {
    writeSync(fd, content);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  renameSync(tmp, path);
}

type Env = Record<string, string | undefined>;

/**
 * The home's id (SPEC §13): its folder's name, sanitized to `[A-Za-z0-9._-]`, a `-`, and the first 8 hex digits of
 * the sha256 of its real path, so two homes with the same name never share a state folder.
 */
export function homeId(repo: string): string {
  const abs = resolve(repo);
  const real = existsSync(abs) ? realpathSync(abs) : abs;
  const name = basename(real).replace(/[^A-Za-z0-9._-]/g, "_") || "home";
  return `${name}-${sha256(real).slice(0, 8)}`;
}

/** The state folder of the home `repo` (SPEC §13): `FLAIWHEEL_STATE`, else `~/.local/state/flaiwheel/<home-id>`. */
export function resolveState(env: Env, repo: string): string {
  return env.FLAIWHEEL_STATE || join(env.HOME || homedir(), ".local", "state", "flaiwheel", homeId(repo));
}

/** One run's folder in the state (SPEC §13). */
export interface RunPaths {
  dir: string;
  brief: string;
  pid: string;
  /** `settings.json`: the harness's hook settings, hooks only. */
  settings: string;
  stopBlocks: string;
  /** `bin/`, put first on the run's PATH. */
  bin: string;
  /** `bin/flaiwheel`, the shim agent commands go through. */
  shim: string;
  /** The run's input files (SPEC §10.2), written once at launch. */
  inputs: string;
  /** `$FLAIWHEEL_OUT`: the run's delivered files (SPEC §10.1). */
  out: string;
  /** `setup.log`: the output of repo.yaml's `setup:` before the run (ruling R19). */
  setupLog: string;
  /** `tmp/`: the run's `TMPDIR`, `TMP` and `TEMP`, made at launch and kept after the run; nothing in flaiwheel reads it. */
  tmp: string;
}

/** Paths inside the state folder (SPEC §13). Every id is checked before it becomes part of a path. */
export interface StatePaths {
  root: string;
  journals: string;
  journal(issue: string): string;
  lock(issue: string): string;
  /** The per-issue tick lock: one tick at a time works on an issue. */
  tickLock(issue: string): string;
  worktree(issue: string): string;
  copy(run: string): string;
  /** `checkouts/<issue>-<tree7>/`; a longer tree id is cut to 7 characters. */
  checkout(issue: string, tree7: string): string;
  run(run: string): RunPaths;
  log(who: string, check: string, n: number): string;
  /**
   * `ci/<issue>/<pr>-<head12>-<name>.log`: a failed CI run's log, read once (`pr-ci-passed`, ruling C6). The name is
   * the forge's run name with every character outside `A-Za-z0-9._-` made `_`.
   */
  ciLog(issue: string, pr: number, head: string, name: string): string;
  /** `forge/prs/`, the local forge's folder. */
  forgePrs: string;
  forgePr(n: number): string;
  waiting: string;
}

export function statePaths(root: string): StatePaths {
  return {
    root,
    journals: join(root, "journals"),
    journal: (issue) => join(root, "journals", `${issuePart(issue)}.jsonl`),
    lock: (issue) => join(root, "journals", `${issuePart(issue)}.lock`),
    tickLock: (issue) => join(root, "journals", `${issuePart(issue)}.tick.lock`),
    worktree: (issue) => join(root, "worktrees", issuePart(issue)),
    copy: (run) => join(root, "copies", runPart(run)),
    checkout: (issue, tree7) => {
      if (!/^[0-9a-f]{7,}$/.test(tree7)) throw new Error(`not a tree id: ${JSON.stringify(tree7)}`);
      return join(root, "checkouts", `${issuePart(issue)}-${tree7.slice(0, 7)}`);
    },
    run: (run) => {
      const dir = join(root, "runs", runPart(run));
      return {
        dir,
        brief: join(dir, "brief.md"),
        pid: join(dir, "pid"),
        settings: join(dir, "settings.json"),
        stopBlocks: join(dir, "stop-blocks"),
        bin: join(dir, "bin"),
        shim: join(dir, "bin", "flaiwheel"),
        inputs: join(dir, "inputs"),
        out: join(dir, "out"),
        setupLog: join(dir, "setup.log"),
        tmp: join(dir, "tmp"),
      };
    },
    log: (who, check, n) => {
      if (!Number.isInteger(n) || n < 1) throw new Error(`not a log number: ${n}`);
      return join(root, "logs", `${runOrIssuePart(who)}-${namePart(check)}-${n}.log`);
    },
    ciLog: (issue, pr, head, name) => {
      if (!Number.isInteger(pr) || pr < 1) throw new Error(`not a PR number: ${pr}`);
      if (!/^[0-9a-f]{12,}$/.test(head)) throw new Error(`not a commit sha: ${JSON.stringify(head)}`);
      if (!name) throw new Error("a CI run needs a name");
      return join(root, "ci", issuePart(issue), `${pr}-${head.slice(0, 12)}-${name.replace(/[^A-Za-z0-9._-]/g, "_")}.log`);
    },
    forgePrs: join(root, "forge", "prs"),
    forgePr: (n) => {
      if (!Number.isInteger(n) || n < 1) throw new Error(`not a PR number: ${n}`);
      return join(root, "forge", "prs", `${n}.json`);
    },
    waiting: join(root, "waiting.md"),
  };
}

/** Paths of the home's own files (SPEC §3). */
export function repoPaths(repo: string) {
  const dir = join(repo, ".flaiwheel");
  return {
    repo,
    dir,
    repoFile: join(dir, "repo.yaml"),
    policiesDir: join(dir, "policies"),
  };
}
export type RepoPaths = ReturnType<typeof repoPaths>;
