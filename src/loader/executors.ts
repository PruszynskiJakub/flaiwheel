/**
 * Executors (SPEC §3, §10.3): what a `by:` name resolves to through `repo.yaml` `executors:`. Pure.
 *
 * An entry is a definition `{ harness, model? }`, the name of another entry (an alias), or an ordered list of names
 * (a fallback). `by: <name>` resolves to the entry of that name, or to `default` when the home doesn't define it;
 * a name inside an alias or a list never falls back to `default`. Launch tries the resolved chain in order.
 */
import type { ExecutorEntry, FlatGoal } from "../schema/index.ts";
import type { Refusal } from "./types.ts";

/** One definition launch may run: the entry that defines it, its harness and its model. */
export interface ResolvedExecutor {
  entry: string;
  harness: string;
  model: string | null;
}

export type ExecutorCode = "no-executor" | "unknown-executor" | "executor-loop";

export type ResolveResult = { ok: true; chain: ResolvedExecutor[] } | { ok: false; code: ExecutorCode; message: string };

class Problem extends Error {
  constructor(
    readonly code: ExecutorCode,
    message: string,
  ) {
    super(message);
  }
}

function expand(executors: Readonly<Record<string, ExecutorEntry>>, name: string, from: string, stack: string[]): ResolvedExecutor[] {
  if (stack.includes(name)) throw new Problem("executor-loop", `executors loop: ${[...stack.slice(stack.indexOf(name)), name].join(" -> ")}`);
  const entry = Object.hasOwn(executors, name) ? executors[name] : undefined;
  if (entry === undefined) throw new Problem("unknown-executor", `executor ${from} names ${name}, which executors: doesn't define`);
  if (typeof entry === "string") return expand(executors, entry, name, [...stack, name]);
  if (Array.isArray(entry)) return entry.flatMap((n) => expand(executors, n, name, [...stack, name]));
  return [{ entry: name, harness: entry.harness, model: entry.model ?? null }];
}

/** The definitions a `by:` name resolves to, in fallback order (a definition reached twice is tried once). */
export function resolveExecutor(executors: Readonly<Record<string, ExecutorEntry>>, byName: string): ResolveResult {
  const top = Object.hasOwn(executors, byName) ? byName : Object.hasOwn(executors, "default") ? "default" : undefined;
  if (top === undefined) {
    return { ok: false, code: "no-executor", message: `by: ${byName} resolves to no executor (not defined and no default)` };
  }
  try {
    const all = expand(executors, top, byName, []);
    const chain = all.filter((x, i) => all.findIndex((y) => y.entry === x.entry) === i);
    return { ok: true, chain };
  } catch (err) {
    if (err instanceof Problem) return { ok: false, code: err.code, message: err.message };
    throw err;
  }
}

/** A refusal for every AI goal whose `by:` name resolves to no executor (SPEC §4.2 step 4). */
export function checkExecutors(
  executors: Readonly<Record<string, ExecutorEntry>>,
  goals: readonly Pick<FlatGoal, "name" | "kind" | "target">[],
  policy: string,
  file: string,
): Refusal[] {
  const out: Refusal[] = [];
  for (const g of goals) {
    if (g.kind !== "ai" || g.target === "") continue;
    const r = resolveExecutor(executors, g.target);
    if (!r.ok) out.push({ code: r.code, policy, goal: g.name, file, message: `${policy}: goal ${g.name} (${file}): ${r.message}` });
  }
  return out;
}
