/**
 * Launch (SPEC §12 step 4) for one issue: the planned run, if none is live: pick the executor (the first definition
 * its `by:` name resolves to whose harness is built and available, SPEC §10.3), prepare its workspace (the issue's
 * worktree for a `make: $code` goal, else a copy at the code's head or the base, §10.1), run repo.yaml's `setup:`
 * in it (ruling R19: before the run's time starts; a failure is recorded on `run.started`), empty its `out/`, write
 * its input files and the brief (§10.2; a brief over 8 KB is refused: `cannot launch`, nothing in the journal, the
 * run stays planned) and the harness's own files (claude: the hook settings), `run.started` with the versions it
 * sees, start the harness. A synchronous harness (scripted) runs inside the tick, so the launcher does the
 * reconciler's job for it: `run.stopped` at the time limit, `run.crashed` when the process exits without
 * `run.ended`; and only then is the issue settled again (the caller's, on `returned`).
 */
import { chmodSync, existsSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { Harness, RunSpec } from "../adapters/harness.ts";
import { JournalConflict } from "../journal/index.ts";
import { harnessEntry } from "../adapters/registry.ts";
import { baseValue, finishedPolicy, goalStates, isIdle, issuePhase, openEscalation, readHistory, runPhase } from "../kernel/index.ts";
import { last } from "../kernel/history.ts";
import { resolveExecutor, type ResolvedExecutor } from "../loader/index.ts";
import { workspaceOf } from "../vocab/index.ts";
import { ensureDir, removePath, writeFileAtomic } from "../util/fs.ts";
import { BRIEF_LIMIT, buildBrief } from "./brief.ts";
import { readRunState, writeInputs } from "./inputs.ts";
import { stopEndedRunsGently } from "./ended.ts";
import { baseRef, type IssueContext } from "./context.ts";
import { CLI_PATH, type Env, type Runtime } from "./repo.ts";
import { dropCopy, ensureIssueWorktree, makeCopy, setupTree } from "./workspace.ts";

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

/**
 * What a run never inherits from the runtime's env: whatever names the home (SPEC §10.3: the shim carries it).
 * The run's own markers are set below, over any the runtime had.
 */
const NAMES_HOME = new Set(["FLAIWHEEL_REPO", "FLAIWHEEL_HOME"]);

/**
 * The run's env (SPEC §10.3): the user's env as is, nothing removed but what names the home, plus
 * `FLAIWHEEL_STATE`, `RUN`, `ISSUE`, `BRIEF`, `OUT`, the shim first on PATH, and `TMPDIR`, `TMP` and `TEMP` set to the
 * run's `tmp/` over the user's, for every harness. (The claude adapter removes the
 * calling session's `CLAUDECODE` / `CLAUDE_CODE_*` itself.)
 */
export function runEnv(rt: Runtime, ctx: IssueContext, run: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(rt.env as Env)) if (v !== undefined && !NAMES_HOME.has(k)) env[k] = v;
  const p = rt.paths.run(run);
  return {
    ...env,
    FLAIWHEEL_STATE: rt.paths.root,
    FLAIWHEEL_RUN: run,
    FLAIWHEEL_ISSUE: ctx.issue,
    FLAIWHEEL_BRIEF: p.brief,
    FLAIWHEEL_OUT: p.out,
    PATH: `${p.bin}:${env.PATH ?? "/usr/bin:/bin"}`,
    TMPDIR: p.tmp,
    TMP: p.tmp,
    TEMP: p.tmp,
  };
}

/**
 * `runs/<run>/bin/flaiwheel`: the CLI, for the agent and for anything it starts; it names the home
 * (`FLAIWHEEL_REPO`), which the run's env doesn't. Read-only, since whatever it holds runs on every agent command.
 */
export function writeShim(home: string, shim: string): void {
  ensureDir(dirname(shim));
  if (existsSync(shim)) chmodSync(shim, 0o755); // a launch tried again after a JournalConflict
  writeFileSync(shim, `#!/bin/sh\nFLAIWHEEL_REPO=${shQuote(home)} exec ${shQuote(process.execPath)} ${shQuote(CLI_PATH)} "$@"\n`);
  chmodSync(shim, 0o555);
}

/** A word for `sh`, single-quoted: nothing in it is expanded. */
function shQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

export interface LaunchIo {
  /** One output line (an agent's lines come indented with `  | `). */
  print(line: string): void;
  /** A line that repeats every tick until someone acts (a launch that can't happen): it doesn't count. */
  note(line: string): void;
  /** Print the issue's entries appended since the last flush. */
  flush(): void;
}

/**
 * What a launch did: `none` (nothing launched), `detached` (a run started that goes on after the tick: the
 * reconciler watches it), `returned` (a synchronous run started and returned: settle the issue again, SPEC §12).
 */
export type Launched = "none" | "detached" | "returned";

/** Whether the journal as it is now still plans `run` of `goal` at `versions`: then its launch stands. */
function stillPlanned(ctx: IssueContext, run: string, goal: string, versions: Record<string, string>): boolean {
  const h = readHistory(ctx.journal.entries);
  const graph = h.pinned;
  if (!graph || issuePhase(h) !== "open" || openEscalation(h) || isIdle(h)) return false;
  const r = last(h.runs);
  if (!r || r.run !== run || r.goal !== goal || runPhase(r) !== "planned") return false;
  const now = goalStates(ctx.journal.entries, graph).get(goal)?.versions ?? {};
  const keys = Object.keys(versions);
  return keys.length === Object.keys(now).length && keys.every((k) => now[k] === versions[k]);
}

/** Launch the issue's planned run, if any and none is live. */
export async function launchIssue(rt: Runtime, ctx: IssueContext, io: LaunchIo, attempt = 0): Promise<Launched> {
  ctx.journal.reload(); // an owner command may have written since the settle
  io.flush();
  const h = readHistory(ctx.journal.entries);
  const graph = h.pinned;
  if (!graph || issuePhase(h) !== "open" || openEscalation(h) || isIdle(h) || finishedPolicy(ctx.journal.entries, graph)) return "none";
  const r = last(h.runs);
  if (!r || runPhase(r) !== "planned") return "none";
  const goal = graph.goals.find((g) => g.name === r.goal);
  if (!goal || goal.kind !== "ai") {
    io.note(`cannot launch ${r.run}: ${r.goal} is not an AI goal of the pinned graph`);
    return "none";
  }

  const picked = pickExecutor(rt, goal.target);
  if ("reasons" in picked) {
    io.note(`cannot launch ${r.run}: no executor can run ${goal.name} (${picked.reasons.join("; ")})`);
    return "none";
  }
  const { def, harness } = picked;
  // two runs never share a workspace: an ended run's tree gets a short grace to go, then is killed
  const lingering = await stopEndedRunsGently(ctx, h);
  if (lingering.length > 0) {
    io.note(`cannot launch ${r.run}: ${lingering[0]} ended and its process is still there`);
    return "none";
  }

  const workspace = workspaceOf(goal);
  const p = ctx.paths.run(r.run);
  const timeoutMs = graph.limits.time;
  const spec = (cwd: string): RunSpec => ({
    run: r.run,
    issue: ctx.issue,
    goal: goal.name,
    executor: goal.target,
    harness: def.harness,
    model: def.model,
    workspace,
    cwd,
    brief: p.brief,
    env: runEnv(rt, ctx, r.run),
    paths: p,
    state: rt.paths.root,
    home: rt.repo,
    ...(timeoutMs !== undefined ? { timeMs: timeoutMs } : {}),
    onOutput: (l) => io.print(`  | ${l}`),
  });
  let cwd = "";
  let started: { seq: number } | undefined;
  let conflict = false;
  // a launch that fails before `run.started` drops the copy it made: no run owns it
  try {
    // a copy at the branch head, or at the base when the issue has no branch yet (SPEC §10.1)
    if (workspace === "worktree") cwd = ensureIssueWorktree(ctx);
    else cwd = makeCopy(ctx, r.run, baseValue(h) ?? baseRef(ctx)).cwd;
    // the run's TMPDIR, before setup and the harness use it; kept after the run
    ensureDir(p.tmp);
    // repo.yaml's `setup:` before anything runs in it (ruling R19): a failure is recorded and said, the run still launches
    const setup = setupTree(ctx, r.run, cwd, runEnv(rt, ctx, r.run));

    const versions = goalStates(ctx.journal.entries, graph).get(goal.name)?.versions ?? {};
    writeShim(rt.repo, p.shim);
    removePath(p.out);
    ensureDir(p.out);
    // the brief and its input files from one state (SPEC §10.2); past 8 KB nothing is cut: the launch is refused
    const state = readRunState(rt, ctx, r, cwd, setup);
    const brief = buildBrief(state);
    if (!brief.ok) {
      dropCopy(ctx, r.run);
      io.note(`cannot launch ${r.run}: the brief is ${brief.bytes} bytes, over 8 KB (${BRIEF_LIMIT})`);
      return "none";
    }
    writeInputs(rt, state);
    writeFileAtomic(p.brief, brief.text);
    // the harness's own files (claude: the hook settings) before `run.started` (SPEC §12 step 4)
    harness.prepare?.(spec(cwd));

    // a conflict redoes only the append while the decision holds: the copy and its setup stay (SPEC §12 step 4)
    for (let i = attempt; ; i++) {
      try {
        started = ctx.journal.append("runtime", {
          kind: "run.started",
          data: { run: r.run, goal: goal.name, executor: goal.target, harness: def.harness, model: def.model, workspace, cwd, versions, ...(setup ? { setup } : {}) },
        });
        break;
      } catch (err) {
        if (!(err instanceof JournalConflict) || i >= 2) throw err;
        ctx.journal.reload();
        if (!stillPlanned(ctx, r.run, goal.name, versions)) {
          conflict = true;
          break;
        }
      }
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

  let result;
  try {
    result = await harness.start(spec(cwd));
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
  if (result.detached) return "detached";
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
  return "returned";
}
