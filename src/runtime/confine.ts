/**
 * Is the caller inside a run or a check? SPEC §10.5 ties authority to `FLAIWHEEL_RUN`, but a process can drop
 * its env, so env alone can't keep an agent (or the code a check runs) from calling owner commands.
 *
 * A run is a process group led by the harness's child, its pid in `runs/<run>/pid`; a check is a process group
 * led by its `sh`, its pid in `checkouts/<subject>-<tree7>/<log name>.pid`. The caller is confined when it, or
 * any of its ancestors, is in a live one of those groups (same pgid) or is its leader. That holds after
 * `env -u …`, a `cd`, or a new process group of its own (the ancestor still leads back to the run); only a
 * process that re-parents itself away (a double fork into a new session) escapes it. NOTES.md, Spec questions.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { HomePaths } from "../util/fs.ts";

export interface ConfinedGroup {
  /** `run issue-1-r4`, `check issue-1-<tree7>/<log name>`. */
  what: string;
  pid: number;
}

function readPid(path: string): number | undefined {
  try {
    const n = Number(readFileSync(path, "utf8").trim());
    return Number.isInteger(n) && n > 1 ? n : undefined;
  } catch {
    return undefined;
  }
}

function groupAlive(pid: number): boolean {
  try {
    process.kill(-pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function dirs(path: string): string[] {
  if (!existsSync(path)) return [];
  try {
    return readdirSync(path);
  } catch {
    return [];
  }
}

/** Every run and check process group of the home that is alive now. */
export function liveGroups(paths: HomePaths): ConfinedGroup[] {
  const out: ConfinedGroup[] = [];
  const runs = join(paths.home, "runs");
  for (const run of dirs(runs)) {
    const pid = readPid(join(runs, run, "pid"));
    if (pid !== undefined && groupAlive(pid)) out.push({ what: `run ${run}`, pid });
  }
  const checkouts = join(paths.home, "checkouts");
  for (const c of dirs(checkouts)) {
    for (const f of dirs(join(checkouts, c))) {
      if (!f.endsWith(".pid")) continue;
      const pid = readPid(join(checkouts, c, f));
      if (pid !== undefined && groupAlive(pid)) out.push({ what: `check ${c}/${f.slice(0, -".pid".length)}`, pid });
    }
  }
  return out;
}

interface Proc {
  ppid: number;
  pgid: number;
}

/** `ps -A -o pid=,ppid=,pgid=`: every process with its parent and group. Undefined when ps fails. */
export function processTable(): Map<number, Proc> | undefined {
  const p = Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid=,pgid="], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  if (p.exitCode !== 0) return undefined;
  const table = new Map<number, Proc>();
  for (const line of p.stdout.toString().split("\n")) {
    const [pid, ppid, pgid] = line.trim().split(/\s+/).map(Number);
    if (pid !== undefined && ppid !== undefined && pgid !== undefined && Number.isInteger(pid) && Number.isInteger(ppid) && Number.isInteger(pgid)) {
      table.set(pid, { ppid, pgid });
    }
  }
  return table;
}

/**
 * The run or check the process `self` is inside, if any. Fails closed: when a run or check is live and the
 * process table can't be read, the caller counts as confined.
 */
export function confinedIn(paths: HomePaths, self: number = process.pid): string | undefined {
  const groups = liveGroups(paths);
  if (groups.length === 0) return undefined;
  const table = processTable();
  if (!table) return groups[0]!.what;
  const byPid = new Map(groups.map((g) => [g.pid, g.what]));
  const seen = new Set<number>();
  for (let pid = self; pid > 1 && !seen.has(pid); ) {
    seen.add(pid);
    const proc = table.get(pid);
    const hit = byPid.get(pid) ?? (proc ? byPid.get(proc.pgid) : undefined);
    if (hit) return hit;
    if (!proc) break;
    pid = proc.ppid;
  }
  return undefined;
}
