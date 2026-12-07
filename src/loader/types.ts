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
  | "keywords"
  | "duplicate-policy"
  | "extends"
  | "without"
  | "if"
  | "starts"
  | "done"
  | "unknown-goal"
  | "unknown-door"
  | "unknown-observe"
  | "unknown-check"
  | "unknown-with"
  | "with-on-by"
  | "by-only-key"
  | "delivers-nothing"
  | "commits-and-findings"
  | "files-not-list"
  | "on-kind"
  | "rework"
  | "cycle"
  | "dangling"
  | "no-executor"
  | "unknown-executor"
  | "executor-loop"
  | "precedence";

export type WarningCode = "without-third" | "on-and-needs";

export interface Problem<C extends string = string> {
  code: C;
  message: string;
  policy?: string;
  goal?: string;
  file?: string;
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
  /** A base has no `starts` (after inheritance) and can only be extended. */
  base: boolean;
  refused: boolean;
  /** The flattened graph, absent when it couldn't be built. */
  graph?: FlatGraph;
  limitsText: LimitsText;
}

export interface LoadResult {
  ok: boolean;
  refusals: Refusal[];
  warnings: Warning[];
  /** Built-ins in order (a home policy of a built-in's name in the built-in's place), then the home's others. */
  policies: LoadedPolicy[];
  repo?: RepoFile;
}
