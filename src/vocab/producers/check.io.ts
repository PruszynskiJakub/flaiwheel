/**
 * A check, IO half (SPEC §9): `sh -c <checks[name]>` in a fresh detached checkout of the commit with the tree,
 * never in an agent's worktree, with a time limit. The log goes to `logs/<run or subject>-<check>-<n>.log`,
 * capped at 64 KB (the tail is kept). Versions are keyed by the goal's `on:` targets (NOTES.md: `{ code: <tree> }`).
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { AppendInput } from "../../journal/index.ts";
import { formatDuration } from "../../kernel/index.ts";
import type { Json, Versions } from "../../schema/index.ts";
import { storyBranch, type SubjectContext } from "../../runtime/context.ts";
import { ensureDir } from "../../util/fs.ts";
import { commitWithTree, uncommittedFiles, withCheckout } from "../../util/worktree.ts";

export const CHECK_TIMEOUT_MS = 10 * 60_000;
export const LOG_CAP = 64 * 1024;
const TAIL_LINES = 20;

export interface CheckRequest {
  check: string;
  goal: string;
  /** The goal's `on:` targets; each is versioned at the tree. */
  on: readonly string[];
  tree: string;
  /** The commit to check out; default: the newest commit on the story branch with that tree. */
  commit?: string;
  /** Names the log: the asking run, else the subject. */
  logOwner: string;
  timeoutMs?: number;
  /** An agent's worktree: its uncommitted files are named in the reply, never checked (SPEC §9). */
  uncommittedIn?: string;
}

export interface CheckOutcome {
  ok: boolean;
  versions: Versions;
  detail: { summary: string; exit: number | null; tail: string; log: string; timedOut?: true };
  /** Uncommitted files of `uncommittedIn`, not checked. */
  uncommitted: string[];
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

/** The next free log path `logs/<owner>-<check>-<n>.log`. */
function nextLog(ctx: SubjectContext, owner: string, check: string): string {
  const dir = dirname(ctx.paths.log(owner, check, 1));
  const prefix = `${owner}-${check}-`;
  const taken = existsSync(dir)
    ? readdirSync(dir)
        .filter((f) => f.startsWith(prefix) && f.endsWith(".log"))
        .map((f) => Number(f.slice(prefix.length, -".log".length)))
        .filter((n) => Number.isInteger(n))
    : [];
  return ctx.paths.log(owner, check, Math.max(0, ...taken) + 1);
}

/** The env of a check: the runtime's, without the run's identity (a check is not an agent). */
function checkEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && k !== "FLAIWHEEL_RUN") env[k] = v;
  return env;
}

export function runCheck(ctx: SubjectContext, req: CheckRequest): CheckOutcome {
  const cmd = ctx.config.checks[req.check];
  if (cmd === undefined) throw new Error(`no check named ${req.check} in repo.yaml`);
  const versions: Versions = {};
  for (const t of req.on) versions[t] = req.tree;
  const uncommitted = req.uncommittedIn ? uncommittedFiles(req.uncommittedIn) : [];
  const log = nextLog(ctx, req.logOwner, req.check);
  ensureDir(dirname(log));

  const commit = req.commit ?? commitWithTree(ctx.repo, `refs/heads/${storyBranch(ctx.subject)}`, req.tree);
  if (commit === undefined) {
    writeFileSync(log, `no commit with tree ${req.tree} on ${storyBranch(ctx.subject)}\n`);
    return { ok: false, versions, uncommitted, detail: { summary: `${req.check}: no commit with tree ${req.tree}`, exit: null, tail: tailOf(log), log } };
  }

  const timeoutMs = req.timeoutMs ?? CHECK_TIMEOUT_MS;
  const r = withCheckout(ctx.repo, ctx.paths.checkout(ctx.subject, req.tree), commit, (dir) => {
    const fd = openSync(log, "w");
    try {
      return Bun.spawnSync(["sh", "-c", cmd], { cwd: dir, env: checkEnv(), stdin: "ignore", stdout: fd, stderr: fd, timeout: timeoutMs, killSignal: "SIGKILL" });
    } finally {
      closeSync(fd);
    }
  });
  const timedOut = r.exitedDueToTimeout === true;
  if (timedOut) writeFileSync(log, `\n[timed out after ${formatDuration(timeoutMs, true)}]\n`, { flag: "a" });
  capLog(log);
  const exit = timedOut ? null : r.exitCode;
  const ok = !timedOut && exit === 0;
  const summary = ok
    ? `${req.check} passed at ${req.tree}`
    : timedOut
      ? `${req.check} timed out after ${formatDuration(timeoutMs, true)}`
      : `${req.check} failed (exit ${exit})`;
  return { ok, versions, uncommitted, detail: { summary, exit, tail: tailOf(log), log, ...(timedOut ? { timedOut: true as const } : {}) } };
}

/** The `evidence` entry for a check (class `computed`, no product: the entry is the product). `run`: the asking run. */
export function checkEvidence(goal: string, out: CheckOutcome, run?: string): AppendInput {
  const detail: Record<string, Json> = { ...out.detail };
  return { kind: "evidence", data: { goal, ok: out.ok, class: "computed", versions: out.versions, product: {}, detail, ...(run ? { run } : {}) } };
}
