import { z } from "zod";
import type { SliceRow } from "../triggers/child-of.ts";
import type { ObservationModule } from "../types.ts";

/** The latest split table's slices, replaced ones excluded, by how their child subjects stand. */
const Value = z.strictObject({ merged: z.array(z.string()), open: z.array(z.string()), abandoned: z.array(z.string()) });
type Value = z.infer<typeof Value>;

/** Each slice not replaced, by its child's close reason: `landed` merged, another reason abandoned, none open. */
export function childStatus(table: readonly SliceRow[], closed: (id: string) => string | undefined): Value {
  const replaced = new Set(table.map((x) => x.replaces).filter((r): r is string => r !== undefined));
  const out: Value = { merged: [], open: [], abandoned: [] };
  for (const row of table) {
    if (replaced.has(row.id)) continue;
    const c = closed(row.id);
    (c === "landed" ? out.merged : c !== undefined ? out.abandoned : out.open).push(row.id);
  }
  return out;
}

/** Fails while a slice is abandoned, pending while one is open, else holds. */
export const childrenMerged: ObservationModule = {
  name: "children-merged",
  sensor: "children-merged",
  wake: "child subjects landed",
  value: Value,
  state(value) {
    const v = Value.parse(value);
    return v.abandoned.length > 0 ? "failed" : v.open.length > 0 ? "pending" : "holds";
  },
  describe(_key, value) {
    const v = Value.parse(value);
    const parts = (["merged", "open", "abandoned"] as const).filter((k) => v[k].length > 0).map((k) => `${k} ${v[k].join(" ")}`);
    return parts.length > 0 ? parts.join(" · ") : "no slices";
  },
  product: "fact",
  reads: {},
  waitsOnSubjects: true,
};
