/** The loader's working form of a policy while it is being flattened. */
import type { Json, ProducerKey } from "../schema/index.ts";
import type { LimitsText, OverlayStatus } from "./types.ts";

export interface WorkGoal {
  name: string;
  producer: { kind: ProducerKey; name: string };
  on: string[];
  needs: string[];
  rework?: string;
  if?: string[];
  with?: Record<string, Json>;
  /** Short labels of what wrote it: `story`, `pr-delivery`, `team.yaml#1`. */
  source: string[];
}

export interface Work {
  name: string;
  file: string;
  /** Declaration order: base, then policy, then overlays. */
  goals: Map<string, WorkGoal>;
  done: string[];
  limits: LimitsText;
  starts?: Record<string, Record<string, Json>>;
  if?: string[];
  /** Ancestors, nearest first. */
  chain: string[];
  /** File labels, base first. */
  sources: string[];
  overlays: OverlayStatus[];
}

export function cloneGoal(g: WorkGoal): WorkGoal {
  return {
    ...g,
    producer: { ...g.producer },
    on: [...g.on],
    needs: [...g.needs],
    source: [...g.source],
    ...(g.if ? { if: [...g.if] } : {}),
    ...(g.with ? { with: structuredCloneJson(g.with) } : {}),
  };
}

function structuredCloneJson<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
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
