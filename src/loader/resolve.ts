/** Step 1 of SPEC §4.2: resolve `extends`, then apply `without`. Pure. */
import type { PolicyFile, PolicyGoal, ProducerKey } from "../schema/index.ts";
import { PRODUCER_KEYS } from "../schema/index.ts";
import { condText, parseIf } from "./expr.ts";
import type { Refusal, Warning } from "./types.ts";
import { cloneGoal, type Work, type WorkGoal } from "./work.ts";

export interface PolicySource {
  file: PolicyFile;
  label: string;
}

export function normaliseIf(
  expr: string | readonly string[] | undefined,
  where: { policy: string; goal?: string; file?: string },
  refusals: Refusal[],
): string[] | undefined {
  if (expr === undefined) return undefined;
  const r = parseIf(expr);
  if (!r.ok) {
    const at = where.goal ? `goal ${where.goal}: ` : "";
    refusals.push({ code: "if", ...where, message: `${where.policy}: ${at}if: ${r.error}` });
    return typeof expr === "string" ? [expr] : [...expr];
  }
  return r.conds.map(condText);
}

export function goalFromFile(name: string, g: PolicyGoal, source: string, policy: string, refusals: Refusal[]): WorkGoal {
  const kind = PRODUCER_KEYS.find((k) => g[k] !== undefined) as ProducerKey;
  const on = g.on === undefined ? [] : typeof g.on === "string" ? [g.on] : [...g.on];
  const out: WorkGoal = {
    name,
    producer: { kind, name: String(g[kind]) },
    on,
    needs: [...(g.needs ?? [])],
    source: [source],
  };
  if (g.rework !== undefined) out.rework = g.rework;
  const iff = normaliseIf(g.if, { policy, goal: name }, refusals);
  if (iff) out.if = iff;
  if (g.with !== undefined) out.with = g.with;
  return out;
}

/**
 * Flatten one policy through its `extends` chain. Returns null when it can't (unknown parent, cycle).
 * A child's goal replaces the parent's whole, in the parent's position; child limit keys replace the parent's.
 * `starts` is never inherited; `done` and `if` are, when the child doesn't write them.
 */
export function resolvePolicy(
  name: string,
  files: ReadonlyMap<string, PolicySource>,
  refusals: Refusal[],
  warnings: Warning[],
  stack: string[] = [],
): Work | null {
  const src = files.get(name);
  if (!src) return null;
  const f = src.file;
  if (stack.length === 0) {
    const chain = [name];
    for (let p = f.extends; p !== undefined && files.has(p); p = files.get(p)!.file.extends) {
      chain.push(p);
      if (p === name) {
        refusals.push({ code: "extends", policy: name, file: src.label, message: `${name}: extends cycle: ${chain.join(" -> ")}` });
        return null;
      }
      if (chain.indexOf(p) !== chain.length - 1) break; // a cycle above us: reported by its own members
    }
  }
  if (stack.includes(name)) return null;
  let parent: Work | null = null;
  if (f.extends !== undefined) {
    if (!files.has(f.extends)) {
      refusals.push({ code: "extends", policy: name, file: src.label, message: `${name}: extends unknown policy ${f.extends}` });
      return null;
    }
    parent = resolvePolicy(f.extends, files, [], [], [...stack, name]);
    if (!parent) {
      if (stack.length === 0) {
        refusals.push({ code: "extends", policy: name, file: src.label, message: `${name}: its parent ${f.extends} can't be flattened` });
      }
      return null;
    }
  }

  const goals = new Map<string, WorkGoal>();
  if (parent) for (const [k, g] of parent.goals) goals.set(k, cloneGoal(g));
  for (const [gname, g] of Object.entries(f.goals ?? {})) goals.set(gname, goalFromFile(gname, g, name, name, refusals));

  const work: Work = {
    name,
    file: src.label,
    goals,
    done: [...(f.done ?? parent?.done ?? [])],
    limits: { ...(parent?.limits ?? {}), ...(f.limits ?? {}) },
    chain: parent ? [parent.name, ...parent.chain] : [],
    sources: [...(parent?.sources ?? []), src.label],
    overlays: [],
  };
  if (f.starts !== undefined) work.starts = f.starts;
  const iff = f.if !== undefined ? normaliseIf(f.if, { policy: name, file: src.label }, refusals) : parent?.if;
  if (iff) work.if = iff;

  if (f.without !== undefined) {
    if (!parent) {
      refusals.push({ code: "without", policy: name, file: src.label, message: `${name}: without needs extends` });
    } else {
      const parentSize = parent.goals.size;
      const removed: string[] = [];
      for (const w of f.without) {
        if (!parent.goals.has(w)) {
          refusals.push({ code: "without", policy: name, file: src.label, goal: w, message: `${name}: without names ${w}, which ${parent.name} doesn't have` });
          continue;
        }
        goals.delete(w);
        removed.push(w);
      }
      // references to a removed goal go with it
      for (const g of goals.values()) {
        g.on = g.on.filter((x) => !removed.includes(x));
        g.needs = g.needs.filter((x) => !removed.includes(x));
      }
      work.done = work.done.filter((x) => !removed.includes(x));
      if (removed.length * 3 > parentSize) {
        warnings.push({
          code: "without-third",
          policy: name,
          file: src.label,
          message: `${name}: without removes ${removed.length} of ${parent.name}'s ${parentSize} goals (more than a third)`,
        });
      }
    }
  }
  return work;
}
