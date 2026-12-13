/** The loader's working form of a policy while it is checked (SPEC §4.2). Pure. */
import type { GoalKind, Json, MakeItem, Starts } from "../schema/index.ts";
import type { LimitsText } from "./types.ts";

export interface WorkGoal {
  name: string;
  kind: GoalKind;
  /** The verb's value as written: an executor name (`by:`), a check, an action, a wait, `$owner`. */
  target: string;
  make?: MakeItem[];
  requires: string[];
  /** `redo-when:` as written; undefined when left out (the verb's default then applies). */
  redoWhen?: string[];
  ifFails?: string;
  skills?: string[];
  do?: string;
  with?: Record<string, Json>;
  description?: string;
}

export interface Work {
  name: string;
  /** The label of the policy's file. */
  file: string;
  /** Declaration order. */
  goals: Map<string, WorkGoal>;
  done: string[];
  limits: LimitsText;
  starts: Starts;
}

/** The goals a goal requires, directly or through others (not itself unless there is a cycle). */
export function requiresClosure(goals: ReadonlyMap<string, { requires: readonly string[] }>, name: string): Set<string> {
  const out = new Set<string>();
  const stack = [...(goals.get(name)?.requires ?? [])];
  while (stack.length > 0) {
    const n = stack.pop()!;
    if (out.has(n)) continue;
    out.add(n);
    stack.push(...(goals.get(n)?.requires ?? []));
  }
  return out;
}
