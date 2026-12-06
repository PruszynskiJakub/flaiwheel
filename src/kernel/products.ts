/**
 * Products and views (SPEC §5): what each goal's product id is now, and which part of it a consumer
 * vouches for. Staleness is a comparison of an evidence's versions with these. Pure.
 */
import type { FlatGoal, FlatGraph, Versions } from "../schema/index.ts";
import { capabilityOf } from "../schema/index.ts";
import {
  APPROVE_RULES,
  CAPABILITY_MODULES,
  CHECK_RULES,
  DOORS,
  OBSERVATIONS,
  type DoorModule,
  type ProducerRules,
  type ProductKind,
  type View,
} from "../vocab/index.ts";
import { last, latestObserved, SENSOR, type History } from "./history.ts";

/** The rules a goal's producer declares. */
export function rulesOf(goal: FlatGoal): ProducerRules {
  const p = goal.producer;
  switch (p.kind) {
    case "by":
      return CAPABILITY_MODULES[capabilityOf(p.name)];
    case "run":
      return CHECK_RULES;
    case "approve":
      return APPROVE_RULES;
    case "door": {
      const d = DOORS[p.name];
      if (!d) throw new Error(`unknown door ${p.name} in the pinned graph`);
      return d;
    }
    case "observe": {
      const o = OBSERVATIONS[p.name];
      if (!o) throw new Error(`unknown observation ${p.name} in the pinned graph`);
      return o;
    }
  }
}

/** A product as consumers see it: its ids by view. Absent when the goal has made nothing yet. */
export interface Product {
  kind: ProductKind;
  diff?: string;
  tree?: string;
  text?: string;
  /** The id as a whole (a decision, a receipt, a fact; for code `<diff> <tree>`). */
  whole: string;
}

export interface Branch {
  diff: string | null;
  tree: string;
  /** The head commit (R1: the implied `head` version a door records); absent in an observation written before it was recorded. */
  head?: string;
  paths?: string[];
  size?: number;
}

/** The latest observed branch value (SPEC §5: the code product is read from the branch, whoever moved it). */
export function branchValue(h: History): Branch | undefined {
  const v = latestObserved(h, SENSOR.branch)?.data.value;
  if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.tree !== "string") return undefined;
  const b: Branch = { diff: typeof o.diff === "string" ? o.diff : null, tree: o.tree };
  if (typeof o.head === "string") b.head = o.head;
  if (Array.isArray(o.paths) && o.paths.every((p) => typeof p === "string")) b.paths = o.paths as string[];
  if (typeof o.size === "number") b.size = o.size;
  return b;
}

export function baseValue(h: History): string | undefined {
  const v = latestObserved(h, SENSOR.base)?.data.value;
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/** A JSON value as a version string: strings as is, the rest as JSON. */
export function valueText(v: unknown): string {
  return typeof v === "string" ? v : JSON.stringify(v);
}

/**
 * The product of a goal now. Code is the branch; the others come from the goal's latest ok evidence
 * at its current versions (`held`), which the caller supplies so staleness is decided in one place.
 */
export function productOf(
  goal: FlatGoal,
  h: History,
  held: { seq: number; id: string; product?: Record<string, string>; versions?: Versions } | undefined,
): Product | undefined {
  const kind = rulesOf(goal).product;
  switch (kind) {
    case "code": {
      const b = branchValue(h);
      if (!b || b.diff === null) return undefined;
      return { kind, diff: b.diff, tree: b.tree, whole: `${b.diff} ${b.tree}` };
    }
    case "text": {
      const t = held?.product?.text;
      return t === undefined ? undefined : { kind, text: t, whole: t };
    }
    case "decision": {
      if (!held) return undefined;
      // a decider's product is its recorded outcome; a judge's, a check's and an approval's is the entry itself
      const outcome = held.product?.outcome;
      return { kind, whole: outcome ?? held.id };
    }
    case "receipt": {
      if (!held) return undefined;
      const door = goal.producer.kind === "door" ? DOORS[goal.producer.name] : undefined;
      return { kind, whole: receiptId(door, held) };
    }
    case "fact": {
      const o = OBSERVATIONS[goal.producer.name]!;
      const v = latestObserved(h, o.sensor);
      return v === undefined ? undefined : { kind, whole: valueText(v.data.value) };
    }
  }
}

/**
 * A door's receipt id (SPEC §5, products): the version its module names as its receipt (`receiptVersion`), else
 * the `door.finished` entry id.
 */
export function receiptId(door: Pick<DoorModule, "receiptVersion"> | undefined, held: { id: string; versions?: Versions }): string {
  const key = door?.receiptVersion;
  return (key !== undefined ? held.versions?.[key] : undefined) ?? held.id;
}

/** The id a consumer reads of a product, through its view. */
export function viewOf(p: Product, view: View): string | undefined {
  switch (view) {
    case "diff":
      return p.diff;
    case "tree":
      return p.tree;
    case "hash":
      return p.text;
    case "whole":
      return p.whole;
  }
}

/** The view a consumer reads a target's product kind through; undefined if it can't consume it. */
export function consumerView(consumer: FlatGoal, kind: ProductKind): View | undefined {
  return rulesOf(consumer).reads[kind];
}

/**
 * A goal's current versions: for each `on:` target the id through the consumer's view, `base` the
 * observed base sha, and the producer's implied branch `tree` or `head` (SPEC §5). `missing` lists what has no id yet.
 */
export function currentVersions(
  goal: FlatGoal,
  h: History,
  productOfGoal: (name: string) => Product | undefined,
): { versions: Versions; missing: string[] } {
  const versions: Versions = {};
  const missing: string[] = [];
  for (const t of goal.on) {
    if (t === "base") {
      const b = baseValue(h);
      if (b === undefined) missing.push("base");
      else versions.base = b;
      continue;
    }
    const p = productOfGoal(t);
    const view = p ? consumerView(goal, p.kind) : undefined;
    const id = p && view ? viewOf(p, view) : undefined;
    if (id === undefined) missing.push(t);
    else versions[t] = id;
  }
  for (const imp of rulesOf(goal).implied ?? []) {
    const id = branchValue(h)?.[imp];
    if (id === undefined) missing.push(imp);
    else versions[imp] = id;
  }
  return { versions, missing };
}

/** Whether recorded versions are the current ones: every current key equal. */
export function atVersions(recorded: Versions, current: Versions): boolean {
  return Object.entries(current).every(([k, v]) => recorded[k] === v);
}

/** The first version that changed, for a `due, stale (…)` reason. */
export function firstChange(recorded: Versions, current: Versions): { key: string; from: string; to: string } | undefined {
  for (const [k, v] of Object.entries(current)) {
    if (recorded[k] !== v) return { key: k, from: recorded[k] ?? "none", to: v };
  }
  return undefined;
}

export function goalByName(graph: FlatGraph, name: string): FlatGoal | undefined {
  return graph.goals.find((g) => g.name === name);
}

export { last };
