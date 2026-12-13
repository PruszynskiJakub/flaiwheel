/**
 * Versions (SPEC §5): what each goal makes, its version now, and the versions its `redo-when:` names. Staleness is a
 * comparison of an evidence's versions with these. Pure. No action is named here: an action's receipt is its
 * module's declaration.
 */
import type { FlatGoal, FlatGraph, Versions } from "../schema/index.ts";
import { APPROVAL_MAKES, CHECK_MAKES, ACTIONS, WAITS, type ActionModule, type Makes, type WaitModule } from "../vocab/index.ts";
import { makesOf } from "../vocab/delivered/index.ts";
import { last, latestObserved, OBSERVED, type History } from "./history.ts";

/** The action module an action names; the pinned graph was loaded against the same registry. */
export function actionOf(goal: FlatGoal): ActionModule {
  const d = ACTIONS[goal.target];
  if (!d) throw new Error(`unknown action ${goal.target} in the pinned graph`);
  return d;
}

/** The wait module a wait names. Its `observed` entries carry the module's `watch` as their name. */
export function waitOf(goal: FlatGoal): WaitModule {
  const o = WAITS[goal.target];
  if (!o) throw new Error(`unknown wait ${goal.target} in the pinned graph`);
  return o;
}

/**
 * What a goal makes (SPEC §5, Versions): an AI goal by its `make:` (code, a decision for `$findings`, else text), an
 * action or a wait by its module, a check and an approval a decision.
 */
export function makesOfGoal(goal: FlatGoal): Makes {
  switch (goal.kind) {
    case "ai":
      return makesOf(goal);
    case "check":
      return CHECK_MAKES;
    case "approval":
      return APPROVAL_MAKES;
    case "action":
      return actionOf(goal).makes;
    case "wait":
      return waitOf(goal).makes;
  }
}

/** What a goal made: its own version (SPEC §5). Absent when the goal has made nothing yet. */
export interface Made {
  makes: Makes;
  /** The version a goal naming it in `redo-when:` records: a text's hash, a decision's or a receipt's id, a value; for code `<diff> <tree>`. */
  whole: string;
}

/** The branch as last observed (SPEC §12: its diff, null before a commit, tree and head commit). */
export interface Branch {
  diff: string | null;
  tree: string;
  head?: string;
}

/** The latest observed branch value (SPEC §5: the code's versions are read from the branch, whoever moved it). */
export function branchValue(h: History): Branch | undefined {
  const v = latestObserved(h, OBSERVED.branch)?.data.value;
  if (v === null || typeof v !== "object" || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  if (typeof o.tree !== "string") return undefined;
  const b: Branch = { diff: typeof o.diff === "string" ? o.diff : null, tree: o.tree };
  if (typeof o.head === "string") b.head = o.head;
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
 * the evidence (or `decided`) entry; a receipt is the action module's receipt version, else the `action.finished` entry;
 * a value is the observed value. `held` is the goal's ok evidence at its current versions, which the caller supplies
 * so staleness is decided in one place.
 */
export function madeBy(goal: FlatGoal, h: History, held: HeldVersion | undefined): Made | undefined {
  const makes = makesOfGoal(goal);
  switch (makes) {
    case "code": {
      const b = branchValue(h);
      if (!b || b.diff === null) return undefined;
      return { makes, whole: `${b.diff} ${b.tree}` };
    }
    case "text": {
      const t = held?.version?.text;
      return t === undefined ? undefined : { makes, whole: t };
    }
    case "decision":
      return held ? { makes, whole: held.id } : undefined;
    case "receipt":
      return held ? { makes, whole: receiptId(actionOf(goal), held) } : undefined;
    case "value": {
      const v = latestObserved(h, waitOf(goal).watch);
      return v === undefined ? undefined : { makes, whole: valueText(v.data.value) };
    }
  }
}

/**
 * An action's receipt id (SPEC §5, Versions): the version its module names as its receipt (`receiptVersion`), else
 * the `action.finished` entry id.
 */
export function receiptId(action: Pick<ActionModule, "receiptVersion"> | undefined, held: { id: string; versions?: Versions }): string {
  const key = action?.receiptVersion;
  return (key !== undefined ? held.versions?.[key] : undefined) ?? held.id;
}

/**
 * The current version of one `redo-when:` target (SPEC §5): `$change` the code's diff id, `$files` its tree, `$main`
 * the observed base sha, `$branch` the branch head commit, a goal's name that goal's own version. Undefined while it
 * has none.
 */
export function targetVersion(target: string, h: History, madeByGoal: (name: string) => Made | undefined): string | undefined {
  switch (target) {
    case "$change": {
      const d = branchValue(h)?.diff;
      return d === null ? undefined : d;
    }
    case "$files": {
      // the branch's tree whenever one is observed, even at an empty diff (a base merge that left nothing to deliver):
      // update-branch is recorded at it as before; a check requires `make: $code`, so it never runs before code
      return branchValue(h)?.tree;
    }
    case "$main":
      return baseValue(h);
    case "$branch":
      return branchValue(h)?.head;
    default:
      return madeByGoal(target)?.whole;
  }
}

/**
 * A goal's current versions (SPEC §6): one per target of its effective `redo-when:`, keyed by the target as written.
 * `missing` lists the targets that have no version yet.
 */
export function currentVersions(
  goal: FlatGoal,
  h: History,
  madeByGoal: (name: string) => Made | undefined,
): { versions: Versions; missing: string[] } {
  const versions: Versions = {};
  const missing: string[] = [];
  for (const t of goal.redoWhen) {
    const id = targetVersion(t, h, madeByGoal);
    if (id === undefined) missing.push(t);
    else versions[t] = id;
  }
  return { versions, missing };
}

/** How a version key reads in a `due, stale (…)` reason: the code for `$change` and `$files`, `base`, `branch`, a goal's name. */
export function versionKeyText(key: string): string {
  switch (key) {
    case "$change":
    case "$files":
      return "code";
    case "$main":
      return "base";
    case "$branch":
      return "branch";
    default:
      return key;
  }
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
