/**
 * Launch (SPEC §12 step 4) for one subject: the planned run, if none is live: prepare its runner (the subject's
 * worktree for a builder, a read-only snapshot for a judge, the subject folder for a writer or decider), write the
 * brief, `run.started` with the versions it sees, start the harness. A synchronous harness (scripted) runs inside
 * the tick, so the launcher does the reconciler's job for it: `run.stopped` at the time limit, `run.crashed` when
 * the process exits without `run.ended`.
 */
import { chmodSync, existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Harness } from "../adapters/harness.ts";
import { JournalConflict } from "../journal/index.ts";
import { ScriptedHarness } from "../adapters/harness-scripted.ts";
import { ClaudeHarness, groupAlive, runPid } from "../adapters/harness-claude.ts";
import { baseValue, goalStates, openEscalation, producedGoalOf, readHistory, type History } from "../kernel/index.ts";
import { last } from "../kernel/history.ts";
import { staffLine } from "../loader/index.ts";
import { capabilityOf } from "../schema/index.ts";
import { CAPABILITY_MODULES } from "../vocab/index.ts";
import { ensureDir, writeFileAtomic } from "../util/fs.ts";
import { git, gitRaw } from "../util/git.ts";
import { dropWorktree, ensureWorktree } from "../util/worktree.ts";
import { buildBrief } from "./brief.ts";
import { baseRef, storyBranch, type SubjectContext } from "./context.ts";
import { CLI_PATH, type Env, type Runtime } from "./repo.ts";

/** Where the scripted harness reads its scripts: `FLAIWHEEL_AGENTS`, else `.flaiwheel/agents.json` in the repo. */
export function agentsPath(rt: Runtime): string {
  return rt.env.FLAIWHEEL_AGENTS || join(rt.repo, ".flaiwheel", "agents.json");
}

/** The harness a crew line names. `FLAIWHEEL_CLAUDE` names the claude binary (default `claude` on PATH). */
export function harnessFor(rt: Runtime, name: string, model?: string): Harness | undefined {
  if (name === "scripted") return new ScriptedHarness(agentsPath(rt));
  if (name === "claude") return new ClaudeHarness(model, rt.env.FLAIWHEEL_CLAUDE || "claude");
  return undefined;
}

const DROPPED = /^(FLAIWHEEL_(RUN|SUBJECT|BRIEF|CHECK|REPO|HOME|CLAUDE)|CLAUDECODE|CLAUDE_CODE_.*)$/;

/** The run's env (SPEC §10.3): the runtime's env without another identity, `FLAIWHEEL_*`, the shim first on PATH. */
export function runEnv(rt: Runtime, ctx: SubjectContext, run: string, binDir: string): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(rt.env as Env)) if (v !== undefined && !DROPPED.test(k)) env[k] = v;
  return {
    ...env,
    FLAIWHEEL_HOME: rt.paths.home,
    FLAIWHEEL_RUN: run,
    FLAIWHEEL_SUBJECT: ctx.subject,
    FLAIWHEEL_REPO: rt.repo,
    FLAIWHEEL_BRIEF: rt.paths.brief(run),
    PATH: `${binDir}:${env.PATH ?? "/usr/bin:/bin"}`,
  };
}

/**
 * `runs/<run>/bin/flaiwheel`: the CLI, for the agent and for anything it starts. Read-only, and in a folder no
 * non-builder run can write to (src/adapters/harness-claude.ts), since whatever it holds runs on every agent command.
 */
function writeShim(binDir: string): void {
  ensureDir(binDir);
  const shim = join(binDir, "flaiwheel");
  if (existsSync(shim)) chmodSync(shim, 0o755); // a launch tried again after a JournalConflict
  writeFileSync(shim, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI_PATH)} "$@"\n`);
  chmodSync(shim, 0o555);
}

/** `runs/<run>/diff.patch`: the diff a judge reviews, the snapshot's head against the base, read-only. */
function writeDiff(ctx: SubjectContext, h: History, run: string, snapshot: string): void {
  const base = baseValue(h) ?? baseRef(ctx);
  const r = gitRaw(["diff", "--no-color", "--no-ext-diff", `${base}...HEAD`], { cwd: snapshot });
  const file = ctx.paths.diff(run);
  if (existsSync(file)) chmodSync(file, 0o644);
  writeFileSync(file, r.code === 0 ? r.stdout : `(git diff failed: ${r.stderr.trim()})\n`);
  chmodSync(file, 0o444);
}

/** How long a launch waits, inside the tick, for an ended run's process to exit by itself. */
export const ENDED_RUN_WAIT_MS = 5_000;
/** How long after its `run.ended` an ended run's process may go on before the next launch kills it. */
export const ENDED_RUN_GRACE_MS = 60_000;

/**
 * A detached run that has ended but whose process is still there must not share a runner with the next run. After
 * `flaiwheel end ok` claude still takes a model turn to write its result (output.json, the run's cost), so its
 * process is first given time to exit by itself: up to ENDED_RUN_WAIT_MS inside the tick, then, while its
 * `run.ended` is younger than ENDED_RUN_GRACE_MS, the launch waits for a later tick. Past the grace (a tool it
 * started still going) its group is killed. Only runs the reconciler hasn't seen gone yet (no `done` marker), so a
 * pid number reused since is never killed. Returns undefined when the runner is free, else why the launch waits.
 */
async function stopEndedRuns(ctx: SubjectContext, h: History, now: () => number): Promise<string | undefined> {
  const lingering: { run: string; pid: number; endedAt: number }[] = [];
  for (const r of h.runs) {
    if (!r.started || !r.end || r.started.data.harness !== "claude") continue;
    if (existsSync(join(ctx.paths.runDir(r.run), "done"))) continue;
    const pid = runPid(ctx.paths.home, r.run);
    if (pid === undefined || !groupAlive(pid)) continue;
    lingering.push({ run: r.run, pid, endedAt: Date.parse(h.entries[r.end.seq - 1]!.at) });
  }
  if (lingering.length === 0) return undefined;
  for (let waited = 0; waited < ENDED_RUN_WAIT_MS && lingering.some((l) => groupAlive(l.pid)); waited += 50) await Bun.sleep(50);
  const left = lingering.filter((l) => groupAlive(l.pid));
  const finishing = left.find((l) => !(now() - l.endedAt >= ENDED_RUN_GRACE_MS));
  if (finishing) return `${finishing.run} ended and its process is still finishing; it launches once that exits`;
  for (const l of left) {
    try {
      process.kill(-l.pid, "SIGKILL");
    } catch {
      // gone meanwhile
    }
  }
  for (let i = 0; i < 40 && left.some((l) => groupAlive(l.pid)); i++) await Bun.sleep(25);
  return left.some((l) => groupAlive(l.pid)) ? "an ended run's process is still there" : undefined;
}

function setWritable(dir: string, writable: boolean): void {
  if (!existsSync(dir)) return;
  const walk = (p: string): void => {
    const st = statSync(p);
    if (st.isDirectory()) {
      if (writable) chmodSync(p, st.mode | 0o200);
      for (const f of readdirSync(p)) if (f !== ".git") walk(join(p, f));
      if (!writable) chmodSync(p, st.mode & ~0o222);
    } else chmodSync(p, writable ? st.mode | 0o200 : st.mode & ~0o222);
  };
  walk(dir);
}

/** A detached, read-only checkout of the code's head (SPEC §10.1 judge). */
function makeSnapshot(ctx: SubjectContext, run: string): string {
  const dir = ctx.paths.snapshot(run);
  dropSnapshot(ctx, run);
  const branch = `refs/heads/${storyBranch(ctx.subject)}`;
  const head = gitRaw(["rev-parse", "--verify", "-q", `${branch}^{commit}`], { cwd: ctx.repo }).code === 0 ? branch : baseRef(ctx);
  ensureDir(join(dir, ".."));
  git(["worktree", "add", "-q", "--detach", dir, head], { cwd: ctx.repo });
  setWritable(dir, false);
  return dir;
}

export function dropSnapshot(ctx: SubjectContext, run: string): void {
  const dir = ctx.paths.snapshot(run);
  setWritable(dir, true);
  dropWorktree(ctx.repo, dir);
}

export interface LaunchIo {
  /** One output line (an agent's lines come indented with `  | `). */
  print(line: string): void;
  /** A line that repeats every tick until someone acts (a launch that can't happen): it doesn't count as news. */
  note(line: string): void;
  /** Print the subject's entries appended since the last flush. */
  flush(): void;
}

/** Launch the subject's planned run, if any and none is live; returns whether a run was launched. */
export async function launchSubject(rt: Runtime, ctx: SubjectContext, io: LaunchIo, attempt = 0): Promise<boolean> {
  ctx.journal.reload(); // an owner command may have written since the settle
  io.flush();
  const h = readHistory(ctx.journal.entries);
  const graph = h.pinned;
  if (!graph || h.closed || openEscalation(h)) return false;
  const r = last(h.runs);
  if (!r || r.started || r.end) return false;

  const line = rt.load.crew ? staffLine(rt.load.crew, r.capability) : undefined;
  if (!line) {
    io.note(`cannot launch ${r.run}: no crew line staffs ${r.capability}`);
    return false;
  }
  const harness = harnessFor(rt, line.harness, line.model);
  if (!harness) {
    io.note(`cannot launch ${r.run}: the ${line.harness} harness is not available`);
    return false;
  }
  const busy = await stopEndedRuns(ctx, h, () => rt.clock().getTime());
  if (busy !== undefined) {
    io.note(`cannot launch ${r.run}: ${busy}`);
    return false;
  }

  const cap = CAPABILITY_MODULES[capabilityOf(r.capability)]!;
  let cwd: string;
  switch (cap.runner) {
    case "worktree":
      cwd = ensureWorktree(ctx.repo, ctx.paths.worktree(ctx.subject), storyBranch(ctx.subject), baseRef(ctx));
      break;
    case "snapshot":
      cwd = makeSnapshot(ctx, r.run);
      break;
    case "subject-folder":
      cwd = ctx.paths.subjectDir(ctx.subject);
      ensureDir(cwd);
      break;
  }

  const goal = producedGoalOf(r, graph);
  const versions = goal ? (goalStates(ctx.journal.entries, graph).get(goal.name)?.versions ?? {}) : {};
  const runDir = ctx.paths.runDir(r.run);
  const binDir = join(runDir, "bin");
  writeShim(binDir);
  if (cap.runner === "snapshot") writeDiff(ctx, h, r.run, cwd);
  writeFileAtomic(ctx.paths.brief(r.run), buildBrief(rt, ctx, r, cwd));

  let started;
  try {
    started = ctx.journal.append("runtime", {
      kind: "run.started",
      data: { run: r.run, capability: r.capability, harness: harness.name, model: line.model ?? null, runner: cap.runner, cwd, versions },
    });
  } catch (err) {
    // an owner command wrote since the reload: decide again from the journal as it is now
    if (!(err instanceof JournalConflict) || attempt >= 2) throw err;
    if (cap.runner === "snapshot") dropSnapshot(ctx, r.run);
    return launchSubject(rt, ctx, io, attempt + 1);
  }
  writeFileAtomic(ctx.paths.cursor(r.run), `${started.seq}\n`);
  io.flush();

  const timeoutMs = graph.limits.time;
  let result;
  try {
    result = await harness.start({
      run: r.run,
      subject: ctx.subject,
      capability: r.capability,
      cwd,
      env: runEnv(rt, ctx, r.run, binDir),
      home: rt.paths.home,
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      onOutput: (l) => io.print(`  | ${l}`),
    });
  } catch (err) {
    io.print(`  | [agent ${r.run} failed to start: ${err instanceof Error ? err.message : String(err)}]`);
    result = { exitCode: null, detached: false };
  }
  // a detached run (claude) still reads its snapshot: the reconciler drops it once the run is over
  if (cap.runner === "snapshot" && !result.detached) dropSnapshot(ctx, r.run);
  ctx.journal.reload();
  const ended = readHistory(ctx.journal.entries).runById.get(r.run)?.end !== undefined;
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
