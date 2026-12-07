/**
 * Launch (SPEC §12 step 4) for one issue: the planned run, if none is live: pick the executor (the first definition
 * its `by:` name resolves to whose harness is built and available, SPEC §10.3), prepare its workspace (the issue's
 * worktree for a `commits: true` goal, else a copy at the code's head or the base, §10.1), empty its `out/`, write
 * its input files and the brief (§10.2; a brief over 8 KB is refused: `cannot launch`, nothing in the journal, the
 * run stays planned), `run.started` with the versions it sees, start the harness. A synchronous harness (scripted)
 * runs inside the tick, so the launcher does the reconciler's job for it: `run.stopped` at the time limit,
 * `run.crashed` when the process exits without `run.ended`.
 */
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Harness } from "../adapters/harness.ts";
import { JournalConflict } from "../journal/index.ts";
import { harnessEntry } from "../adapters/registry.ts";
import { baseValue, goalStates, issuePhase, openEscalation, readHistory, runPhase } from "../kernel/index.ts";
import { last } from "../kernel/history.ts";
import { resolveExecutor, type ResolvedExecutor } from "../loader/index.ts";
import { workspaceOf } from "../vocab/index.ts";
import { ensureDir, removePath, writeFileAtomic } from "../util/fs.ts";
import { ensureWorktree } from "../util/worktree.ts";
import { briefTooBig, prepareRun } from "./brief.ts";
import { readsCode, writeInputs } from "./inputs.ts";
import { stopEndedRuns } from "./ended.ts";
import { baseRef, storyBranch, type IssueContext } from "./context.ts";
import { CLI_PATH, type Env, type Runtime } from "./repo.ts";
import { codeHead, dropCopy, makeCopy } from "./workspace.ts";

/** The harness a definition names, from the harness registry; undefined for a name it has no line for. */
export function harnessFor(rt: Runtime, name: string, model?: string): Harness | undefined {
  return harnessEntry(name)?.build({ repo: rt.repo, env: rt.env }, model);
}

/** The first definition of the chain whose harness is built and available, or why none is (SPEC §10.3). */
export function pickExecutor(rt: Runtime, byName: string): { def: ResolvedExecutor; harness: Harness } | { reasons: string[] } {
  const r = resolveExecutor(rt.config.executors, byName);
  if (!r.ok) return { reasons: [r.message] };
  const reasons: string[] = [];
  for (const def of r.chain) {
    const harness = harnessFor(rt, def.harness, def.model ?? undefined);
    if (!harness) reasons.push(`${def.entry}: no harness ${def.harness}`);
    else if (!harness.available()) reasons.push(`${def.entry}: ${harness.unavailableReason()}`);
    else return { def, harness };
  }
  return { reasons };
}

/** Run markers a run never inherits from the runtime's env (it gets its own). */
const DROPPED = /^(FLAIWHEEL_(RUN|ISSUE|BRIEF|OUT|CHECK|REPO|STATE)|CLAUDECODE|CLAUDE_CODE_.*)$/;

/**
 * The run's env (SPEC §10.3): the runtime's env as is (minus another run's markers), `FLAIWHEEL_STATE`, `RUN`,
 * `ISSUE`, `BRIEF`, `OUT`, and the shim first on PATH. It doesn't name the home: the shim carries it.
 */
export function runEnv(rt: Runtime, ctx: IssueContext, run: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(rt.env as Env)) if (v !== undefined && !DROPPED.test(k)) env[k] = v;
  const p = rt.paths.run(run);
  return {
    ...env,
    FLAIWHEEL_STATE: rt.paths.root,
    FLAIWHEEL_RUN: run,
    FLAIWHEEL_ISSUE: ctx.issue,
    FLAIWHEEL_BRIEF: p.brief,
    FLAIWHEEL_OUT: p.out,
    PATH: `${p.bin}:${env.PATH ?? "/usr/bin:/bin"}`,
  };
}

/**
 * `runs/<run>/bin/flaiwheel`: the CLI, for the agent and for anything it starts; it names the home
 * (`FLAIWHEEL_REPO`), which the run's env doesn't. Read-only, since whatever it holds runs on every agent command.
 */
function writeShim(rt: Runtime, binDir: string): void {
  ensureDir(binDir);
  const shim = join(binDir, "flaiwheel");
  if (existsSync(shim)) chmodSync(shim, 0o755); // a launch tried again after a JournalConflict
  writeFileSync(shim, `#!/bin/sh\nFLAIWHEEL_REPO=${JSON.stringify(rt.repo)} exec ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI_PATH)} "$@"\n`);
  chmodSync(shim, 0o555);
}

export interface LaunchIo {
  /** One output line (an agent's lines come indented with `  | `). */
  print(line: string): void;
  /** A line that repeats every tick until someone acts (a launch that can't happen): it doesn't count. */
  note(line: string): void;
  /** Print the issue's entries appended since the last flush. */
  flush(): void;
}

/** Launch the issue's planned run, if any and none is live; returns whether a run was launched. */
export async function launchIssue(rt: Runtime, ctx: IssueContext, io: LaunchIo, attempt = 0): Promise<boolean> {
  ctx.journal.reload(); // an owner command may have written since the settle
  io.flush();
  const h = readHistory(ctx.journal.entries);
  const graph = h.pinned;
  if (!graph || issuePhase(h) !== "open" || openEscalation(h)) return false;
  const r = last(h.runs);
  if (!r || runPhase(r) !== "planned") return false;
  const goal = graph.goals.find((g) => g.name === r.goal);
  if (!goal || goal.keyword !== "by") {
    io.note(`cannot launch ${r.run}: ${r.goal} is not an agent goal of the pinned graph`);
    return false;
  }

  const picked = pickExecutor(rt, goal.target);
  if ("reasons" in picked) {
    io.note(`cannot launch ${r.run}: no executor can run ${goal.name} (${picked.reasons.join("; ")})`);
    return false;
  }
  const { def, harness } = picked;
  // two runs never share a workspace: an ended run's group is killed first
  const lingering = stopEndedRuns(ctx, h);
  if (lingering.length > 0) {
    io.note(`cannot launch ${r.run}: ${lingering[0]} ended and its process is still there`);
    return false;
  }

  const workspace = workspaceOf(goal);
  const p = ctx.paths.run(r.run);
  let cwd = "";
  let started: { seq: number } | undefined;
  let conflict = false;
  // a launch that fails before `run.started` drops the copy it made: no run owns it
  try {
    if (workspace === "worktree") cwd = ensureWorktree(ctx.repo, ctx.paths.worktree(ctx.issue), storyBranch(ctx.issue), baseRef(ctx));
    else cwd = makeCopy(ctx, r.run, readsCode(graph, goal) ? codeHead(ctx) : (baseValue(h) ?? baseRef(ctx)), baseValue(h) ?? baseRef(ctx));

    const versions = goalStates(ctx.journal.entries, graph).get(goal.name)?.versions ?? {};
    writeShim(rt, p.bin);
    removePath(p.out);
    ensureDir(p.out);
    // the brief and its input files from one state (SPEC §10.2); past 8 KB nothing is cut: the launch is refused
    const { brief, inputs } = prepareRun(rt, ctx, r, cwd);
    const tooBig = briefTooBig(r.run, brief);
    if (tooBig) {
      dropCopy(ctx, r.run);
      io.note(tooBig);
      return false;
    }
    writeInputs(p.inputs, inputs);
    writeFileAtomic(p.brief, brief);

    try {
      started = ctx.journal.append("runtime", {
        kind: "run.started",
        data: { run: r.run, goal: goal.name, executor: goal.target, harness: def.harness, model: def.model, workspace, cwd, versions },
      });
    } catch (err) {
      if (!(err instanceof JournalConflict) || attempt >= 2) throw err;
      conflict = true;
    }
  } catch (err) {
    dropCopy(ctx, r.run);
    throw err;
  }
  if (!started || conflict) {
    // an owner command wrote since the reload: decide again from the journal as it is now
    dropCopy(ctx, r.run);
    return launchIssue(rt, ctx, io, attempt + 1);
  }
  io.flush();

  const timeoutMs = graph.limits.time;
  let result;
  try {
    result = await harness.start({
      run: r.run,
      issue: ctx.issue,
      goal: goal.name,
      workspace,
      cwd,
      env: runEnv(rt, ctx, r.run),
      state: rt.paths.root,
      home: rt.repo,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      onOutput: (l) => io.print(`  | ${l}`),
    });
  } catch (err) {
    io.print(`  | [agent ${r.run} failed to start: ${err instanceof Error ? err.message : String(err)}]`);
    result = { exitCode: null, detached: false };
  }
  // a detached run (claude) still works in its copy: the reconciler drops it once the run is over
  if (!result.detached) dropCopy(ctx, r.run);
  ctx.journal.reload();
  const after = readHistory(ctx.journal.entries).runById.get(r.run);
  const ended = after !== undefined && runPhase(after) === "ended";
  // the timer may fire just after the run wrote `run.ended`: then it ended, and nothing says it was stopped
  if (result.timedOut && !ended) io.print(`  | killed at the run time limit (${timeoutMs} ms)`);
  else if (!result.detached) io.print(`  | [agent ${r.run} exited ${result.exitCode ?? "by signal"}]`);
  io.flush();
  if (result.detached) return true;
  for (let i = 0; i < 3; i++) {
    const after = readHistory(ctx.journal.entries).runById.get(r.run);
    if (after?.end) break;
    try {
      if (result.timedOut) ctx.journal.append("runtime", { kind: "run.stopped", data: { run: r.run, reason: "time" } });
      else ctx.journal.append("runtime", { kind: "run.crashed", data: { run: r.run } });
    } catch (err) {
      if (!(err instanceof JournalConflict)) throw err;
      ctx.journal.reload(); // an owner command wrote meanwhile; the run is still without an end
    }
    io.flush();
  }
  return true;
}
