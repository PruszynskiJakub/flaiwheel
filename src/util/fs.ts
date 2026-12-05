import { closeSync, fsyncSync, mkdirSync, openSync, renameSync, rmSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { RunId, SubjectId } from "../schema/common.ts";

/** Refuse an id that is not `issue-<n>` or `issue-<n>-<slice>` before it becomes part of a path (no `../` escapes the home). */
function subjectPart(subject: string): string {
  if (!SubjectId.safeParse(subject).success) throw new Error(`not a subject id: ${JSON.stringify(subject)}`);
  return subject;
}

function runPart(run: string): string {
  if (!RunId.safeParse(run).success) throw new Error(`not a run id: ${JSON.stringify(run)}`);
  return run;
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

/** `FLAIWHEEL_HOME`, default `~/.local/state/flaiwheel` (SPEC §13). */
export function resolveHome(env: Env = process.env): string {
  return env.FLAIWHEEL_HOME || join(env.HOME || homedir(), ".local", "state", "flaiwheel");
}

/** `~/.config/flaiwheel/crew.yaml`: the per-machine crew override (SPEC §3). */
export function userCrewPath(env: Env = process.env): string {
  return join(env.HOME || homedir(), ".config", "flaiwheel", "crew.yaml");
}

/** Paths inside the home (SPEC §13). */
export function homePaths(home: string) {
  return {
    home,
    journalsDir: join(home, "journals"),
    journal: (subject: string) => join(home, "journals", `${subjectPart(subject)}.jsonl`),
    lock: (subject: string) => join(home, "journals", `${subjectPart(subject)}.lock`),
    subjectDir: (subject: string) => join(home, "subjects", subjectPart(subject)),
    spec: (subject: string) => join(home, "subjects", subjectPart(subject), "spec.md"),
    worktree: (subject: string) => join(home, "worktrees", subjectPart(subject)),
    snapshot: (run: string) => join(home, "snapshots", runPart(run)),
    checkout: (subject: string, tree: string) => join(home, "checkouts", `${subjectPart(subject)}-${tree.slice(0, 7)}`),
    runDir: (run: string) => join(home, "runs", runPart(run)),
    brief: (run: string) => join(home, "runs", runPart(run), "brief.md"),
    cursor: (run: string) => join(home, "runs", runPart(run), "cursor"),
    pid: (run: string) => join(home, "runs", runPart(run), "pid"),
    handoff: (run: string) => join(home, "runs", runPart(run), "handoff.md"),
    /** The run's input files, written once at launch (SPEC §10.2, §13). */
    inputs: (run: string) => join(home, "runs", runPart(run), "inputs"),
    /** The run's skills as the Claude Code plugin `flaiwheel`, written once at launch (SPEC §10.6, §13). */
    plugin: (run: string) => join(home, "runs", runPart(run), "plugin"),
    /** The diff a judge reviews, an input file written by the launcher (the judge runs no git). */
    diff: (run: string) => join(home, "runs", runPart(run), "inputs", "diff.patch"),
    log: (owner: string, check: string, n: number) => join(home, "logs", `${owner}-${check}-${n}.log`),
    forgePr: (n: number) => join(home, "forge", "prs", `${n}.json`),
    waiting: join(home, "waiting.md"),
  };
}
export type HomePaths = ReturnType<typeof homePaths>;

/** Paths of a repo's own files (SPEC §3). */
export function repoPaths(repo: string) {
  const dir = join(repo, ".flaiwheel");
  return {
    repo,
    dir,
    repoFile: join(dir, "repo.yaml"),
    crewFile: join(dir, "crew.yaml"),
    teamFile: join(dir, "team.yaml"),
    policiesDir: join(dir, "policies"),
  };
}
export type RepoPaths = ReturnType<typeof repoPaths>;
