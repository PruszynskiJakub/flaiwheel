/**
 * After `run.ended` (NOTES.md, Live run 2, N1): a run's work stops at its end.
 *
 * - `flaiwheel end` from a claude run writes the story branch's head to `runs/<run>/head-at-end`, appends
 *   `run.ended`, then kills the run's process tree (itself included; src/util/proctree.ts): claude is waiting on that
 *   very command, so nothing runs after the end. The kill runs whenever `run.ended` was appended, even if the reply
 *   fails after. The cost is read from the transcript and the session file (src/adapters/harness-claude.ts).
 * - Every tick, before anything else for the subject, the reconciler kills the tree of any ended claude run still
 *   there (a backstop: the end command failed to, or the agent ran `end` in the background); so do a launch and a
 *   worktree door, right before they act (a run may have ended since the reconcile). While one is still there
 *   after a short wait, the runtime withholds the subject's worktree doors, door replays and launches; the kernel
 *   sees only the journal, so this is the runtime's input, not a kernel rule.
 * - A builder's evidence is for the head at its end: the settle observes the branch at `head-at-end` until the run's
 *   evidence is recorded, and only then the real head; a commit that landed after the end shows as a new change
 *   after the evidence, with a line saying so.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runPid } from "../adapters/harness-claude.ts";
import { isDetached } from "../adapters/harness.ts";
import { last, runPhase, type History, type RunInfo } from "../kernel/history.ts";
import { capabilityOf } from "../schema/index.ts";
import { gitRaw } from "../util/git.ts";
import { killTree, treeAlive } from "../util/proctree.ts";
import { storyBranch, type SubjectContext } from "./context.ts";

/** How long the runtime waits for a killed ended run's group to go. */
export const ENDED_STOP_WAIT_MS = 1_000;

export function headAtEndPath(ctx: SubjectContext, run: string): string {
  return join(ctx.paths.runDir(run), "head-at-end");
}

/** The story branch's head commit, if the branch exists. */
export function branchHead(ctx: SubjectContext): string | undefined {
  const r = gitRaw(["rev-parse", "--verify", "-q", `refs/heads/${storyBranch(ctx.subject)}^{commit}`], { cwd: ctx.repo });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

/** `flaiwheel end`, before `run.ended`: what the branch holds now is what the run did. */
export function recordHeadAtEnd(ctx: SubjectContext, run: RunInfo): void {
  if (run.started?.data.runner !== "worktree") return;
  const head = branchHead(ctx);
  if (head) writeFileSync(headAtEndPath(ctx, run.run), `${head}\n`);
}

/** `flaiwheel end`, after `run.ended`: a detached (claude) run's process tree is killed, this process with it. */
export function stopOwnRun(ctx: SubjectContext, run: RunInfo): void {
  if (!isDetached(run.started?.data.harness)) return; // a run inside the tick (scripted): the tick waits for it
  const pid = runPid(ctx.paths.home, run.run);
  if (pid !== undefined) killTree(pid);
}

/**
 * Kill the process tree of every ended detached (claude) run of the subject that is still there and not yet handled (no
 * `done` marker, so a pid number reused since is never killed); wait up to ENDED_STOP_WAIT_MS. Returns the runs
 * still there: while any is, no worktree door crosses and no run launches.
 */
export function stopEndedRuns(ctx: SubjectContext, h: History): string[] {
  const left: { run: string; pid: number }[] = [];
  for (const r of h.runs) {
    if (runPhase(r) !== "ended" || !isDetached(r.started?.data.harness)) continue;
    if (existsSync(join(ctx.paths.runDir(r.run), "done"))) continue;
    const pid = runPid(ctx.paths.home, r.run);
    if (pid === undefined || !treeAlive(pid)) continue;
    killTree(pid);
    left.push({ run: r.run, pid });
  }
  for (let waited = 0; waited < ENDED_STOP_WAIT_MS && left.some((l) => treeAlive(l.pid)); waited += 25) Bun.sleepSync(25);
  return left.filter((l) => treeAlive(l.pid)).map((l) => l.run);
}

/**
 * The commit a builder's evidence is for: the latest run is a builder that ended ok, its evidence isn't recorded yet,
 * and its end recorded the head. Undefined otherwise (observe the branch's real head).
 */
export function evidenceHead(ctx: SubjectContext, h: History): { run: string; head: string } | undefined {
  const r = last(h.runs);
  if (!r || r.end?.kind !== "ended" || r.end.status !== "ok" || capabilityOf(r.capability) !== "builder") return undefined;
  const recorded = [...h.evidence.values()].some((list) => list.some((e) => e.data.class === "attested" && e.data.run === r.run));
  if (recorded) return undefined;
  const file = headAtEndPath(ctx, r.run);
  if (!existsSync(file)) return undefined;
  const head = readFileSync(file, "utf8").trim();
  return /^[0-9a-f]{40,64}$/.test(head) ? { run: r.run, head } : undefined;
}
