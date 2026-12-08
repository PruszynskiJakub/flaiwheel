/**
 * A check, IO half (SPEC §9): `sh -c <checks[name]>` in a fresh detached checkout of the commit at the branch head (with
 * the tree asked for; if the branch moved on, the newest commit with it), no hook of the home running, never in
 * a run's worktree or copy, with a time limit (10 minutes). The log goes to `logs/<run or issue>-<check>-<n>.log`,
 * capped at 64 KB (the tail is kept). Versions are keyed by the goal's `on:` targets, at the tree (`{ code: <tree> }`).
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { AppendInput } from "../journal/index.ts";
import type { Json, Versions } from "../schema/index.ts";
import { ensureDir } from "../util/fs.ts";
import { runSetup } from "../util/setup.ts";
import { commitWithTree, uncommittedFiles, withCheckout } from "../util/worktree.ts";
import { CHECK_ENV } from "./check.ts";
import { storyBranch, type IssueContext } from "./context.io.ts";

export const CHECK_TIMEOUT_MS = 10 * 60_000;
export const LOG_CAP = 64 * 1024;
const TAIL_LINES = 20;

/** The variables that tie a process to flaiwheel's state, a run or the home: a check runs with none of them. */
export const CHECK_DROPPED_ENV = [
  "FLAIWHEEL_STATE",
  "FLAIWHEEL_RUN",
  "FLAIWHEEL_ISSUE",
  "FLAIWHEEL_OUT",
  "FLAIWHEEL_BRIEF",
  "FLAIWHEEL_REPO",
] as const;

export interface CheckRequest {
  check: string;
  goal: string;
  /** The goal's `on:` targets; each is versioned at the tree. */
  on: readonly string[];
  tree: string;
  /** The commit to check out; default: the story branch head when its tree is `tree`, else the newest commit with it. */
  commit?: string;
  /** Names the log: the asking run, else the issue. */
  logOwner: string;
  timeoutMs?: number;
  /** repo.yaml's `setup:`'s own time limit (default 10 minutes, ruling R19). */
  setupTimeoutMs?: number;
  /** A run's worktree: its uncommitted files are named in the reply, never checked (SPEC §9). */
  uncommittedIn?: string;
}

export interface CheckResult {
  ok: boolean;
  versions: Versions;
  detail: { summary: string; exit: number | null; tail: string; log: string; timedOut?: true; setup?: false };
  /** Uncommitted files of `uncommittedIn`, not checked. */
  uncommitted: string[];
}

/** `10 m`, `2 s`, `300 ms`: the largest unit that divides it. */
function formatMs(ms: number): string {
  for (const [size, unit] of [[3_600_000, "h"], [60_000, "m"], [1000, "s"]] as const) {
    if (ms >= size && ms % size === 0) return `${ms / size} ${unit}`;
  }
  return `${ms} ms`;
}

/** Keep at most `cap` bytes of a log: its tail, behind a marker line. */
export function capLog(path: string, cap = LOG_CAP): void {
  const size = statSync(path).size;
  if (size <= cap) return;
  const data = readFileSync(path);
  const marker = Buffer.from(`[log truncated: first ${size - cap} bytes dropped]\n`);
  writeFileSync(path, Buffer.concat([marker, data.subarray(size - (cap - marker.length))]));
}

function tailOf(path: string): string {
  const lines = readFileSync(path, "utf8").replace(/\n$/, "").split("\n");
  return lines.slice(-TAIL_LINES).join("\n").slice(-2048);
}

/**
 * Claim the next free log `logs/<owner>-<check>-<n>.log`: created with O_EXCL, so two checks at once never share one.
 * Returns its path and an open fd.
 */
function claimLog(ctx: IssueContext, owner: string, check: string): { log: string; fd: number } {
  const dir = dirname(ctx.paths.log(owner, check, 1));
  ensureDir(dir);
  const prefix = `${owner}-${check}-`;
  const taken = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.startsWith(prefix) && f.endsWith(".log"))
        .map((f) => Number(f.slice(prefix.length, -".log".length)))
        .filter((n) => Number.isInteger(n))
    : [];
  for (let n = Math.max(0, ...taken) + 1; ; n++) {
    const log = ctx.paths.log(owner, check, n);
    try {
      return { log, fd: openSync(log, "wx") };
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
  }
}

/**
 * The env of a check. A check runs agent-written code, so it must never act as anyone: none of flaiwheel's state,
 * run or home variables, and `FLAIWHEEL_CHECK` set, which the CLI refuses for every command (src/runtime/authority.ts).
 * Without the marker, dropping the run would make its code the owner (SPEC §10.4). With `tmp`, `TMPDIR`, `TMP` and
 * `TEMP` are set to it, over the caller's.
 */
export function checkEnv(check: string, base: Record<string, string | undefined> = process.env, tmp?: string): Record<string, string> {
  const dropped = new Set<string>([...CHECK_DROPPED_ENV, "FLAIWHEEL_HOME"]);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(base)) if (v !== undefined && !dropped.has(k)) env[k] = v;
  env[CHECK_ENV] = check;
  if (tmp !== undefined) Object.assign(env, { TMPDIR: tmp, TMP: tmp, TEMP: tmp });
  return env;
}

/** Kill every process left in a check's process group (a timed-out test server, a background job). */
function killGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // the group is gone already
  }
}

export function runCheck(ctx: IssueContext, req: CheckRequest): CheckResult {
  const cmd = ctx.config.checks[req.check];
  if (cmd === undefined) throw new Error(`no check named ${req.check} in repo.yaml`);
  const versions: Versions = {};
  for (const t of req.on) versions[t] = req.tree;
  const uncommitted = req.uncommittedIn ? uncommittedFiles(req.uncommittedIn) : [];
  const { log, fd } = claimLog(ctx, req.logOwner, req.check);

  const branch = storyBranch(ctx.issue);
  const commit = req.commit ?? commitWithTree(ctx.repo, `refs/heads/${branch}`, req.tree);
  if (commit === undefined) {
    try {
      writeFileSync(fd, `no commit with tree ${req.tree} on ${branch}\n`);
    } finally {
      closeSync(fd);
    }
    return { ok: false, versions, uncommitted, detail: { summary: `${req.check}: no commit with tree ${req.tree}`, exit: null, tail: tailOf(log), log } };
  }

  const timeoutMs = req.timeoutMs ?? CHECK_TIMEOUT_MS;
  // `checkouts/<issue>-<tree7>/` holds one checkout per check, named after its log, so two checks of one tree at
  // once (a run and its subagent, two checks) never remove each other's checkout
  const container = ctx.paths.checkout(ctx.issue, req.tree.slice(0, 7));
  // the group leader's pid, written before the check's command starts: the CLI refuses owner commands from anything
  // inside a live check's group (src/runtime/confine.ts), whatever its env says
  const pidFile = join(container, `${basename(log, ".log")}.pid`);
  // the check's own TMPDIR, beside its checkout in the container, made before setup and removed with the checkout
  const tmp = join(container, `${basename(log, ".log")}.tmp`);
  const env = checkEnv(req.check, process.env, tmp);
  // repo.yaml's `setup:` first, in the same checkout, with the check's env and into the same log (ruling R19)
  let setupFailed: string | undefined;
  const r = withCheckout(ctx.repo, join(container, basename(log, ".log")), commit, (dir) => {
    try {
      ensureDir(tmp);
      if (ctx.config.setup !== undefined) {
        const s = runSetup({ dir, cmd: ctx.config.setup, env, fd, ...(req.setupTimeoutMs !== undefined ? { timeoutMs: req.setupTimeoutMs } : {}) });
        if (!s.ok) {
          setupFailed = `setup failed (${s.reason}); ${req.check} not run`;
          writeFileSync(fd, `${setupFailed}\n`);
          return undefined;
        }
      }
      // its own process group (detached), so the timeout and the cleanup kill grandchildren too
      const p = Bun.spawnSync(["sh", "-c", 'echo $$ > "$0" && exec sh -c "$1"', pidFile, cmd], {
        cwd: dir,
        env,
        stdin: "ignore",
        stdout: fd,
        stderr: fd,
        timeout: timeoutMs,
        killSignal: "SIGKILL",
        detached: true,
      });
      killGroup(p.pid);
      return p;
    } finally {
      closeSync(fd);
      rmSync(pidFile, { force: true });
      rmSync(tmp, { recursive: true, force: true });
    }
  });
  try {
    rmdirSync(container);
  } catch {
    // another check still uses it
  }
  if (r === undefined) {
    capLog(log);
    return { ok: false, versions, uncommitted, detail: { summary: setupFailed!, exit: null, tail: tailOf(log), log, setup: false } };
  }
  const timedOut = r.exitedDueToTimeout === true;
  if (timedOut) writeFileSync(log, `\n[timed out after ${formatMs(timeoutMs)}]\n`, { flag: "a" });
  capLog(log);
  const exit = timedOut ? null : r.exitCode;
  const ok = !timedOut && exit === 0;
  const summary = ok ? `${req.check} passed at ${req.tree}` : timedOut ? `${req.check} timed out after ${formatMs(timeoutMs)}` : `${req.check} failed (exit ${exit})`;
  return { ok, versions, uncommitted, detail: { summary, exit, tail: tailOf(log), log, ...(timedOut ? { timedOut: true as const } : {}) } };
}

/**
 * The `evidence` entry for a check (SPEC §6, §9): no version (the entry is the version) and no `data.run`; a check a
 * run asked for carries that run on the envelope (`run`), which `tick` prints as `asked by`.
 */
export function checkEvidence(goal: string, out: CheckResult, run?: string): AppendInput<"evidence"> {
  const detail: Record<string, Json> = { ...out.detail };
  return { kind: "evidence", data: { goal, ok: out.ok, versions: out.versions, version: {}, detail }, ...(run ? { run } : {}) };
}
