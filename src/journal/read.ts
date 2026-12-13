/** Reading a journal (SPEC §6): every line validated, seq equal to the line number, the issue matching. */
import { existsSync, readFileSync } from "node:fs";
import { validateEntry, type Entry } from "../schema/index.ts";
import type { StatePaths } from "../util/fs.ts";
import { JournalCorrupt, JournalTooOld } from "./errors.ts";

/** Each run's goal, from its `run.planned` entry (and `run.started`, which names the same goal). */
export function runGoals(entries: readonly Entry[]): Map<string, string> {
  const goals = new Map<string, string>();
  for (const e of entries) {
    if (e.kind === "run.planned" || e.kind === "run.started") goals.set(e.data.run, e.data.goal);
  }
  return goals;
}

/**
 * Parse a journal's text. Every line is validated; seq must equal the line number and the issue must match.
 * Throws JournalCorrupt naming the issue and the seq (line number) of the first bad line; JournalTooOld for a line an
 * older flaiwheel wrote (`v: 1`, SPEC §6).
 */
export function parseJournal(issue: string, text: string): Entry[] {
  if (text === "") return [];
  if (!text.endsWith("\n")) {
    const n = text.split("\n").length;
    throw new JournalCorrupt(issue, n, "the last line is not terminated (a torn write)");
  }
  const lines = text.slice(0, -1).split("\n");
  return lines.map((line, i) => {
    const seq = i + 1;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new JournalCorrupt(issue, seq, "not JSON");
    }
    if (raw !== null && typeof raw === "object" && (raw as { v?: unknown }).v === 1) throw new JournalTooOld(issue, 1);
    const r = validateEntry(raw);
    if (!r.ok) throw new JournalCorrupt(issue, seq, r.error);
    if (r.entry.seq !== seq) throw new JournalCorrupt(issue, seq, `seq ${r.entry.seq} on line ${seq}`);
    if (r.entry.issue !== issue) throw new JournalCorrupt(issue, seq, `issue ${r.entry.issue}`);
    return r.entry;
  });
}

/** Read and validate an issue's journal; a missing file is an empty journal. */
export function readJournal(paths: StatePaths, issue: string): Entry[] {
  const file = paths.journal(issue);
  if (!existsSync(file)) return [];
  return parseJournal(issue, readFileSync(file, "utf8"));
}
