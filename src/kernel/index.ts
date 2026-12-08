/**
 * src/kernel is pure (SPEC §7, §14): no IO, clock, environment or randomness. The purity test scans every file here.
 * Inputs: an issue's journal entries and its pinned graph; time only as `at` on entries and `now`.
 */
import type { Entry, FlatGraph } from "../schema/index.ts";
import { readHistory } from "./history.ts";

export {
  step,
  deriveStates,
  goalStates,
  evidenceRule,
  formatDuration,
  type Action,
  type ActionKind,
  type Now,
} from "./step.ts";
export {
  analyze,
  inputsOf,
  ownEvidenceHolds,
  rejectionRework,
  skippedAtStart,
  type Analysis,
  type Failure,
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
  lastApprovedEscalation,
  reworkCount,
  runPhase,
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
} from "./history.ts";
export {
  atVersions,
  baseValue,
  branchValue,
  currentVersions,
  doorOf,
  firstChange,
  madeBy,
  observationOf,
  receiptId,
  rulesOf,
  valueText,
  viewOf,
  type Branch,
  type Made,
  type Rules,
} from "./versions.ts";
export { openBlocking, openFindings } from "./findings.ts";
export { crossings, lastUndone, pendingUndo, requested, undoneSince } from "./undo.ts";

/** The graph an issue runs under: the latest `policy.migrated`, else the one `issue.started` pinned (SPEC §4.2). */
export function pinnedGraph(entries: readonly Entry[]): FlatGraph | undefined {
  return readHistory(entries).pinned;
}
