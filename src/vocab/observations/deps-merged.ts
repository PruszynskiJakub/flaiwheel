import { z } from "zod";
import { standsFor, type SliceRow } from "../triggers/child-of.ts";
import type { ObservationModule } from "../types.ts";

/** The slice's `depends_on`, and those covered by a landed sibling (itself, or one standing for it through replaces). */
const Value = z.strictObject({ needs: z.array(z.string()), covered: z.array(z.string()) });

/** The dependencies covered: by a landed sibling with that id, or a landed one that stands for it (replaces, transitively). */
export function coveredDeps(needs: readonly string[], table: readonly SliceRow[], landed: readonly string[]): string[] {
  return needs.filter((d) => landed.some((l) => l === d || standsFor(table, l).includes(d)));
}

/** Pending until every dependency is covered; never failed (an abandoned dependency is the parent's to re-plan). */
export const depsMerged: ObservationModule = {
  name: "deps-merged",
  sensor: "deps-merged",
  wake: "sibling subjects landed",
  value: Value,
  state(value) {
    const v = Value.parse(value);
    return v.needs.every((d) => v.covered.includes(d)) ? "holds" : "pending";
  },
  describe(_key, value) {
    const v = Value.parse(value);
    if (v.needs.length === 0) return "no dependencies";
    const n = v.needs.filter((d) => v.covered.includes(d)).length;
    return `${n}/${v.needs.length} merged (${v.needs.map((d) => `${d} ${v.covered.includes(d) ? "✓" : "…"}`).join(", ")})`;
  },
  product: "fact",
  reads: {},
  waitsOnSubjects: true,
};
