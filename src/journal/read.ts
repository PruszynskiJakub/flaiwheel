import { existsSync, readFileSync } from "node:fs";
import { validateEntry, type Entry } from "../schema/index.ts";
import type { HomePaths } from "../util/fs.ts";
import { JournalCorrupt } from "./errors.ts";

/**
 * Parse a journal's text. Every line is validated; seq must equal the line number and the subject must match.
 * Throws JournalCorrupt naming the subject and the seq (line number) of the first bad line.
 */
export function parseJournal(subject: string, text: string): Entry[] {
  if (text === "") return [];
  if (!text.endsWith("\n")) {
    const n = text.split("\n").length;
    throw new JournalCorrupt(subject, n, "the last line is not terminated (a torn write)");
  }
  const lines = text.slice(0, -1).split("\n");
  const entries: Entry[] = [];
  lines.forEach((line, i) => {
    const seq = i + 1;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new JournalCorrupt(subject, seq, "not JSON");
    }
    const r = validateEntry(raw);
    if (!r.ok) throw new JournalCorrupt(subject, seq, r.error);
    if (r.entry.seq !== seq) throw new JournalCorrupt(subject, seq, `seq ${r.entry.seq} on line ${seq}`);
    if (r.entry.subject !== subject) throw new JournalCorrupt(subject, seq, `subject ${r.entry.subject}`);
    entries.push(r.entry);
  });
  return entries;
}

/** Read and validate a subject's journal; a missing file is an empty journal. */
export function readJournal(paths: HomePaths, subject: string): Entry[] {
  const file = paths.journal(subject);
  if (!existsSync(file)) return [];
  return parseJournal(subject, readFileSync(file, "utf8"));
}
