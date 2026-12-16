import type { FlatGraph, RepoFile } from "../schema/index.ts";

/** One file's text and how it is named in reports: `built-in story`, `.flaiwheel/policies/story.yaml`, `.flaiwheel/repo.yaml`. */
export interface Labelled {
  label: string;
  text: string;
}

/** Everything the loader reads, as text. The IO wrapper (src/config) fills it. */
export interface LoadInput {
  /** The built-in policies, in BUILTIN_ORDER. */
  builtins: Labelled[];
  /** The home's `.flaiwheel/policies/*.yaml`, sorted by file name. */
  policies?: Labelled[];
  repo: Labelled;
}

export type RefusalCode =
  | "parse"
  | "unknown-key"
  | "verbs"
  | "duplicate-policy"
  | "starts"
  | "done"
  | "unknown-goal"
  | "missing-dollar"
  | "unknown-action"
  | "unknown-wait"
  | "unknown-check"
  | "unknown-with"
  | "make"
  | "by"
  | "ai-only-key"
  | "with-not-action"
  | "redo-when"
  | "requires-missing"
  | "needs-code"
  | "if-fails"
  | "cycle"
  | "dangling"
  | "no-executor"
  | "unknown-executor"
  | "executor-loop";

/**
 * `builtin-changed`: a home copy of a built-in whose built-in changed since (computed by the IO side). `goal-differs`:
 * two policies use one goal name for goals of a different sort.
 */
export type WarningCode = "builtin-changed" | "goal-differs";

export interface Problem<C extends string = string> {
  code: C;
  message: string;
  policy?: string;
  goal?: string;
  file?: string;
  /** Lines shown under the message (a warning's diff). */
  detail?: string[];
}
export type Refusal = Problem<RefusalCode>;
export type Warning = Problem<WarningCode>;

/** Limits as written, so `explain` prints `60m`, not milliseconds. */
export interface LimitsText {
  rework?: number;
  time?: string;
  wait?: string;
}

export interface LoadedPolicy {
  name: string;
  /** The file label of the policy's own file: `built-in story`, `.flaiwheel/policies/story.yaml`. */
  source: string;
  /** A home file whose first line is a copy header (SPEC §4.4): the built-in it was copied from. */
  copyOf?: string;
  refused: boolean;
  /** The flattened graph, absent when it couldn't be built. */
  graph?: FlatGraph;
  limitsText: LimitsText;
}

export interface LoadResult {
  ok: boolean;
  refusals: Refusal[];
  warnings: Warning[];
  /** Built-ins in order (a home policy of a built-in's name in the built-in's place, replacing it whole), then the home's others. */
  policies: LoadedPolicy[];
  repo?: RepoFile;
}
