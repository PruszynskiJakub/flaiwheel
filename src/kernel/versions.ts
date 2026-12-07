/**
 * Versions (SPEC §5): what each goal makes, its version now, and which version of an `on:` target it is recorded
 * at. Staleness is a comparison of an evidence's versions with these. Pure. No door is named here: a door's rules
 * are its module's declaration.
 */
import type { FlatGoal, FlatGraph, Versions } from "../schema/index.ts";
import { APPROVE_RULES, CHECK_RULES, DOORS, OBSERVATIONS, type DoorModule, type Makes, type ObservationModule, type VersionRules, type View } from "../vocab/index.ts";
import { deliveredRules } from "../vocab/delivered/index.ts";
import { last, latestObserved, OBSERVED, type History } from "./history.ts";

/** What a goal makes and how it reads its `on:` targets (SPEC §5, Versions). */
export interface Rules {
  makes: Makes;
  /** For each kind of thing it may be `on:`, the version it records. A kind not listed can't be read. */
  reads: Partial<Record<Makes, View>>;
  /** Versions it records without a policy edge (SPEC §5, door versions without `on:`): the branch tree or head. */
  implied: readonly ("tree" | "head")[];
}

function rules(r: VersionRules): Rules {
  return { makes: r.makes, reads: r.reads, implied: r.implied ?? [] };
}

/** The door module a door goal names; the pinned graph was loaded against the same registry. */
export function doorOf(goal: FlatGoal): DoorModule {
  const d = DOORS[goal.target];
  if (!d) throw new Error(`unknown door ${goal.target} in the pinned graph`);
  return d;
}

/** The observe module an observe goal names. Its `observed` entries carry the module's `sensor` as their name. */
export function observationOf(goal: FlatGoal): ObservationModule {
  const o = OBSERVATIONS[goal.target];
  if (!o) throw new Error(`unknown observe entry ${goal.target} in the pinned graph`);
  return o;
}

/**
 * The rules a goal's keyword declares: for `by:` its first delivered module's (SPEC §5: the goal's version is the
 * code's, the decision's, else the text's), for a door or an observe entry its module's, for a check and an approval
 * the vocabulary's.
 */
export function rulesOf(goal: FlatGoal): Rules {
  switch (goal.keyword) {
    case "by":
      return rules(deliveredRules(goal));
    case "check":
      return rules(CHECK_RULES);
    case "approve":
      return rules(APPROVE_RULES);
    case "door":
      return rules(doorOf(goal));
    case "observe":
      return rules(observationOf(goal));
  }
}

/** What a goal made, as its readers see it: its ids by view. Absent when the goal has made nothing yet. */
export interface Made {
  makes: Makes;
  diff?: string;
  tree?: string;
  text?: string;
  /** The version as a whole (a decision, a receipt, a value; for code `<diff> <tree>`). */
  whole: string;
}

/** The branch as last observed (SPEC §12: its diff, null before a commit, tree and head commit). */
export interface Branch {
  diff: string | null;
  tree: string;
  head?: string;
  paths?: string[];
  size?: number;
}

/** The latest observed branch value (SPEC §5: the code's versions are read from the branch, whoever moved it). */
export function branchValue(h: History): Branch | undefined {
  const v = latestObserved(h, OBSERVED.branch)?.data.value;
  if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.tree !== "string") return undefined;
  const b: Branch = { diff: typeof o.diff === "string" ? o.diff : null, tree: o.tree };
  if (typeof o.head === "string") b.head = o.head;
  if (Array.isArray(o.paths) && o.paths.every((p) => typeof p === "string")) b.paths = o.paths as string[];
  if (typeof o.size === "number") b.size = o.size;
  return b;
}

/** The observed base sha. */
export function baseValue(h: History): string | undefined {
  const v = latestObserved(h, OBSERVED.base)?.data.value;
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

/** A JSON value as a version string: strings as is, the rest as JSON. */
export function valueText(v: unknown): string {
  return typeof v === "string" ? v : JSON.stringify(v);
}

/** What `madeBy` needs of a goal's evidence at its current versions. */
export interface HeldVersion {
  id: string;
  version?: Record<string, string>;
  versions?: Versions;
}

/**
 * What a goal has made now. Code is the branch; a text is its latest ok evidence's `version.text`; a decision is
 * the evidence (or `decided`) entry; a receipt is the door module's receipt version, else the `door.finished` entry;
 * a value is the observed value. `held` is the goal's ok evidence at its current versions, which the caller supplies
 * so staleness is decided in one place.
 */
export function madeBy(goal: FlatGoal, h: History, held: HeldVersion | undefined): Made | undefined {
  const makes = rulesOf(goal).makes;
  switch (makes) {
    case "code": {
      const b = branchValue(h);
      if (!b || b.diff === null) return undefined;
      return { makes, diff: b.diff, tree: b.tree, whole: `${b.diff} ${b.tree}` };
    }
    case "text": {
      const t = held?.version?.text;
      return t === undefined ? undefined : { makes, text: t, whole: t };
    }
    case "decision":
      return held ? { makes, whole: held.id } : undefined;
    case "receipt":
      return held ? { makes, whole: receiptId(doorOf(goal), held) } : undefined;
    case "value": {
      const v = latestObserved(h, observationOf(goal).sensor);
      return v === undefined ? undefined : { makes, whole: valueText(v.data.value) };
    }
  }
}

/**
 * A door's receipt id (SPEC §5, Versions): the version its module names as its receipt (`receiptVersion`), else
 * the `door.finished` entry id.
 */
export function receiptId(door: Pick<DoorModule, "receiptVersion"> | undefined, held: { id: string; versions?: Versions }): string {
  const key = door?.receiptVersion;
  return (key !== undefined ? held.versions?.[key] : undefined) ?? held.id;
}

/** The id a reader records of what a target made, through its view. */
export function viewOf(m: Made, view: View): string | undefined {
  switch (view) {
    case "diff":
      return m.diff;
    case "tree":
      return m.tree;
    case "hash":
      return m.text;
    case "whole":
      return m.whole;
  }
}

/**
 * A goal's current versions (SPEC §6: for each goal in its `on:`, and a door's own): for each `on:` target the id
 * through the reader's view, `base` the observed base sha, and the implied branch `tree` or `head`. `missing` lists
 * what has no id yet.
 */
export function currentVersions(
  goal: FlatGoal,
  h: History,
  madeByGoal: (name: string) => Made | undefined,
): { versions: Versions; missing: string[] } {
  const versions: Versions = {};
  const missing: string[] = [];
  const rules = rulesOf(goal);
  for (const t of goal.on) {
    if (t === "base") {
      const b = baseValue(h);
      if (b === undefined) missing.push("base");
      else versions.base = b;
      continue;
    }
    const m = madeByGoal(t);
    const view = m ? rules.reads[m.makes] : undefined;
    const id = m && view ? viewOf(m, view) : undefined;
    if (id === undefined) missing.push(t);
    else versions[t] = id;
  }
  for (const imp of rules.implied) {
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
