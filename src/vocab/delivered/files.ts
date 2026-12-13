/**
 * `make: <file names>` (SPEC §5, §10.1): each named file in `$FLAIWHEEL_OUT`, any content (text, an image, a log).
 * `end ok` checks that each exists and is not empty. The goal's text version is one sha256 over the files in order
 * (one file: its bytes; several: `<name>\n<length>\n<bytes>` each), computed in ./index.io.ts: this half is pure.
 * Beside `$code` or `$findings` the files are delivered and checked, their hashes go in the evidence's
 * detail, and the goal's version is the other module's.
 */
import type { FlatGoal } from "../../schema/index.ts";
import type { DeliveredModule, DeliveredProblem, EvidenceRule } from "../types.ts";
import { failedSummary } from "./code.ts";

/** The shape a refusal names for a delivered file, as SPEC §5's table writes it (§10.1). */
export const FILE_SHAPE = "each named file, any content (text, an image, a log)";

/** A file's shape in its Outputs line (one file per line, so without "each named file"). */
const ANY_CONTENT = "any content (text, an image, a log)";

/** What a file is, in the brief's Outputs line: the files the built-ins name in plain words, any other generically. */
const PLAIN: Readonly<Record<string, string>> = {
  "spec.md": "the spec, plain text",
  "pr.md": "the PR body, plain text",
  "comment.md": "plain text, posted as one comment on the issue",
};

/** The Outputs line of one delivered file (SPEC §10.2 section 2). */
export function outputLine(file: string): string {
  return `- ${file}: ${PLAIN[file] ?? ANY_CONTENT}`;
}

/** `a.md`, `a.md and b.md`, `a.md, b.md and c.md`. */
export function andList(items: readonly string[]): string {
  return items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/** The file names in the goal's `make:`, in order; none for a goal without. */
export function namedFiles(goal: Pick<FlatGoal, "make">): string[] {
  return (goal.make ?? []).filter((m) => !m.startsWith("$"));
}

/** SPEC §7.4: a files-only goal's evidence, at the text hash of its files. `files`: each file's sha256, as `run.ended.files`. */
export function textEvidence(text: string, files?: Readonly<Record<string, string>>): EvidenceRule {
  return { ok: true, version: { text }, detail: files ? { files: { ...files } } : {} };
}

export const files: DeliveredModule = {
  key: "files",
  makes: "text",
  // SPEC §5: a file goal is redone on the change and/or the goals it names; nothing: never stale
  redoWhen: {
    tokens: ["$change"],
    goals: ["files", "approval"],
    allowed: "$change and/or goal names (goals that make files, approvals), or nothing",
  },
  files: namedFiles,
  outputLines: (goal) => namedFiles(goal).map(outputLine),
  howToEnd: (goal) => {
    const names = namedFiles(goal);
    return `When ${andList(names)} ${names.length === 1 ? "is" : "are"} written: \`flaiwheel end ok --note '<what you wrote>'\`.`;
  },
  check(goal, bytes) {
    const problems: DeliveredProblem[] = [];
    for (const file of namedFiles(goal)) {
      const b = bytes[file];
      if (b === undefined) problems.push({ file, problem: "is missing", expected: FILE_SHAPE });
      else if (b.length === 0) problems.push({ file, problem: "is empty", expected: FILE_SHAPE });
    }
    return problems;
  },
  evidenceText: (ev) => (ev.ok ? `text ${ev.version.text ?? "?"}` : failedSummary(ev)),
  yourPart: (goal) => `write ${andList(namedFiles(goal))} to $FLAIWHEEL_OUT, then \`flaiwheel end ok\``,
};
