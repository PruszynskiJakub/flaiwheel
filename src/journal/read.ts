import { existsSync, readFileSync } from "node:fs";
import { authorRun, capabilityOf, validateEntry, type Capability, type Entry } from "../schema/index.ts";
import type { HomePaths } from "../util/fs.ts";
import { JournalCorrupt } from "./errors.ts";

/** Each run's capability, from its `run.planned` / `run.started` entries. */
export function runCapabilities(entries: readonly Entry[]): Map<string, Capability> {
  const caps = new Map<string, Capability>();
  for (const e of entries) {
    if (e.kind === "run.planned" || e.kind === "run.started") caps.set(e.data.run, capabilityOf(e.data.capability));
  }
  return caps;
}

/**
 * Parse a journal's text. Every line is validated; an agent's line is checked against its run's capability
 * as recorded earlier in the same journal (capability-only kinds, SPEC §10.5). Seq must equal the line number and the subject must match.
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
  const caps = new Map<string, Capability>();
  lines.forEach((line, i) => {
    const seq = i + 1;
    let raw: unknown;
    try {
      raw = JSON.parse(line);
    } catch {
      throw new JournalCorrupt(subject, seq, "not JSON");
    }
    const run = agentRunOf(raw);
    const capability = run !== null ? caps.get(run) : undefined;
    const r = validateEntry(raw, capability !== undefined ? { capability } : {});
    if (!r.ok) throw new JournalCorrupt(subject, seq, r.error);
    if (r.entry.seq !== seq) throw new JournalCorrupt(subject, seq, `seq ${r.entry.seq} on line ${seq}`);
    if (r.entry.subject !== subject) throw new JournalCorrupt(subject, seq, `subject ${r.entry.subject}`);
    entries.push(r.entry);
    for (const [k, v] of runCapabilities([r.entry])) caps.set(k, v);
  });
  return entries;
}

function agentRunOf(raw: unknown): string | null {
  const author = (raw as { author?: unknown } | null)?.author;
  return typeof author === "string" && author.startsWith("agent:") ? authorRun(author as `agent:${string}`) : null;
}

/** Read and validate a subject's journal; a missing file is an empty journal. */
export function readJournal(paths: HomePaths, subject: string): Entry[] {
  const file = paths.journal(subject);
  if (!existsSync(file)) return [];
  return parseJournal(subject, readFileSync(file, "utf8"));
}
