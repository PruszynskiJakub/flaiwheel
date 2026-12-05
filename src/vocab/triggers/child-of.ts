/**
 * The child-of trigger (fanout-goals §2): a subject started by its parent's split, never from a tracker issue.
 * Its id is `<parent>-<slice>`, its base `story/<parent>`, and it ends abandoned when its parent closes without
 * merging. Its relation is the child's first journal entry, `observed { sensor: child-of, key: <parent>, value }`.
 */
import { z } from "zod";
import { Name, SubjectId, type Entry } from "../../schema/index.ts";
import type { MatchReason, TriggerModule } from "../types.ts";

/** `starts: { child-of: { parent: <policy> } }`: the policy of the parent that splits. */
const Params = z.strictObject({ parent: Name });
type Params = z.infer<typeof Params>;

/** One row of a split table (slices.json). */
export const SliceRow = z.object({
  id: z.string().regex(/^[a-z][a-z0-9]*$/),
  title: z.string(),
  depends_on: z.array(z.string()),
  replaces: z.string().optional(),
  do: z.string().optional(),
});
export type SliceRow = z.infer<typeof SliceRow>;

/** The relation's value: the parent subject, the child's own row, and the table it was split from. */
export const ChildRelation = z.object({ parent: SubjectId, slice: SliceRow, table: z.array(SliceRow) });
export type ChildRelation = z.infer<typeof ChildRelation>;

export function parseRelation(relation: unknown): ChildRelation | undefined {
  const r = ChildRelation.safeParse(relation);
  return r.success ? r.data : undefined;
}

/** The table of the latest ok `split` door in a parent's journal, if any. */
export function latestSplitTable(parent: readonly Entry[]): SliceRow[] | undefined {
  const fin = parent.findLast((e) => e.kind === "door.finished" && e.data.door === "split" && e.data.ok);
  if (fin?.kind !== "door.finished") return undefined;
  const r = z.object({ table: z.array(SliceRow) }).safeParse(fin.data.result);
  return r.success ? r.data.table : undefined;
}

/** What a slice stands for through `replaces`, transitively: s2b replaces s2, which replaced s1 → [s2, s1]. */
export function standsFor(table: readonly SliceRow[], id: string): string[] {
  const out: string[] = [];
  for (let r = table.find((x) => x.id === id)?.replaces; r !== undefined && !out.includes(r); r = table.find((x) => x.id === r)?.replaces) out.push(r);
  return out;
}

export const childOf: TriggerModule = {
  name: "child-of",
  params: Params as z.ZodType<Record<string, unknown>>,
  wake: "parent split",
  subjectId(_issue, relation) {
    const r = parseRelation(relation);
    if (!r) throw new Error("child-of: a child's id needs its relation (parent and slice)");
    return `${r.parent}-${r.slice.id}`;
  },
  base(_params, relation) {
    const r = parseRelation(relation);
    if (!r) throw new Error("child-of: a child's base needs its relation (parent)");
    return `story/${r.parent}`;
  },
  parentOf: (relation) => parseRelation(relation)?.parent,
  endsWhen: (reason) => (reason === "merged" ? undefined : "abandoned"),
  matches(): MatchReason {
    return { matched: false, reason: "child-of starts only from a split" };
  },
  specificity: () => 0,
  overlaps: () => false,
  describe: (params) => `child of ${(params as Params).parent}`,
};
