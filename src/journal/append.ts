import { closeSync, existsSync, fsyncSync, openSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { authorRun, validateEntry, type Author, type Capability, type Entry, type EntryData, type EntryKind } from "../schema/index.ts";
import type { Clock } from "../util/clock.ts";
import { ensureDir, type HomePaths } from "../util/fs.ts";
import { JournalConflict, JournalInvalid } from "./errors.ts";
import { withLock } from "./lock.ts";
import { readJournal, runCapabilities } from "./read.ts";

/** What a caller passes. The writer stamps v, seq, id, at, subject and author. */
export type AppendInput<K extends EntryKind = EntryKind> = K extends EntryKind
  ? { kind: K; data: EntryData<K>; note?: string; cause?: number; run?: string }
  : never;

export interface AppendArgs {
  paths: HomePaths;
  subject: string;
  /** From the entry point (SPEC §10.5), never from command arguments. */
  author: Author;
  input: AppendInput;
  /** The head seq the caller decided on; 0 for an empty journal. */
  expectedHead: number;
  clock: Clock;
  /** The writing run's capability, for capability-only kinds. Absent: taken from the run's entries in the journal. */
  capability?: Capability;
}

/**
 * Append one entry: lock, check the head, validate, write one line, fsync, release.
 * Throws JournalConflict if the head is not `expectedHead`, JournalInvalid if the entry fails validation,
 * JournalLocked if the lock can't be taken. Nothing is written on any error.
 */
export function appendEntry(args: AppendArgs): Entry {
  const { paths, subject, author, input, expectedHead, clock } = args;
  return withLock(paths.lock(subject), subject, () => {
    const entries = readJournal(paths, subject);
    const head = entries.length;
    if (head !== expectedHead) throw new JournalConflict(subject, expectedHead, head);
    const seq = head + 1;
    const raw = {
      v: 1,
      seq,
      id: `${subject}:${seq}`,
      at: clock().toISOString(),
      subject,
      author,
      ...(input.run !== undefined ? { run: input.run } : {}),
      ...(input.cause !== undefined ? { cause: input.cause } : {}),
      kind: input.kind,
      data: input.data,
      ...(input.note !== undefined ? { note: input.note } : {}),
    };
    const aRun = authorRun(author);
    const capability = args.capability ?? (aRun !== null ? runCapabilities(entries).get(aRun) : undefined);
    const r = validateEntry(raw, capability !== undefined ? { capability } : {});
    if (!r.ok) throw new JournalInvalid(subject, r.error);
    const file = paths.journal(subject);
    ensureDir(dirname(file));
    const created = !existsSync(file);
    const fd = openSync(file, "a");
    try {
      writeSync(fd, `${JSON.stringify(r.entry)}\n`);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    if (created) fsyncDir(dirname(file));
    return r.entry;
  });
}

/** Make a new directory entry durable (the journal file's first append). */
function fsyncDir(dir: string): void {
  const fd = openSync(dir, "r");
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}
