/**
 * After `run.ended` (NOTES.md, Live run 2, N1): a run's work stops at its end.
 *
 * - `flaiwheel end` from a claude run writes the story branch's head to `runs/<run>/head-at-end`, appends
 *   `run.ended`, then kills the run's process tree (itself included; src/util/proctree.ts): claude is waiting on that
 *   very command, so nothing runs after the end. The kill runs whenever `run.ended` was appended, even if the reply
 *   fails after. The cost is read from the transcript and the session file (src/adapters/harness-claude.ts).
 * - Every tick, before anything else for the issue, the reconciler kills the tree of any ended claude run still
 *   there (a backstop: the end command failed to, or the agent ran `end` in the background); so do a launch and a
 *   worktree action, right before they act (a run may have ended since the reconcile). While one is still there
 *   after a short wait, the runtime withholds the issue's worktree actions, action replays and launches; the kernel
 *   sees only the journal, so this is the runtime's input, not a kernel rule.
 * - A `make: $code` run's evidence is for the head at its end: the settle observes the branch at `head-at-end` until the run's
 *   evidence is recorded, and only then the real head; a commit that landed after the end shows as a new change
 *   after the evidence, with a line saying so.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runPid } from "../adapters/harness-claude.ts";
import { isDetached } from "../adapters/harness.ts";
import { last, runPhase, type History, type RunInfo } from "../kernel/history.ts";
import { gitRaw } from "../util/git.ts";
import { killTree, treeAlive } from "../util/proctree.ts";
import { storyBranch, type IssueContext } from "./context.ts";

/** How long the runtime waits for a killed ended run's group to go. */
export const ENDED_STOP_WAIT_MS = 1_000;

export function headAtEndPath(ctx: IssueContext, run: string): string {
  return join(ctx.paths.run(run).dir, "head-at-end");
}

/** The story branch's head commit, if the branch exists. */
export function branchHead(ctx: IssueContext): string | undefined {
  const r = gitRaw(["rev-parse", "--verify", "-q", `refs/heads/${storyBranch(ctx.issue)}^{commit}`], { cwd: ctx.repo });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

/** `flaiwheel end`, before `run.ended`: what the branch holds now is what the run did. */
export function recordHeadAtEnd(ctx: IssueContext, run: RunInfo): void {
  if (run.started?.data.workspace !== "worktree") return;
  const head = branchHead(ctx);
  if (head) writeFileSync(headAtEndPath(ctx, run.run), `${head}\n`);
}

/** `flaiwheel end`, after `run.ended`: a detached (claude) run's process tree is killed, this process with it. */
export function stopOwnRun(ctx: IssueContext, run: RunInfo): void {
  if (!isDetached(run.started?.data.harness)) return; // a run inside the tick (scripted): the tick waits for it
  const pid = runPid(ctx.paths.root, run.run);
  if (pid !== undefined) killTree(pid);
}

/** The ended detached (claude) runs of the issue whose tree is still there and not yet handled (no `done` marker). */
function endedTrees(ctx: IssueContext, h: History): { run: string; pid: number }[] {
  const out: { run: string; pid: number }[] = [];
  for (const r of h.runs) {
    if (runPhase(r) !== "ended" || !isDetached(r.started?.data.harness)) continue;
    if (existsSync(join(ctx.paths.run(r.run).dir, "done"))) continue;
    const pid = runPid(ctx.paths.root, r.run);
    if (pid !== undefined && treeAlive(pid)) out.push({ run: r.run, pid });
  }
  return out;
}

/**
 * Kill the process tree of every ended detached (claude) run of the issue that is still there and not yet handled (no
 * `done` marker, so a pid number reused since is never killed); wait up to ENDED_STOP_WAIT_MS. Returns the runs
 * still there: while any is, no worktree action is taken and no run launches.
 */
export function stopEndedRuns(ctx: IssueContext, h: History): string[] {
  const left = endedTrees(ctx, h);
  for (const l of left) killTree(l.pid);
  for (let waited = 0; waited < ENDED_STOP_WAIT_MS && left.some((l) => treeAlive(l.pid)); waited += 25) Bun.sleepSync(25);
  return left.filter((l) => treeAlive(l.pid)).map((l) => l.run);
}

/** How long a launch gives an ended run's tree to go by itself before the backstop kill (live run findings, 7). */
export const ENDED_GRACE_MS = 2_000;

/**
 * `stopEndedRuns` for a caller that can wait (a launch): a run that just wrote `run.ended` is usually being killed by
 * its own `flaiwheel end`, so its tree first gets up to `graceMs` to go; only what is left is killed, then waited
 * for up to ENDED_STOP_WAIT_MS. The waits yield to the event loop, so a killed child of this very process (a run
 * launched by an earlier tick of `watch`) is reaped meanwhile: an unreaped zombie still holds its group.
 */
export async function stopEndedRunsGently(ctx: IssueContext, h: History, graceMs = ENDED_GRACE_MS): Promise<string[]> {
  const trees = endedTrees(ctx, h);
  const gone = async (ms: number) => {
    for (let waited = 0; waited < ms && trees.some((l) => treeAlive(l.pid)); waited += 25) await Bun.sleep(25);
  };
  await gone(graceMs);
  const left = trees.filter((l) => treeAlive(l.pid));
  for (const l of left) killTree(l.pid);
  await gone(ENDED_STOP_WAIT_MS);
  return left.filter((l) => treeAlive(l.pid)).map((l) => l.run);
}

/**
 * The commit a `make: $code` run's evidence is for: the latest run worked in the worktree and ended ok, its
 * evidence isn't recorded yet, and its end recorded the head. Undefined otherwise (observe the branch's real head).
 */
export function evidenceHead(ctx: IssueContext, h: History): { run: string; head: string } | undefined {
  const r = last(h.runs);
  if (!r || r.end?.kind !== "ended" || r.end.status !== "ok" || r.started?.data.workspace !== "worktree") return undefined;
  const recorded = [...h.evidence.values()].some((list) => list.some((e) => e.data.run === r.run));
  if (recorded) return undefined;
  const file = headAtEndPath(ctx, r.run);
  if (!existsSync(file)) return undefined;
  const head = readFileSync(file, "utf8").trim();
  return /^[0-9a-f]{40,64}$/.test(head) ? { run: r.run, head } : undefined;
}
