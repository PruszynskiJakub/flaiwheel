import { closeSync, existsSync, fsyncSync, openSync, renameSync, statSync, writeSync } from "node:fs";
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

/** One entry of a new journal: who writes it and what. */
export interface NewEntry {
  author: Author;
  input: AppendInput;
}

/**
 * Create a subject's journal with its first entries in one step (fan-out experiment: a split starting a child):
 * every entry is validated, the lines go to a temp file, fsynced, then renamed into place under the subject's lock.
 * A reader sees no journal or the whole one, never a part. Returns false, writing nothing, when a journal is already
 * there (it was made before: existence is done). Throws JournalInvalid if an entry fails validation.
 */
export function createJournal(paths: HomePaths, subject: string, entries: readonly NewEntry[], clock: Clock): boolean {
  return withLock(paths.lock(subject), subject, () => {
    const file = paths.journal(subject);
    if (existsSync(file) && statSync(file).size > 0) return false;
    const lines: string[] = [];
    entries.forEach(({ author, input }, i) => {
      const seq = i + 1;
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
      const r = validateEntry(raw);
      if (!r.ok) throw new JournalInvalid(subject, r.error);
      lines.push(`${JSON.stringify(r.entry)}\n`);
    });
    ensureDir(dirname(file));
    const tmp = `${file}.new`;
    const fd = openSync(tmp, "w");
    try {
      writeSync(fd, lines.join(""));
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, file);
    fsyncDir(dirname(file));
    return true;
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
