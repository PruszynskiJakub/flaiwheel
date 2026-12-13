/**
 * The fixed interfaces of vocabulary modules (SPEC §5). Pure declarations: action effects and the reads of the world
 * that do IO live in `*.io.ts` halves (src/vocab/context.io.ts holds their contracts).
 */
import type { z } from "zod";
import type { FlatGoal, Json } from "../schema/index.ts";

/** What a goal makes (SPEC §5, Versions): its own version, as a goal naming it in `redo-when:` records it. */
export type Makes = "code" | "text" | "decision" | "receipt" | "value";

/** The flaiwheel words `redo-when:` takes besides goal names (SPEC §5): the diff, the tree, the base, the head commit. */
export type RedoToken = "$change" | "$files" | "$main" | "$branch";

/** What a goal named in `redo-when:` is, for the rules: its kind, with AI goals split by what they make. */
export type GoalSort = "code" | "findings" | "files" | "check" | "action" | "wait" | "approval";

export const ALL_SORTS: readonly GoalSort[] = ["code", "findings", "files", "check", "action", "wait", "approval"];

/**
 * What a verb's `redo-when:` may name (SPEC §5, "Each verb's rule"): which flaiwheel words, which goals, and the
 * default when the verb allows one answer. The loader checks a policy against it; the kernel only reads the result.
 */
export interface RedoRule {
  /** The flaiwheel words it may name. */
  tokens: readonly RedoToken[];
  /** The sorts of goal it may name. */
  goals: readonly GoalSort[];
  /** Exactly `tokens`, and no goal. */
  exact?: boolean;
  /** Words it must name. */
  required?: readonly RedoToken[];
  minGoals?: number;
  maxGoals?: number;
  /** At least one entry. */
  nonEmpty?: boolean;
  /** The value when the field is left out; absent: nothing. */
  default?: readonly string[];
  /** The allowed values, in words, for messages. */
  allowed: string;
}

// ---------------------------------------------------------------------------------------------------------------
// What an AI goal delivers (SPEC §5, §10.1)

/** One problem `end ok` refuses: `refused: end ok: <path> <problem>; expected <expected>` (SPEC §10.1). */
export interface DeliveredProblem {
  /** The delivered file's name in `$FLAIWHEEL_OUT`. */
  file: string;
  problem: string;
  /** The shape, as SPEC §5's table writes it. */
  expected: string;
}

/** What the text views see of an evidence entry. */
export interface EvidenceView {
  ok: boolean;
  version: Readonly<Record<string, string>>;
  detail: Readonly<Record<string, Json>>;
}

/** A goal's evidence as a delivered module's rule decides it (SPEC §7.4). */
export interface EvidenceRule {
  ok: boolean;
  version: Record<string, string>;
  detail: Record<string, Json>;
}

/** What an AI goal's `make:` names: `$code`, `$findings`, or file names. */
export type DeliveredKey = "$code" | "$findings" | "files";

export interface DeliveredModule {
  /** What it makes: the goal's own version when it is the goal's first module. */
  makes: Makes;
  /** What the goal's `redo-when:` may name when this is its first module (SPEC §5). */
  redoWhen: RedoRule;
  key: DeliveredKey;
  /** The names it delivers in `$FLAIWHEEL_OUT`, in order. */
  files(goal: FlatGoal): string[];
  /** Its lines under the brief's Outputs (SPEC §10.2), one per file. */
  outputLines(goal: FlatGoal): string[];
  /** Its first How to end line (SPEC §10.2 section 6); also the Stop hook's reason (SPEC §10.6). */
  howToEnd(goal: FlatGoal, checksOnCode: readonly string[]): string;
  /** What `end ok` refuses, given each named file's bytes (undefined: missing). Pure. */
  check(goal: FlatGoal, files: Readonly<Record<string, Uint8Array | undefined>>, ctx: { openFids: ReadonlySet<string> }): DeliveredProblem[];
  /** What follows `<goal> ok|failed · ` on its evidence's journal line. Pure. */
  evidenceText(ev: EvidenceView): string;
  /** The calling run's part, as `why` ends with it. Pure. */
  yourPart(goal: FlatGoal, checksOnCode: readonly string[]): string;
}

// ---------------------------------------------------------------------------------------------------------------
// Actions (SPEC §8)

export interface ActionModule {
  name: string;
  makes: "receipt";
  /** What its `redo-when:` may name, and its default (SPEC §5). */
  redoWhen: RedoRule;
  /** Schema of `with:`; strict, so an unknown key is refused at load. */
  params: z.ZodType<Record<string, unknown>>;
  /** What the effect does (SPEC §8). */
  effect: string;
  /** What the replay check looks for (SPEC §8). */
  replay: string;
  /** An action that touches the worktree waits while a run is live (SPEC §7.3). */
  touchesWorktree: boolean;
  /**
   * The key of its `action.finished` versions that is its receipt (SPEC §5): `open-pr` the head commit it pushed,
   * `update-branch` the base it merged. Absent: the `action.finished` entry itself.
   */
  receiptVersion?: "$branch" | "$main";
  /**
   * What takes its effect back (SPEC §5, §7.4): declared by an action whose effect must not stand once its goal stops
   * holding (mark-ready: the PR back to draft). The kernel takes it under its own key, `<issue>/<goal>/undo-<n>`,
   * when the action's last taking was ok and not undone and its goal is no longer holding; the IO half's `undo` does
   * it. Absent: the effect stands.
   */
  undo?: { effect: string; replay: string };
  /** How `why` says flaiwheel takes it (`opens it`); absent: `takes it`. */
  verb?: string;
  /**
   * How `status` shows it held, from its `action.finished`; undefined: the result's summary, else `done`.
   * Pure: what it needs of the world comes through `held`.
   */
  describe?(held: ActionHeld): string | undefined;
}

/** What an action's `describe` sees of its held `action.finished`, and lookups the caller answers. */
export interface ActionHeld {
  result: Record<string, unknown>;
  /** Absent when the held entry is not a `action.finished`. */
  versions: Readonly<Record<string, string>> | undefined;
  /** The issue's base branch name. */
  base(): string;
  /** Whether PR `n` is a draft, as the forge says now; undefined if it has no such PR. */
  prDraft(n: number): boolean | undefined;
}

// ---------------------------------------------------------------------------------------------------------------
// waits (SPEC §5)

export type WaitState = "holds" | "failed" | "pending";

export interface WaitModule {
  name: string;
  makes: "value";
  /** The name written in its `observed` entries (`observed.name`). */
  watch: string;
  /** How `explain` lists it under wakes. */
  wake: string;
  /** Schema of the observed value. */
  value: z.ZodType;
  /** How a value maps to a goal state. Pure. */
  state(value: unknown): WaitState;
  /** One line for a value, for failure texts and wait escalations: `1 open: c1`, `PR #1 not merged`. Pure. */
  describe(key: string, value: unknown): string;
}

// ---------------------------------------------------------------------------------------------------------------
// starts (SPEC §4.1, §5)

/** What a `starts` entry sees of a tracker issue. */
export interface StartsIssue {
  number: number;
  title: string;
  labels: string[];
  assignee: string | null;
}

export interface MatchReason {
  matched: boolean;
  reason: string;
}

export interface StartsModule {
  name: string;
  /** Schema of its params; strict. */
  params: z.ZodType<Record<string, unknown>>;
  /** How `explain` lists what it watches under wakes. */
  wake: string;
  /** The issue id it starts (SPEC §2: `issue-<n>`). */
  issueId(issue: StartsIssue): string;
  /** Whether params (already parsed) match an issue; `owner` is the repo owner. */
  matches(params: Record<string, unknown>, issue: StartsIssue, owner: string): boolean;
  /** `matches`, with why (for `policy match`). */
  explainMatch(params: Record<string, unknown>, issue: StartsIssue, owner: string): MatchReason;
  /** Higher wins when several policies match (SPEC §4.2: more labels beats fewer). */
  specificity(params: Record<string, unknown>): number;
  /** Whether some issue could match both param sets. */
  overlaps(a: Record<string, unknown>, b: Record<string, unknown>): boolean;
  /** A phrase naming one issue both param sets match ("an issue labelled …"), for the precedence refusal; called only when they overlap. */
  overlapExample(a: Record<string, unknown>, b: Record<string, unknown>): string;
  /** One line for `explain`, `match` and `check`. */
  describe(params: Record<string, unknown>): string;
}
