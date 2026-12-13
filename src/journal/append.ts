/** Appending to a journal (SPEC §6): lock, check the head, validate, write one line, fsync, release. */
import { closeSync, existsSync, fsyncSync, openSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import { validateEntry, type Author, type Entry, type EntryData, type EntryKind } from "../schema/index.ts";
import type { Clock } from "../util/clock.ts";
import { ensureDir, type StatePaths } from "../util/fs.ts";
import { JournalConflict, JournalInvalid } from "./errors.ts";
import { withLock } from "./lock.ts";
import { readJournal } from "./read.ts";

/** What a caller passes. The writer stamps v, seq, id, at, issue and author. */
export type AppendInput<K extends EntryKind = EntryKind> = K extends EntryKind
  ? { kind: K; data: EntryData<K>; note?: string; cause?: number; run?: string }
  : never;

export interface AppendArgs {
  paths: StatePaths;
  issue: string;
  /** From the entry point (SPEC §10.4), never from command arguments. */
  author: Author;
  input: AppendInput;
  /** The head seq the caller decided on; 0 for an empty journal. */
  expectedHead: number;
  clock: Clock;
}

/**
 * Append one entry. Throws JournalConflict if the head is not `expectedHead`, JournalInvalid if the entry fails
 * validation, JournalLocked if the lock can't be taken, JournalCorrupt if the journal on disk is corrupt.
 * Nothing is written on any error.
 */
export function appendEntry(args: AppendArgs): Entry {
  const { paths, issue, author, input, expectedHead, clock } = args;
  return withLock(paths.lock(issue), issue, () => {
    const head = readJournal(paths, issue).length;
    if (head !== expectedHead) throw new JournalConflict(issue, expectedHead, head);
    const seq = head + 1;
    const raw = {
      v: 2,
      seq,
      id: `${issue}:${seq}`,
      at: clock().toISOString(),
      issue,
      author,
      ...(input.run !== undefined ? { run: input.run } : {}),
      ...(input.cause !== undefined ? { cause: input.cause } : {}),
      kind: input.kind,
      data: input.data,
      ...(input.note !== undefined ? { note: input.note } : {}),
    };
    const r = validateEntry(raw);
    if (!r.ok) throw new JournalInvalid(issue, r.error);
    const file = paths.journal(issue);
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
