/**
 * src/kernel is pure (SPEC §7, §14): no IO, clock, environment or randomness. The purity test scans every file here.
 * Inputs: an issue's journal entries and its pinned graph; time only as `at` on entries and `now`.
 */
import type { Entry, FlatGraph } from "../schema/index.ts";
import { readHistory } from "./history.ts";

export {
  step,
  isIdle,
  finishedPolicy,
  deriveStates,
  goalStates,
  evidenceRule,
  formatDuration,
  type Move,
  type MoveKind,
  type Now,
} from "./step.ts";
export {
  analyze,
  codeGoalOf,
  dueText,
  ownEvidenceHolds,
  rejectionRework,
  type Analysis,
  type Due,
  type Failure,
  type FailurePhase,
  type GoalState,
  type Held,
  type Producing,
  type StateName,
} from "./states.ts";
export {
  readHistory,
  activeRun,
  openEscalation,
  escalationDecision,
  escalationState,
  lastApprovedEscalation,
  countsStartAgainAt,
  reworkCount,
  issueRuns,
  runsUnder,
  runPhase,
  runStatus,
  issuePhase,
  questions,
  openQuestions,
  escalationApprovedFor,
  latestObserved,
  isUnlisted,
  leftTheList,
  UNLISTED,
  OBSERVED,
  type History,
  type RunInfo,
  type RunEnd,
  type RunStatus,
  type RunPhase,
  type IssuePhase,
  type Question,
  type QuestionPhase,
  type EscalationState,
} from "./history.ts";
export {
  atVersions,
  baseValue,
  branchValue,
  currentVersions,
  actionOf,
  firstChange,
  madeBy,
  makesOfGoal,
  waitOf,
  receiptId,
  targetVersion,
  valueText,
  versionKeyText,
  type Branch,
  type Made,
} from "./versions.ts";
export { openBlocking, openFindings } from "./findings.ts";
export { takings, lastUndone, pendingUndo, requested, undoneSince } from "./undo.ts";

/** The graph an issue runs under: the latest `policy.migrated` or `policy.swapped`, else the one `issue.started` pinned. */
export function pinnedGraph(entries: readonly Entry[]): FlatGraph | undefined {
  return readHistory(entries).pinned;
}
