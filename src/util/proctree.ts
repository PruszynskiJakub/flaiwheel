/**
 * Process trees (NOTES.md, Live run 3): a claude run is its process and every process that descends from it. The
 * agent's Bash tool can start a process in a group or session of its own (`setsid`, a detached spawn), which a
 * `kill(-pgid)` misses; it is still a descendant while its parent lives. So a run is stopped as a tree: every
 * member is SIGSTOPped first (a stopped process can't fork or exit, so nobody is re-parented away mid-walk), the
 * walk repeated until it finds nothing new, then every member and the run's group are SIGKILLed.
 *
 * Not covered: a process already re-parented away (a double fork whose middle process exited) is no longer in the
 * tree; nothing short of tracking it by env or session finds it.
 */

export interface Proc {
  ppid: number;
  pgid: number;
  /** `ps`'s state letters; a zombie's begin with `Z`. */
  stat: string;
}

/** `ps -A -o pid=,ppid=,pgid=,stat=`: every process with its parent, group and state. Undefined when ps fails. */
export function processTable(): Map<number, Proc> | undefined {
  const p = Bun.spawnSync(["ps", "-A", "-o", "pid=,ppid=,pgid=,stat="], { stdin: "ignore", stdout: "pipe", stderr: "ignore" });
  if (p.exitCode !== 0) return undefined;
  const table = new Map<number, Proc>();
  for (const line of p.stdout.toString().split("\n")) {
    const [a, b, c, stat] = line.trim().split(/\s+/);
    const [pid, ppid, pgid] = [a, b, c].map(Number);
    if (Number.isInteger(pid) && Number.isInteger(ppid) && Number.isInteger(pgid)) table.set(pid!, { ppid: ppid!, pgid: pgid!, stat: stat ?? "" });
  }
  return table;
}

/** The root, its group's members and all their descendants that are not zombies. */
export function treeOf(root: number, table: Map<number, Proc>): Set<number> {
  const children = new Map<number, number[]>();
  for (const [pid, p] of table) {
    const list = children.get(p.ppid);
    if (list) list.push(pid);
    else children.set(p.ppid, [pid]);
  }
  const out = new Set<number>();
  const todo = [root];
  for (const [pid, p] of table) if (p.pgid === root) todo.push(pid);
  while (todo.length > 0) {
    const pid = todo.pop()!;
    if (pid <= 1 || out.has(pid)) continue;
    const p = table.get(pid);
    if (!p || p.stat.startsWith("Z")) continue;
    out.add(pid);
    for (const c of children.get(pid) ?? []) todo.push(c);
  }
  return out;
}

function signal(pid: number, sig: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, sig);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether a process group still has a member. */
export function groupAlive(pid: number): boolean {
  return signal(-pid, 0);
}

/** Whether the run's group, or any process descending from its root, is still there. */
export function treeAlive(root: number): boolean {
  if (root <= 1) return false;
  if (groupAlive(root)) return true;
  const table = processTable();
  if (!table) return signal(root, 0);
  return treeOf(root, table).size > 0;
}

/**
 * Stop and kill the tree of `root`. `self` (the `flaiwheel end` process, which descends from the run) is spared
 * the per-process signals; the group kill at the very end takes it with the rest when it is in the run's group.
 * Returns the pids signalled.
 */
export function killTree(root: number, self: number = process.pid): number[] {
  if (root <= 1) return []; // never 1: kill(-1) is every process the user has
  const seen = new Set<number>();
  for (let round = 0; round < 10; round++) {
    const table = processTable();
    if (!table) break;
    let fresh = 0;
    for (const pid of treeOf(root, table)) {
      if (seen.has(pid)) continue;
      seen.add(pid);
      fresh++;
      if (pid !== self) signal(pid, "SIGSTOP");
    }
    if (fresh === 0) break;
  }
  for (const pid of seen) if (pid !== self) signal(pid, "SIGKILL");
  signal(-root, "SIGKILL");
  return [...seen];
}
