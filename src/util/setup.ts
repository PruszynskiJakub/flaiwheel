/**
 * Setup (SPEC §3, ruling R19): repo.yaml's `setup:` command, `sh -c` from a tree's root, before anything runs in the
 * tree (a check's checkout, a run's copy or worktree). Its own time limit (10 minutes); its output goes to the fd it is
 * given. A setup fails on a nonzero exit, on its time limit, or when it leaves the tree changed: a path `git status`
 * shows after it that it didn't show before (a modified tracked file, an untracked file not ignored). Nothing is
 * reverted.
 */
import { writeSync } from "node:fs";
import { gitRaw } from "./git.ts";

export const SETUP_TIMEOUT_MS = 10 * 60_000;
/** How many changed paths a left-changes failure names. */
const SHOWN_PATHS = 5;

export interface SetupResult {
  ok: boolean;
  /** Why it failed, for a failure line: `exit 3`, `timed out after 600000 ms`, `left 2 changed paths`. */
  reason?: string;
}

/** The tree's `git status` lines (untracked files one by one; ignored ones not shown). */
function statusLines(dir: string): Set<string> {
  const r = gitRaw(["status", "--porcelain", "-z", "--untracked-files=all"], { cwd: dir });
  return new Set(r.stdout.split("\0").filter(Boolean));
}

/** Kill every process left in setup's process group. */
function killGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // the group is gone already
  }
}

/** Run `cmd` as setup in `dir`, its output to `fd` (left open). */
export function runSetup(o: { dir: string; cmd: string; env: Record<string, string>; fd: number; timeoutMs?: number }): SetupResult {
  const timeoutMs = o.timeoutMs ?? SETUP_TIMEOUT_MS;
  const before = statusLines(o.dir);
  const p = Bun.spawnSync(["sh", "-c", o.cmd], {
    cwd: o.dir,
    env: o.env,
    stdin: "ignore",
    stdout: o.fd,
    stderr: o.fd,
    timeout: timeoutMs,
    killSignal: "SIGKILL",
    detached: true,
  });
  killGroup(p.pid);
  const say = (line: string) => writeSync(o.fd, `${line}\n`);
  if (p.exitedDueToTimeout === true) {
    say(`setup timed out after ${timeoutMs} ms`);
    return { ok: false, reason: `timed out after ${timeoutMs} ms` };
  }
  if (p.exitCode !== 0) return { ok: false, reason: `exit ${p.exitCode ?? "by signal"}` };
  const left = [...statusLines(o.dir)].filter((l) => !before.has(l)).map((l) => l.slice(3));
  if (left.length > 0) {
    const shown = left.slice(0, SHOWN_PATHS).join(", ") + (left.length > SHOWN_PATHS ? ", …" : "");
    say(`setup left ${left.length} changed paths: ${shown}`);
    return { ok: false, reason: `left ${left.length} changed paths` };
  }
  return { ok: true };
}
