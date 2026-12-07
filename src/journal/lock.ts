/** The journal's append lock (SPEC §6): an O_EXCL file, 50 retries 20 ms apart, never removed when left behind. */
import { closeSync, openSync, unlinkSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { ensureDir } from "../util/fs.ts";
import { JournalLocked } from "./errors.ts";

export const LOCK_RETRIES = 50;
export const LOCK_SLEEP_MS = 20;

/** Take `path` with O_EXCL (50 retries, 20 ms apart), run `fn`, always release. */
export function withLock<T>(path: string, issue: string, fn: () => T): T {
  ensureDir(dirname(path));
  let fd: number | null = null;
  for (let attempt = 0; attempt <= LOCK_RETRIES; attempt++) {
    try {
      fd = openSync(path, "wx");
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      if (attempt < LOCK_RETRIES) Bun.sleepSync(LOCK_SLEEP_MS);
    }
  }
  if (fd === null) throw new JournalLocked(issue, path);
  try {
    writeSync(fd, `${process.pid}\n`);
    closeSync(fd);
    return fn();
  } finally {
    unlinkSync(path);
  }
}
