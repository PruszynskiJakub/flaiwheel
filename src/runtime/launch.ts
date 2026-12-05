/**
 * Launch (SPEC §12 step 4) for one subject: the planned run, if none is live: prepare its runner (the subject's
 * worktree for a builder, a read-only snapshot for a judge, the subject folder for a writer or decider, and for a
 * writer a read-only snapshot of the repo at the base to read), write its plugin folder with its skills (SPEC §10.6),
 * seed its handoff (§10.7), write its input files and the brief (§10.2; a brief over 8 KB is refused: `cannot launch`,
 * nothing in the journal, the run stays planned), `run.started` with the versions it sees, start the harness.
 * A synchronous harness (scripted) runs inside
 * the tick, so the launcher does the reconciler's job for it: `run.stopped` at the time limit, `run.crashed` when
 * the process exits without `run.ended`.
 */
import { chmodSync, existsSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Harness } from "../adapters/harness.ts";
import { JournalConflict } from "../journal/index.ts";
import { ScriptedHarness } from "../adapters/harness-scripted.ts";
import { ClaudeHarness } from "../adapters/harness-claude.ts";
import { baseValue, goalStates, openEscalation, producedGoalOf, readHistory, runPhase, subjectPhase } from "../kernel/index.ts";
import { last } from "../kernel/history.ts";
import { skillsOf, staffLine } from "../loader/index.ts";
import { capabilityOf } from "../schema/index.ts";
import { CAPABILITY_MODULES, defaultSkillOf } from "../vocab/index.ts";
import { ensureDir, writeFileAtomic } from "../util/fs.ts";
import { git, gitRaw } from "../util/git.ts";
import { dropWorktree, ensureWorktree } from "../util/worktree.ts";
import { briefTooBig, prepareRun } from "./brief.ts";
import { writeInputs } from "./inputs.ts";
import { seedHandoff } from "./handoff.ts";
import { pruneInstalled, resolveSkills, writePlugin, type SkillSource } from "./skills.ts";
import { stopEndedRuns } from "./ended.ts";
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

/**
 * Credentials a run outside the worktree never gets (SPEC §10.3): it has no remote to reach, nor a key to reach one.
 * Best-effort: a global git credential helper or a key file on disk is not an env variable and stays.
 */
export const CREDENTIAL_ENV =
  /^(SSH_AUTH_SOCK|GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GIT_ASKPASS|SSH_ASKPASS|GIT_SSH|GIT_SSH_COMMAND|GIT_CONFIG_PARAMETERS|GIT_CONFIG_COUNT|GIT_CONFIG_KEY_\d+|GIT_CONFIG_VALUE_\d+|NPM_TOKEN|NODE_AUTH_TOKEN|AWS_.*)$/;

/**
 * The run's env (SPEC §10.3): the runtime's env without another identity, `FLAIWHEEL_*`, the shim first on PATH. A
 * run that doesn't work in the subject's worktree (everyone but the builder) also loses the credential variables.
 */
export function runEnv(rt: Runtime, ctx: SubjectContext, run: string, binDir: string, credentials = true): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(rt.env as Env)) {
    if (v !== undefined && !DROPPED.test(k) && (credentials || !CREDENTIAL_ENV.test(k))) env[k] = v;
  }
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
 * `runs/<run>/bin/flaiwheel`: the CLI, for the agent and for anything it starts. Read-only, and in a folder no run
 * that can write reaches (src/adapters/harness-claude.ts), since whatever it holds runs on every agent command.
 */
function writeShim(binDir: string): void {
  ensureDir(binDir);
  const shim = join(binDir, "flaiwheel");
  if (existsSync(shim)) chmodSync(shim, 0o755); // a launch tried again after a JournalConflict
  writeFileSync(shim, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(CLI_PATH)} "$@"\n`);
  chmodSync(shim, 0o555);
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

/** The code's head: the story branch, or the base before it exists (a judge's snapshot, SPEC §10.1). */
function codeHead(ctx: SubjectContext): string {
  const branch = `refs/heads/${storyBranch(ctx.subject)}`;
  return gitRaw(["rev-parse", "--verify", "-q", `${branch}^{commit}`], { cwd: ctx.repo }).code === 0 ? branch : baseRef(ctx);
}

/**
 * A read-only snapshot of `commit`: a judge's at the code's head, a writer's at the base (SPEC §10.1, §13). A local
 * clone sharing the repo's objects, detached at the commit, with its remote removed: no remote and none of the
 * repo's own config (credential helpers, push urls), so a push from it has nowhere configured to go.
 */
function makeSnapshot(ctx: SubjectContext, run: string, commit: string): string {
  const dir = ctx.paths.snapshot(run);
  dropSnapshot(ctx, run);
  ensureDir(join(dir, ".."));
  const sha = git(["rev-parse", "--verify", `${commit}^{commit}`], { cwd: ctx.repo }).trim();
  git(["clone", "-q", "--shared", "--no-checkout", ctx.repo, dir], { cwd: ctx.repo });
  git(["checkout", "-q", "--detach", sha], { cwd: dir });
  git(["remote", "remove", "origin"], { cwd: dir });
  setWritable(dir, false);
  return dir;
}

/** Remove a run's snapshot, if it has one (a judge's or a writer's; a worktree, as an earlier version made, too). */
export function dropSnapshot(ctx: SubjectContext, run: string): void {
  const dir = ctx.paths.snapshot(run);
  if (!existsSync(dir)) return;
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
  if (!graph || subjectPhase(h) !== "open" || openEscalation(h)) return false;
  const r = last(h.runs);
  if (!r || runPhase(r) !== "planned") return false;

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
  // two runs never share a runner: an ended run's group is killed first (NOTES, Live run 2, N1)
  const lingering = stopEndedRuns(ctx, h);
  if (lingering.length > 0) {
    io.note(`cannot launch ${r.run}: ${lingering[0]} ended and its process is still there`);
    return false;
  }

  const cap = CAPABILITY_MODULES[capabilityOf(r.capability)]!;
  const goal = producedGoalOf(r, graph);
  // the skills the pinned goal names, from the repo's checkout or the built-ins (SPEC §10.6)
  let skills: SkillSource[];
  try {
    skills = resolveSkills(rt.repo, goal ? skillsOf(goal) : [defaultSkillOf(r.capability)]);
  } catch (err) {
    io.note(`cannot launch ${r.run}: ${err instanceof Error ? err.message : String(err)}`);
    return false;
  }
  const mode = harness.skills({ capability: r.capability });
  let cwd = "";
  let started: { seq: number } | undefined;
  let conflict = false;
  const binDir = join(ctx.paths.runDir(r.run), "bin");
  // a launch that fails before `run.started` drops the snapshot it made (a judge's or a writer's): no run owns it
  try {
    switch (cap.runner) {
      case "worktree":
        cwd = ensureWorktree(ctx.repo, ctx.paths.worktree(ctx.subject), storyBranch(ctx.subject), baseRef(ctx));
        pruneInstalled(cwd); // skills an earlier version installed there (SPEC §10.6)
        break;
      case "snapshot":
        cwd = makeSnapshot(ctx, r.run, codeHead(ctx));
        break;
      case "subject-folder":
        cwd = ctx.paths.subjectDir(ctx.subject);
        ensureDir(cwd);
        pruneInstalled(cwd);
        break;
    }
    // R3: a writer reads the repo in a read-only snapshot at the base (the observed sha, else the remote's ref)
    if (cap.readsRepoAt === "base") makeSnapshot(ctx, r.run, baseValue(h) ?? baseRef(ctx));

    const versions = goal ? (goalStates(ctx.journal.entries, graph).get(goal.name)?.versions ?? {}) : {};
    writeShim(binDir);
    // the run's skills as the plugin `flaiwheel`, outside the repo and every snapshot (SPEC §10.6)
    writePlugin(ctx.paths.plugin(r.run), skills);
    writeFileAtomic(ctx.paths.handoff(r.run), seedHandoff(h, r, ctx.paths.handoff));
    // the brief and its input files from one state (SPEC §10.2); past 8 KB nothing is cut: the launch is refused
    const { brief, inputs } = prepareRun(rt, ctx, r, cwd);
    const tooBig = briefTooBig(r.run, brief);
    if (tooBig) {
      dropSnapshot(ctx, r.run);
      io.note(tooBig);
      return false;
    }
    writeInputs(ctx.paths.inputs(r.run), inputs);
    writeFileAtomic(ctx.paths.brief(r.run), brief);

    try {
      started = ctx.journal.append("runtime", {
        kind: "run.started",
        data: {
          run: r.run,
          capability: r.capability,
          harness: harness.name,
          model: line.model ?? null,
          runner: cap.runner,
          cwd,
          versions,
          skills: skills.map((s) => ({ name: s.name, from: s.from, hash: s.hash, mode })),
        },
      });
    } catch (err) {
      if (!(err instanceof JournalConflict) || attempt >= 2) throw err;
      conflict = true;
    }
  } catch (err) {
    dropSnapshot(ctx, r.run);
    throw err;
  }
  if (!started || conflict) {
    // an owner command wrote since the reload: decide again from the journal as it is now
    dropSnapshot(ctx, r.run);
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
      env: runEnv(rt, ctx, r.run, binDir, cap.runner === "worktree"),
      home: rt.paths.home,
      checks: Object.values(rt.config.checks),
      ...(timeoutMs !== undefined ? { timeoutMs } : {}),
      onOutput: (l) => io.print(`  | ${l}`),
    });
  } catch (err) {
    io.print(`  | [agent ${r.run} failed to start: ${err instanceof Error ? err.message : String(err)}]`);
    result = { exitCode: null, detached: false };
  }
  // a detached run (claude) still reads its snapshot: the reconciler drops it once the run is over
  if (!result.detached) dropSnapshot(ctx, r.run);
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
