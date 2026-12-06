/**
 * End checks (fan-out experiment): per capability ref, the files its text product is hashed from and the check its
 * `end ok` must pass. A ref with no entry hashes spec.md alone and has no check (SPEC §10.6 as written). One line
 * per entry. This is a skill changing what its capability does; SPEC §2 says a skill never does (NOTES.md, Spec
 * questions).
 */
import type { SliceRow } from "../../triggers/child-of.ts";
import { validateSlices, type WrittenRow } from "./slices.ts";

export interface EndCheck {
  /** The subject-folder files the text product is the hash of, in this order. */
  files: readonly string[];
  /** The file the check reads its table from (one of `files`); absent: `end ok` checks only that the files are written. */
  table?: string;
  /** Every problem with the table as written, against the sealed table and the abandoned slices. */
  check?: (table: readonly WrittenRow[], sealed: readonly SliceRow[], abandoned: readonly string[]) => string[];
}

/** Registry: one line per capability ref. */
export const END_CHECKS: Readonly<Record<string, EndCheck>> = {
  "writer/slice": { files: ["spec.md", "slices.json"], table: "slices.json", check: validateSlices },
  "writer/pr": { files: ["pr.md"] }, // the PR body open-pr reads (NOTES, Rulings 2026-12-06)
};

/** The text product's files for a capability ref: its entry's, else spec.md alone. */
export function textFiles(ref: string): readonly string[] {
  return END_CHECKS[ref]?.files ?? ["spec.md"];
}

export { parseSlicesText, sliceIdProblem, validateSlices, type WrittenRow } from "./slices.ts";
