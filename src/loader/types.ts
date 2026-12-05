import type { CrewFile, FlatGraph, RepoFile } from "../schema/index.ts";

/** One file's text and how it is named in reports: `built-in story`, `.flaiwheel/policies/x.yaml`, `.flaiwheel/team.yaml`. */
export interface SourceText {
  label: string;
  text: string;
}

/** A skill the repo can name (SPEC §10.6): a built-in, or a folder in `.flaiwheel/skills/`, and its SKILL.md size. */
export interface SkillInfo {
  name: string;
  from: "built-in" | "repo";
  /** Bytes of its SKILL.md. */
  bytes: number;
}

/** Everything the loader reads, as text. The IO wrapper (src/config) fills it. */
export interface LoadInput {
  builtins: SourceText[];
  policies?: SourceText[];
  team?: SourceText;
  repo: SourceText;
  crew?: SourceText;
  /** `~/.config/flaiwheel/crew.yaml` */
  crewOverride?: SourceText;
  /** The skills goals may name; absent: the built-ins, sizes unknown (no size refusal). */
  skills?: SkillInfo[];
}

export type RefusalCode =
  | "parse"
  | "producers"
  | "duplicate"
  | "extends"
  | "without"
  | "if"
  | "unknown-goal"
  | "unknown-module"
  | "unknown-check"
  | "unknown-with"
  | "unknown-skill"
  | "skills-size"
  | "starts"
  | "done"
  | "cycle"
  | "dangling"
  | "rework"
  | "on-kind"
  | "loosens"
  | "producer-mismatch"
  | "crew-staff"
  | "crew-apart"
  | "crew-override"
  | "precedence";

export type WarningCode = "without-third" | "on-and-needs" | "overlay-unused" | "on-conditional";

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

export interface OverlayStatus {
  /** `team.yaml#1` */
  label: string;
  /** `.flaiwheel/team.yaml overlay 1` */
  header: string;
  /** applied; skipped (a hook is missing); off (its static `if` is false for this policy) */
  state: "applied" | "skipped" | "off";
  missing: string[];
  /** The `if` conditions decided at load (`policy`, `extends`), with their values. */
  decided: { text: string; value: boolean }[];
  /** The `if` conditions left to the subject, attached to the goals the overlay adds. */
  dynamicIf: string[];
}

export interface LoadedPolicy {
  name: string;
  /** The file label: `built-in story`. */
  file: string;
  /** A base has no `starts` and can only be extended. */
  base: boolean;
  refused: boolean;
  /** The flattened graph, absent when it couldn't be built. */
  graph?: FlatGraph;
  limitsText: LimitsText;
  overlays: OverlayStatus[];
}

export interface LoadResult {
  ok: boolean;
  refusals: Refusal[];
  warnings: Warning[];
  /** In declaration order: built-ins, then the repo's. */
  policies: LoadedPolicy[];
  repo?: RepoFile;
  /** The crew after the per-machine override. */
  crew?: CrewFile;
}
