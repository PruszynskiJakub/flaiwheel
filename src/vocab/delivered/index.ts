/**
 * What an agent goal delivers (SPEC §5, §10.1): one module per key a policy names (`commits`, `findings`, `files`),
 * one registry line each. A goal's delivered modules decide what it makes, where its run works, what its brief's
 * Outputs say and what `end ok` checks; the executor never does. Pure: reading and hashing the files is ./index.io.ts.
 */
import type { FlatGoal, FlatGraph } from "../../schema/index.ts";
import type { DeliveredKey, DeliveredModule, DeliveredProblem, Makes, VersionRules } from "../types.ts";
import { commits, commitsHowToEnd } from "./commits.ts";
import { FINDINGS_FILE, findings } from "./findings.ts";
import { andList, files, namedFiles } from "./files.ts";

/** Registry: one line per key. */
export const DELIVERED: Readonly<Record<DeliveredKey, DeliveredModule>> = {
  commits,
  findings,
  files,
};

/** The modules a goal delivers by: `commits` or `findings` first (the goal's version is theirs), then `files`. */
export function deliveredOf(goal: FlatGoal): DeliveredModule[] {
  const d = goal.delivers ?? {};
  const out: DeliveredModule[] = [];
  if (d.commits) out.push(commits);
  if (d.findings) out.push(findings);
  if (d.files && d.files.length > 0) out.push(files);
  return out;
}

/** What a `by:` goal makes (SPEC §5): code with `commits`, a decision with `findings`, else text. */
export function makesOf(goal: FlatGoal): Makes {
  return deliveredOf(goal)[0]?.makes ?? "text";
}

/** The version rules of a `by:` goal: its first module's (the one its version is). */
export function deliveredRules(goal: FlatGoal): VersionRules {
  const m = deliveredOf(goal)[0] ?? files;
  return { makes: m.makes, reads: m.reads, ...(m.readsBase ? { readsBase: true } : {}), ...(m.implied ? { implied: m.implied } : {}) };
}

/** Where its run works (SPEC §10.1): the issue's worktree iff it commits, else a copy. */
export function workspaceOf(goal: FlatGoal): "worktree" | "copy" {
  return goal.delivers?.commits ? "worktree" : "copy";
}

/** Every file it delivers in `$FLAIWHEEL_OUT`, in order: `findings.json`, then its `files:`. */
export function deliveredFiles(goal: FlatGoal): string[] {
  return deliveredOf(goal).flatMap((m) => m.files(goal));
}

/** Its brief's Outputs lines (SPEC §10.2 section 2); none when it delivers no file. */
export function outputsOf(goal: FlatGoal): string[] {
  return deliveredOf(goal).flatMap((m) => m.outputLines(goal));
}

/** The checks on a `commits: true` goal's code: what its run runs before `end ok` (its How to end, its Stop reason). */
export function checksOnCode(graph: FlatGraph): string[] {
  const code = new Set(graph.goals.filter((g) => g.keyword === "by" && g.delivers?.commits).map((g) => g.name));
  return graph.goals.filter((g) => g.keyword === "check" && g.on.some((t) => code.has(t))).map((g) => g.target);
}

/** Its first How to end line (SPEC §10.2 section 6), also the Stop hook's reason (SPEC §10.6). */
export function howToEndOf(goal: FlatGoal, checksOnCode: readonly string[]): string {
  const mods = deliveredOf(goal);
  const extra = namedFiles(goal);
  const first = mods[0];
  if (!first) return "`flaiwheel end ok --note '<what you did>'`.";
  if (first.key === "commits" && extra.length > 0) return commitsHowToEnd(checksOnCode, extra);
  if (first.key === "findings" && extra.length > 0) {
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

export { codeEvidence, commits, failedSummary, type BranchVersions } from "./commits.ts";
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
