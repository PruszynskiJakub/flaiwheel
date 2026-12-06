/**
 * End checks (fan-out experiment): per capability ref, the files its text product is hashed from and the check its
 * `end ok` must pass. A ref with no entry hashes spec.md alone and has no check (SPEC §10.6 as written). One line
 * per entry. This is a skill changing what its capability does; SPEC §2 says a skill never does (NOTES.md, Spec
 * questions).
 */
import type { SliceRow } from "../../triggers/child-of.ts";
import { validateSlices, type WrittenRow } from "./slices.ts";

export interface EndCheck {
  /** The file the check reads its table from (one of the goal's `files`). */
  table: string;
  /** Every problem with the table as written, against the sealed table and the abandoned slices. */
  check: (table: readonly WrittenRow[], sealed: readonly SliceRow[], abandoned: readonly string[]) => string[];
}

/** Registry: one line per end check, named by a writer goal's `with: { check }` (experiment: no longer by capability ref). */
export const END_CHECKS: Readonly<Record<string, EndCheck>> = {
  slices: { table: "slices.json", check: validateSlices },
};

export { parseSlicesText, sliceIdProblem, validateSlices, type WrittenRow } from "./slices.ts";
