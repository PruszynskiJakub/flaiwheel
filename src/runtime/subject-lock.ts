/**
 * The subject lock: one tick at a time works on a subject (settle, launch, its synchronous run).
 * `journals/<subject>.tick.lock`, created with O_EXCL, holding the owner's pid. Unlike the journal's append lock,
 * a tick can die holding it (a fault after a door's effect, exit 137), so a lock whose pid is gone is taken over.
 */
import { closeSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { dirname } from "node:path";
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

/** Take the lock; false when a live process holds it. Returns a release function on success. */
export function takeSubjectLock(paths: HomePaths, subject: string): (() => void) | undefined {
  const path = lockPath(paths, subject);
  ensureDir(dirname(path));
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const fd = openSync(path, "wx");
      try {
        writeSync(fd, `${process.pid}\n`);
      } finally {
        closeSync(fd);
      }
      return () => rmSync(path, { force: true });
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
    }
    let pid = NaN;
    try {
      pid = Number(readFileSync(path, "utf8").trim());
    } catch {
      continue; // released meanwhile
    }
    if (Number.isInteger(pid) && pid > 0 && pidAlive(pid)) return undefined;
    rmSync(path, { force: true }); // left behind by a tick that died
  }
  return undefined;
}
