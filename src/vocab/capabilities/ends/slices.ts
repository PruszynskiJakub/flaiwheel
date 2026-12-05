/**
 * The writer/slice end check (fan-out experiment, fanout-goals §2; FANOUT §3): the checks a slice table must pass
 * before the owner approves it, run by the skill's `end ok`. Pure: the table as written, the sealed table (the latest ok split's)
 * and the abandoned slices come in; every problem goes out, so the agent can fix them all in the same run.
 * Ported from the simulator's `validateSlices` (docs/wiki/explorations/sim/fanout.mjs).
 */
import { z } from "zod";
import type { SliceRow } from "../../triggers/child-of.ts";

/**
 * A row as written, before the checks: ids and dependencies are strings, the checks say what is wrong with them.
 * Every other field is shaped as split's SliceRow reads it (depends_on required, no default), so a table `end ok`
 * passes is a table split accepts.
 */
export const WrittenRow = z.object({
  id: z.string(),
  title: z.string(),
  depends_on: z.array(z.string()),
  replaces: z.string().optional(),
  do: z.string().optional(),
});
export type WrittenRow = z.infer<typeof WrittenRow>;

const WrittenFile = z.object({ slices: z.array(WrittenRow) });

/** slices.json's text parsed into rows; problems when it is not JSON or not the format. */
export function parseSlicesText(text: string): { table: WrittenRow[] } | { problems: string[] } {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return { problems: [`slices.json is not JSON: ${err instanceof Error ? err.message : String(err)}`] };
  }
  const r = WrittenFile.safeParse(raw);
  if (!r.success) {
    return { problems: r.error.issues.map((i) => `slices.json ${i.path.join(".") || "(root)"}: ${i.message}`) };
  }
  return { table: r.data.slices };
}

/** A slice id: `[a-z][a-z0-9]*`, never `r<n>` (a child's run ids end in `-r<n>`; SPEC §2, NOTES). */
export function sliceIdProblem(id: string): string | undefined {
  if (/^r[0-9]+$/.test(id)) return `slice ${id}: an id r<n> reads as a run id; pick another`;
  if (!/^[a-z][a-z0-9]*$/.test(id)) return `slice ${JSON.stringify(id)}: an id is a lower-case letter, then letters and digits`;
  return undefined;
}

/** A row's own content, so a sealed slice compares equal whatever the key order. */
function sameRow(a: WrittenRow | SliceRow, b: WrittenRow | SliceRow): boolean {
  const norm = (r: WrittenRow | SliceRow) =>
    JSON.stringify([r.id, r.title, r.depends_on ?? [], r.replaces ?? null, r.do ?? null]);
  return norm(a) === norm(b);
}

/**
 * Every problem with `table`: no slices, bad or duplicate ids, unknown dependencies, a sealed slice removed or
 * changed, `replaces` of a slice that is not abandoned or that is replaced already, a cycle as written and after
 * resolving replacements. `sealed` is the table of the latest ok split ([] before any); `abandoned` the sealed
 * slices whose child closed without landing.
 */
export function validateSlices(table: readonly WrittenRow[], sealed: readonly SliceRow[], abandoned: readonly string[]): string[] {
  const P: string[] = [];
  const ids = table.map((x) => x.id);
  const byId = new Map(table.map((x) => [x.id, x] as const));
  const gone = new Set(abandoned);
  if (table.length === 0) P.push("no slices");
  for (const id of new Set(ids)) {
    const bad = sliceIdProblem(id);
    if (bad) P.push(bad);
  }
  ids.forEach((id, i) => {
    if (ids.indexOf(id) !== i) P.push(`slice ${id}: duplicate id`);
  });
  for (const x of table) for (const d of x.depends_on) if (!byId.has(d)) P.push(`slice ${x.id} depends on ${d}, which does not exist`);
  for (const old of sealed) {
    const now = byId.get(old.id);
    if (!now) P.push(`slice ${old.id} was removed: sealed slices stay${gone.has(old.id) ? `; add a new slice with replaces: ${old.id}` : ""}`);
    else if (!sameRow(now, old)) P.push(`slice ${old.id} was changed: sealed slices are never edited`);
  }
  const reported = new Set<string>();
  for (const x of table) {
    if (x.replaces === undefined || sealed.some((o) => o.id === x.id)) continue;
    if (!gone.has(x.replaces)) P.push(`slice ${x.id} replaces ${x.replaces}, which is not abandoned`);
    if (!reported.has(x.replaces) && table.some((y) => y !== x && y.replaces === x.replaces)) {
      reported.add(x.replaces);
      P.push(`slice ${x.replaces} is already replaced`);
    }
  }
  // cycles, as written and after resolving replaced dependencies
  const standIn = (d: string): string => {
    const seen = new Set<string>();
    let cur = d;
    for (;;) {
      const r = table.find((y) => y.replaces === cur);
      if (!r || seen.has(r.id)) return cur;
      seen.add(r.id);
      cur = r.id;
    }
  };
  for (const resolved of [false, true]) {
    const edges = (id: string) => (byId.get(id)?.depends_on ?? []).map((d) => (resolved ? standIn(d) : d)).filter((d) => byId.has(d));
    const color = new Map<string, 1 | 2>();
    const cyc = (id: string): boolean => {
      color.set(id, 1);
      for (const d of edges(id)) if (color.get(d) === 1 || (!color.has(d) && cyc(d))) return true;
      color.set(id, 2);
      return false;
    };
    if ([...byId.keys()].some((id) => !color.has(id) && cyc(id))) {
      P.push(resolved ? "cycle after replacement" : "cycle in depends_on");
      break;
    }
  }
  return P;
}
