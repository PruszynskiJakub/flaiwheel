/**
 * The subject lock: one tick at a time works on a subject (settle, launch, its synchronous run).
 * `journals/<subject>.tick.lock`, created with O_EXCL, holding the owner's pid. Unlike the journal's append lock,
 * a tick can die holding it (a fault after a door's effect, exit 137), so a lock whose pid is gone is taken over.
 */
import { closeSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { withLock } from "../journal/lock.ts";
import { ensureDir, type HomePaths } from "../util/fs.ts";

export function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

function lockPath(paths: HomePaths, subject: string): string {
  return paths.lock(subject).replace(/\.lock$/, ".tick.lock");
}

function create(path: string): boolean {
  try {
    const fd = openSync(path, "wx");
    try {
      writeSync(fd, `${process.pid}\n`);
    } finally {
      closeSync(fd);
    }
    return true;
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    return false;
  }
}

function holder(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined; // released meanwhile
  }
}

function deadHolder(content: string | undefined): boolean {
  if (content === undefined) return false;
  const pid = Number(content.trim());
  return !(Number.isInteger(pid) && pid > 0 && pidAlive(pid));
}

/**
 * Take the lock; undefined when a live process holds it. Returns a release function on success.
 *
 * Taking over a dead holder's lock is a check-then-act, so it happens under the subject's journal lock (held for
 * microseconds by every append): the content is read again there, removed only if it is still the dead holder's,
 * and our own lock is created before the guard is let go. Two ticks taking over at once: the second one in reads
 * the first one's live pid and backs off.
 */
export function takeSubjectLock(paths: HomePaths, subject: string): (() => void) | undefined {
  const path = lockPath(paths, subject);
  ensureDir(dirname(path));
  const release = () => rmSync(path, { force: true });
  for (let attempt = 0; attempt < 3; attempt++) {
    if (create(path)) return release;
    const seen = holder(path);
    if (seen === undefined) continue;
    if (!deadHolder(seen)) return undefined;
    const took = withLock(paths.lock(subject), subject, () => {
      const now = holder(path);
      if (now !== undefined && now !== seen) return false; // someone took it over first
      if (now !== undefined) rmSync(path, { force: true }); // left behind by a tick that died
      return create(path);
    });
    if (took) return release;
  }
  return undefined;
}
