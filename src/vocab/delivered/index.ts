/**
 * What an AI goal makes (SPEC §5, §10.1): one module per kind of thing `make:` names (`$code`, `$findings`, file
 * names), one registry line each. A goal's delivered modules decide what it makes, where its run works, what its brief's
 * Outputs say and what `end ok` checks; the executor never does. Pure: reading and hashing the files is ./index.io.ts.
 */
import type { FlatGoal, FlatGraph } from "../../schema/index.ts";
import type { DeliveredKey, DeliveredModule, DeliveredProblem, Makes } from "../types.ts";
import { code, codeHowToEnd } from "./code.ts";
import { FINDINGS_FILE, findings } from "./findings.ts";
import { andList, files, namedFiles } from "./files.ts";

/** Registry: one line per key. */
export const DELIVERED: Readonly<Record<DeliveredKey, DeliveredModule>> = {
  $code: code,
  $findings: findings,
  files,
};

type MakeShape = Pick<FlatGoal, "make">;

/** Whether an AI goal makes `$code`. */
export function makesCode(goal: MakeShape): boolean {
  return goal.make?.includes("$code") ?? false;
}

/** Whether an AI goal makes `$findings`. */
export function makesFindings(goal: MakeShape): boolean {
  return goal.make?.includes("$findings") ?? false;
}

/** The modules a goal's `make:` names: `$code` or `$findings` first (the goal's version is theirs), then the files. */
export function deliveredOf(goal: MakeShape): DeliveredModule[] {
  const out: DeliveredModule[] = [];
  if (makesCode(goal)) out.push(code);
  if (makesFindings(goal)) out.push(findings);
  if (namedFiles(goal).length > 0) out.push(files);
  return out;
}

/** What an AI goal makes (SPEC §5): code with `$code`, a decision with `$findings`, else text. */
export function makesOf(goal: MakeShape): Makes {
  return deliveredOf(goal)[0]?.makes ?? "text";
}

/** The module an AI goal's version and `redo-when:` rule are: its first. */
export function primaryOf(goal: MakeShape): DeliveredModule {
  return deliveredOf(goal)[0] ?? files;
}

/** Where its run works (SPEC §10.1): the issue's worktree iff it makes `$code`, else a copy. */
export function workspaceOf(goal: MakeShape): "worktree" | "copy" {
  return makesCode(goal) ? "worktree" : "copy";
}

/** Every file it delivers in `$FLAIWHEEL_OUT`, in order: `findings.json`, then the files its `make:` names. */
export function deliveredFiles(goal: FlatGoal): string[] {
  return deliveredOf(goal).flatMap((m) => m.files(goal));
}

/** Its brief's Outputs lines (SPEC §10.2 section 2); none when it delivers no file. */
export function outputsOf(goal: FlatGoal): string[] {
  return deliveredOf(goal).flatMap((m) => m.outputLines(goal));
}

/**
 * The checks on a `make: $code` goal's code: what its run runs before `end ok` (its How to end, its Stop reason).
 * Every check is on the code (its `redo-when:` is `$files`), so these are the graph's checks, in graph order.
 */
export function checksOnCode(graph: FlatGraph): string[] {
  return graph.goals.filter((g) => g.kind === "check").map((g) => g.target);
}

/** Its first How to end line (SPEC §10.2 section 6), also the Stop hook's reason (SPEC §10.6). */
export function howToEndOf(goal: FlatGoal, checksOnCode: readonly string[]): string {
  const mods = deliveredOf(goal);
  const extra = namedFiles(goal);
  const first = mods[0];
  if (!first) return "`flaiwheel end ok --note '<what you did>'`.";
  if (first.key === "$code" && extra.length > 0) return codeHowToEnd(checksOnCode, extra);
  if (first.key === "$findings" && extra.length > 0) {
    return `When ${andList([FINDINGS_FILE, ...extra])} are written: \`flaiwheel end ok --note '<what you checked>'\`.`;
  }
  return first.howToEnd(goal, checksOnCode);
}

/** Every problem `end ok` refuses for the goal's files (SPEC §10.1); a file it doesn't name is never read. */
export function checkDelivered(
  goal: FlatGoal,
  bytes: Readonly<Record<string, Uint8Array | undefined>>,
  ctx: { openFids: ReadonlySet<string> },
): DeliveredProblem[] {
  return deliveredOf(goal).flatMap((m) => m.check(goal, bytes, ctx));
}

/** One refusal line (SPEC §10.1): `path` is the file's full path, `<state>/runs/<run>/out/<file>`. */
export function refusalLine(path: string, p: DeliveredProblem): string {
  return `refused: end ok: ${path} ${p.problem}; expected ${p.expected}`;
}

export { codeEvidence, code, failedSummary, type BranchVersions } from "./code.ts";
export {
  FINDINGS_EXAMPLE,
  FINDINGS_FILE,
  FINDINGS_SHAPE,
  FindingsJson,
  findings,
  findingsEntries,
  findingsEvidence,
  nextFid,
  openOf,
  parseFindings,
  type FindingEntry,
} from "./findings.ts";
export { FILE_SHAPE, andList, files, namedFiles, outputLine, textEvidence } from "./files.ts";
