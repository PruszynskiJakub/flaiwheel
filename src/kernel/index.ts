/**
 * src/kernel is pure (SPEC §14): no IO, clock, environment or randomness. The purity test scans every file here.
 * Inputs: a subject's journal entries and its pinned graph; time only as `at` on entries and `now`.
 */
import type { Entry, FlatGraph } from "../schema/index.ts";
import { readHistory } from "./history.ts";

export { step, goalStates, formatDuration, producedGoalOf, waitsOnSubjects, type Action, type ActionType, type Now } from "./step.ts";
export { analyze, inputsOf, ownEvidenceHolds, skippedAtStart, type Analysis, type Failure, type GoalState, type Held, type Producing, type StateName } from "./states.ts";
export {
  readHistory,
  activeRun,
  openEscalation,
  lastApprovedEscalation,
  reworkCount,
  runPhase,
  subjectPhase,
  questions,
  openQuestions,
  escalationApprovedFor,
  SENSOR,
  type History,
  type RunInfo,
  type RunPhase,
  type SubjectPhase,
  type Question,
} from "./history.ts";
export { atVersions, branchValue, baseValue, currentVersions, productOf, valueText, type Branch, type Product } from "./products.ts";
export { openBlocking, openFindings } from "./findings.ts";

/** The graph a subject runs under: the latest `policy.migrated`, else the one `subject.started` pinned (SPEC §4.2). */
export function pinnedGraph(entries: readonly Entry[]): FlatGraph | undefined {
  return readHistory(entries).pinned;
}
