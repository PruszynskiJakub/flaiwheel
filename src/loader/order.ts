/** Graph order (SPEC §4.2): a topological sort over `requires`; ties go by declaration order. Pure. */

export type OrderResult = { ok: true; order: string[] } | { ok: false; cycle: string[] };

export function graphOrder(goals: ReadonlyMap<string, { requires: readonly string[] }>): OrderResult {
  const names = [...goals.keys()];
  const done = new Set<string>();
  const order: string[] = [];
  while (order.length < names.length) {
    const next = names.find(
      (n) => !done.has(n) && goals.get(n)!.requires.every((d) => done.has(d) || !goals.has(d)),
    );
    if (next === undefined) return { ok: false, cycle: findCycle(goals, names.filter((n) => !done.has(n))) };
    done.add(next);
    order.push(next);
  }
  return { ok: true, order };
}

function findCycle(goals: ReadonlyMap<string, { requires: readonly string[] }>, left: string[]): string[] {
  const inLeft = new Set(left);
  for (const start of left) {
    const path: string[] = [];
    const seen = new Set<string>();
    const walk = (n: string): string[] | null => {
      if (path.includes(n)) return [...path.slice(path.indexOf(n)), n];
      if (seen.has(n)) return null;
      seen.add(n);
      path.push(n);
      for (const d of goals.get(n)!.requires) {
        if (!inLeft.has(d)) continue;
        const c = walk(d);
        if (c) return c;
      }
      path.pop();
      return null;
    };
    const c = walk(start);
    if (c) return c;
  }
  return left;
}
