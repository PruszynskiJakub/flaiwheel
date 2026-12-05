import { z } from "zod";
import type { ObservationModule } from "../types.ts";

/** The subject's own branch: diff against its base (null when empty), tree and head; all null when it has no branch. */
const Value = z.strictObject({ diff: z.string().nullable(), tree: z.string().nullable(), head: z.string().nullable() });

/**
 * Code read from the subject's branch, whoever moved it (fanout-goals §4.5): an observation of product kind code.
 * Holds once the branch exists, pending before.
 */
export const integratedTree: ObservationModule = {
  name: "integrated-tree",
  sensor: "integrated-tree",
  wake: "branch story/<subject>",
  value: Value,
  state(value) {
    return Value.parse(value).tree !== null ? "holds" : "pending";
  },
  describe(key, value) {
    const v = Value.parse(value);
    return v.tree === null ? `${key} not there yet` : `${key} at ${v.diff ?? "no diff"} ${v.tree}`;
  },
  product: "code",
  reads: {},
  // the branch is made by the subject's own split and moved by its children's merges: flaiwheel's subjects, not the world
  waitsOnSubjects: true,
};
