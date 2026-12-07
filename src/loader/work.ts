/** The loader's working form of a policy while it is being flattened (SPEC §4.2). Pure. */
import type { Delivers, Json, Keyword, Starts } from "../schema/index.ts";
import type { LimitsText } from "./types.ts";

export interface WorkGoal {
  name: string;
  keyword: Keyword;
  /** The keyword's value as written: an executor name, a check, a door, an observe entry, `owner`. */
  target: string;
  delivers?: Delivers;
  skills?: string[];
  do?: string;
  on: string[];
  needs: string[];
  rework?: string;
  if?: string[];
  with?: Record<string, Json>;
  /** The file label that wrote it: `built-in pr-delivery`, `.flaiwheel/policies/story.yaml`. */
  source: string;
}

export interface Work {
  name: string;
  /** The label of the policy's own file. */
  file: string;
  /** Declaration order: the parent's goals (replaced in place), then the child's new ones. */
  goals: Map<string, WorkGoal>;
  done: string[];
  limits: LimitsText;
  starts?: Starts;
  if?: string[];
  /** Ancestors by name, nearest first. */
  chain: string[];
  /** File labels, base first, the policy's own last. */
  sources: string[];
}

export function cloneGoal(g: WorkGoal): WorkGoal {
  return {
    ...g,
    on: [...g.on],
    needs: [...g.needs],
    ...(g.delivers ? { delivers: { ...g.delivers, ...(g.delivers.files ? { files: [...g.delivers.files] } : {}) } } : {}),
    ...(g.skills ? { skills: [...g.skills] } : {}),
    ...(g.if ? { if: [...g.if] } : {}),
    ...(g.with ? { with: JSON.parse(JSON.stringify(g.with)) as Record<string, Json> } : {}),
  };
}

export function union(a: readonly string[], b: readonly string[]): string[] {
  const out = [...a];
  for (const x of b) if (!out.includes(x)) out.push(x);
  return out;
}

/** The goals a goal depends on: its `on:` (but `base`) and its `needs:`. */
export function depsOf(g: { on: readonly string[]; needs: readonly string[] }): string[] {
  return union(g.on.filter((x) => x !== "base"), g.needs);
}
