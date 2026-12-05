/**
 * The claude harness (SPEC §10.3): `claude -p` (Claude Code, non-interactive) in the run's folder with the brief
 * as the prompt, `--output-format stream-json --verbose` (every message and tool call, one JSON line each, saved to
 * `runs/<run>/transcript.jsonl`: the operator's record of what the agent ran, and the source of `run.cost`), a
 * permission mode, the tools each capability may use, `--add-dir` for the
 * folders the run reads, `--model` from the crew, and the run's env without the calling session's `CLAUDECODE` /
 * `CLAUDE_CODE_*` variables. Detached in its own process group with a pid file; the reconciler enforces `time`
 * and sees a crash, and records `run.cost` from its transcript (and Claude Code's session file, `tokensOf`) once the
 * process tree is gone.
 *
 * Permissions (NOTES.md, Chunk 5b and its review): nobody is there to answer a prompt, so every tool a run needs is
 * granted up front and the rest are denied. Only a builder, which works in its own worktree, gets
 * `--dangerously-skip-permissions`. Every other run is `--restricted`: no user, project or local settings file
 * is read (so a `.claude/settings.json` or hook an agent committed to the branch a judge reads grants nothing),
 * the file tools are confined to the working folders, and `--tools` names the only built-in tools there are;
 * `--strict-mcp-config` loads no MCP server. Within that:
 * - a writer works in the subject folder (which holds only spec.md) with Read, Glob, Grep, Edit, Write and Bash for
 *   `flaiwheel` only; it reads the repo in its snapshot at the base (`--add-dir`, R3), where Edit, Write and
 *   NotebookEdit are denied by path (`//<abs>/**`) and the files are read-only. The run folder, with the `flaiwheel`
 *   shim on PATH and the pid file the reconciler kills by, is never one it can reach;
 * - a judge and a decider have no Edit, Write or NotebookEdit at all and Bash for `flaiwheel` only. The judge has
 *   no git (`git diff --output=<file>` and `git log --format` write files); the launcher writes the diff it reviews
 *   to `runs/<run>/inputs/diff.patch`, so the judge reads its run folder and the subject folder and can write neither;
 * - a writer and a decider read their input files (`runs/<run>/inputs/`, SPEC §10.2) through `--add-dir`, with Edit,
 *   Write and NotebookEdit denied there. That folder holds no shim and no pid file, so no run that can write reaches
 *   its run folder.
 *
 *
 * `Bash(flaiwheel:*)` in `--allowedTools` is not enough on its own: in the default permission mode Claude Code also
 * runs commands it classifies as read-only (live run 1 saw judges run `git log` and `git diff`). So every non-builder
 * run also gets, through `--settings` (which `--restricted` still reads), a `PreToolUse` hook on Bash that refuses
 * anything but `flaiwheel` commands (src/adapters/bash-guard.ts), and `Bash(git:*)` is denied outright as well.
 *
 * Every run, builders too, gets flaiwheel's `Stop` and reminder hooks in the same `--settings` file,
 * `runs/<run>/settings.json` (SPEC §10.8, src/adapters/run-hooks.ts).
 *
 * Skills (SPEC §10.6, the probe of 2026-12-05): the builder, without `--restricted`, loads the repo's own CLAUDE.md,
 * its committed `.claude/skills` and the flaiwheel skills installed in its worktree (mode `installed`). A
 * `--restricted` run loads no skill from its cwd or an `--add-dir`, so it reads each by the path its brief names
 * (mode `referenced`). No brief inlines a skill (D8).
 *
 * `claudeCommand` is pure and unit-tested; tests never start claude.
 */
import { spawn } from "node:child_process";
import { chmodSync, closeSync, existsSync, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { capabilityOf, type Capability } from "../schema/index.ts";
import { ensureDir, homePaths, writeFileAtomic } from "../util/fs.ts";
import { groupAlive, treeAlive } from "../util/proctree.ts";
import { skillModeOf, type Guarantee, type Harness, type HarnessResult, type RunSpec, type SkillMode } from "./harness.ts";

export { groupAlive };

/** Env of a calling Claude Code session that must not leak into the run's own session (SPEC §10.3). */
export const PARENT_SESSION_ENV = /^(CLAUDECODE|CLAUDE_CODE_.*)$/;

export const READ_ONLY_DENIED = ["Edit", "Write", "NotebookEdit"];

/** Bash denied to every non-builder run on top of the guard hook: git can write files (`--output`). */
export const BASH_DENIED = ["Bash(git:*)"];

/** The guard hook's script (src/adapters/bash-guard.ts), run by the runtime's own bun. */
export const BASH_GUARD_SCRIPT = resolve(import.meta.dir, "bash-guard.ts");

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** flaiwheel's Stop and reminder hooks (src/adapters/run-hooks.ts), run by the runtime's own bun. */
export const RUN_HOOKS_SCRIPT = resolve(import.meta.dir, "run-hooks.ts");

/**
 * The `--settings` JSON of a run (SPEC §10.8): for every run a `Stop` hook (no ending the turn without `run.ended`)
 * and the reminder on `SessionStart` after a compaction or a resume and on `UserPromptSubmit`; for a non-builder
 * also the Bash guard, a `PreToolUse` hook on Bash that refuses all but `flaiwheel …`.
 */
export function hookSettings(capability: string, exec: string = process.execPath, scripts = { guard: BASH_GUARD_SCRIPT, hooks: RUN_HOOKS_SCRIPT }): string {
  const command = (script: string, mode?: "stop" | "remind") => ({ type: "command", command: `${shellQuote(exec)} ${shellQuote(script)}${mode ? ` ${mode}` : ""}` });
  const hooks: Record<string, unknown[]> = {
    Stop: [{ hooks: [command(scripts.hooks, "stop")] }],
    SessionStart: [{ matcher: "compact|resume", hooks: [command(scripts.hooks, "remind")] }],
    UserPromptSubmit: [{ hooks: [command(scripts.hooks, "remind")] }],
  };
  if (capabilityOf(capability) !== "builder") hooks.PreToolUse = [{ matcher: "Bash", hooks: [command(scripts.guard)] }];
  return JSON.stringify({ hooks });
}

/** The built-in tools a non-builder run has at all (`--tools`); a builder has the default set. */
export const TOOLS: Record<Capability, string[]> = {
  builder: [],
  writer: ["Read", "Glob", "Grep", "Edit", "Write", "Bash"],
  judge: ["Read", "Glob", "Grep", "Bash"],
  decider: ["Read", "Glob", "Grep", "Bash"],
};

/** Tools each capability may use without asking (`--allowedTools`, one argument each); Bash only for the CLI. */
export const ALLOWED_TOOLS: Record<Capability, string[]> = {
  builder: [], // --dangerously-skip-permissions: every tool, in its own worktree
  writer: ["Read", "Glob", "Grep", "Edit", "Write", "Bash(flaiwheel:*)"],
  judge: ["Read", "Glob", "Grep", "Bash(flaiwheel:*)"],
  decider: ["Read", "Glob", "Grep", "Bash(flaiwheel:*)"],
};

/**
 * The folders besides its cwd a run may read (`--add-dir`). A builder reads spec.md (it runs unrestricted); a judge
 * reads spec.md and its run folder (brief, inputs, handoff) with no tool that writes; a writer works in the subject
 * folder and reads the repo in its read-only snapshot at the base (R3) and its input files; a decider works in the
 * subject folder and reads its input files. No run that can write gets its run folder (the shim and the pid file),
 * only its `inputs/`, which holds neither.
 */
export function addDirsFor(capability: string, home: string, run: string, subject: string): string[] {
  const p = homePaths(home);
  switch (capabilityOf(capability)) {
    case "builder":
      return [p.subjectDir(subject)]; // unrestricted: it reads its inputs/ without an --add-dir
    case "judge":
      return [p.runDir(run), p.subjectDir(subject)];
    case "writer":
      return [p.snapshot(run), p.inputs(run)];
    case "decider":
      return [p.inputs(run)];
  }
}

export interface ClaudeCommandInput {
  run: string;
  capability: string;
  cwd: string;
  /** The run's env as the launcher built it (FLAIWHEEL_*, the shim first on PATH). */
  env: Record<string, string>;
  /** The brief's text: the prompt. */
  brief: string;
  model?: string;
  /** Folders outside the cwd the run may read (`addDirsFor`). */
  addDirs: string[];
  /** The claude binary; default `claude`. */
  bin?: string;
  /** `--settings`: a file or JSON with flaiwheel's hooks; default `hookSettings(capability)` (SPEC §10.8). */
  settings?: string;
}

export interface ClaudeCommand {
  cmd: string[];
  env: Record<string, string>;
  cwd: string;
}

/** The `claude -p` command line, env and cwd for a run. Pure. */
export function claudeCommand(i: ClaudeCommandInput): ClaudeCommand {
  const cap = capabilityOf(i.capability);
  // stream-json (which needs --verbose with -p): the transcript of every command the agent ran, kept in the run folder
  const cmd = [i.bin ?? "claude", "-p", i.brief, "--output-format", "stream-json", "--verbose"];
  if (cap === "builder") cmd.push("--dangerously-skip-permissions");
  else {
    // no settings file (user, project, local) and no MCP server: nothing the agent wrote into a folder can widen this
    cmd.push("--restricted", "--strict-mcp-config", "--permission-mode", "default");
    cmd.push("--tools", TOOLS[cap].join(","));
    // each tool its own argument: `Bash(flaiwheel:*)` never depends on how claude splits a joined list
    cmd.push("--allowedTools", ...ALLOWED_TOOLS[cap]);
    // a writer's other folders are read only (its snapshot, R3; its inputs): its write tools reach the subject folder alone
    const denied = cap === "writer" ? i.addDirs.flatMap((d) => READ_ONLY_DENIED.map((t) => `${t}(/${d}/**)`)) : READ_ONLY_DENIED;
    cmd.push("--disallowedTools", ...denied, ...BASH_DENIED);
  }
  // every run: the Stop and reminder hooks; a non-builder also the Bash guard (flaiwheel only, whatever claude would
  // run unasked as read-only)
  cmd.push("--settings", i.settings ?? hookSettings(i.capability));
  for (const d of i.addDirs) cmd.push("--add-dir", d);
  if (i.model) cmd.push("--model", i.model);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(i.env)) if (!PARENT_SESSION_ENV.test(k)) env[k] = v;
  return { cmd, env, cwd: i.cwd };
}

type Usage = Record<string, unknown>;

function sumUsage(usage: Usage): number | undefined {
  const keys = ["input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"];
  let n = 0;
  let any = false;
  for (const k of keys) {
    const v = usage[k];
    if (typeof v === "number" && Number.isFinite(v) && v >= 0) {
      n += Math.round(v);
      any = true;
    }
  }
  return any ? n : undefined;
}

type Line = {
  type?: unknown;
  subtype?: unknown;
  session_id?: unknown;
  usage?: unknown;
  message?: { id?: unknown; usage?: unknown; stop_reason?: unknown; content?: unknown };
};

/** The tool calls that start a subagent. */
const SUBAGENT_TOOLS = new Set(["Task", "Agent"]);

function startsSubagent(o: Line): boolean {
  const c = o.message?.content;
  return Array.isArray(c) && c.some((b) => b && typeof b === "object" && b.type === "tool_use" && SUBAGENT_TOOLS.has(b.name));
}

function* jsonLines(text: string): Generator<Line> {
  for (const line of text.split("\n")) {
    if (!line.trim().startsWith("{")) continue;
    let o: unknown;
    try {
      o = JSON.parse(line);
    } catch {
      continue; // not JSON
    }
    if (o && typeof o === "object") yield o as Line;
  }
}

/** The session id of a stream-json transcript (its `system`/`init` line), if it looks like one. */
export function sessionIdOf(transcript: string): string | undefined {
  for (const o of jsonLines(transcript)) {
    if (o.type === "system" && o.subtype === "init" && typeof o.session_id === "string") {
      return /^[0-9A-Za-z][0-9A-Za-z-]{7,63}$/.test(o.session_id) ? o.session_id : undefined;
    }
  }
  return undefined;
}

/**
 * Tokens of a claude run (NOTES.md, Live run 3), exact or not at all:
 * - the transcript's `result` line, when claude printed one (it exited by itself): the whole run's usage;
 * - else (a run stopped at `flaiwheel end` or crashed) each assistant message of the transcript, counted once by
 *   id, at its final usage from Claude Code's session file. The stream-json assistant lines carry the usage of
 *   the API's `message_start`: input and cache counts are right, `output_tokens` is a placeholder (1 to 30 where
 *   the session file has 50 to 800). A message the session file lacks, or has only unfinished (no
 *   `stop_reason`), makes the count unknown: undefined, never a smaller number.
 * - The messages counted are those of the transcript and of the session file together: one the transcript lost
 *   (stdout not flushed at the SIGKILL) is still counted from the session file.
 * - A run that started a subagent (a `Task` or `Agent` tool call) is unknown without a result line: whether the
 *   subagent's messages reach the transcript or the session file depends on the Claude Code version.
 */
export function tokensOf(transcript: string, session?: string): number | undefined {
  let result: Usage | undefined;
  const ids = new Set<string>();
  let anonymous = false;
  let subagent = false;
  for (const o of jsonLines(transcript)) {
    if (o.type === "assistant" && startsSubagent(o)) subagent = true;
    if (o.type === "assistant" && o.message && typeof o.message.usage === "object" && o.message.usage) {
      if (typeof o.message.id === "string") ids.add(o.message.id);
      else anonymous = true;
    } else if (o.type === "result" && o.usage && typeof o.usage === "object") result = o.usage as Usage;
  }
  if (result) return sumUsage(result);
  if (ids.size === 0 || anonymous || subagent || session === undefined) return undefined;
  const final = new Map<string, Usage>();
  for (const o of jsonLines(session)) {
    const m = o.message;
    if (o.type !== "assistant" || !m) continue;
    if (startsSubagent(o)) return undefined;
    if (typeof m.id !== "string") return undefined; // a message that can't be told apart: unknown
    ids.add(m.id);
    if (typeof m.usage !== "object" || !m.usage || m.stop_reason === null || m.stop_reason === undefined) continue;
    final.set(m.id, m.usage as Usage);
  }
  let n = 0;
  for (const id of ids) {
    const u = final.get(id);
    const t = u ? sumUsage(u) : undefined;
    if (t === undefined || typeof u?.output_tokens !== "number") return undefined;
    n += t;
  }
  return n;
}

/** `runs/<run>/claude-config-dir`: Claude Code's config folder for the run (where it keeps the session file). */
export function configDirPath(home: string, run: string): string {
  return join(homePaths(home).runDir(run), "claude-config-dir");
}

/** Claude Code's config folder under an env: `CLAUDE_CONFIG_DIR`, else `$HOME/.claude`. */
export function claudeConfigDir(env: Record<string, string | undefined>): string | undefined {
  if (env.CLAUDE_CONFIG_DIR) return env.CLAUDE_CONFIG_DIR;
  return env.HOME ? join(env.HOME, ".claude") : undefined;
}

/** Claude Code's session file of a session: `<config>/projects/<cwd, mangled>/<session>.jsonl`. */
export function sessionFile(configDir: string, session: string): string | undefined {
  const projects = join(configDir, "projects");
  let dirs: string[];
  try {
    dirs = readdirSync(projects);
  } catch {
    return undefined;
  }
  for (const d of dirs) {
    const f = join(projects, d, `${session}.jsonl`);
    if (existsSync(f)) return f;
  }
  return undefined;
}

/** `runs/<run>/transcript.jsonl`: what claude printed on stdout, the stream-json transcript of the run. */
export function outputPath(home: string, run: string): string {
  return join(homePaths(home).runDir(run), "transcript.jsonl");
}

/** `runs/<run>/stderr.log`: what claude printed on stderr, kept apart from the result. */
export function stderrPath(home: string, run: string): string {
  return join(homePaths(home).runDir(run), "stderr.log");
}

/** The pid in `runs/<run>/pid`, if any. */
export function runPid(home: string, run: string): number | undefined {
  const f = homePaths(home).pid(run);
  if (!existsSync(f)) return undefined;
  const pid = Number(readFileSync(f, "utf8").trim());
  return Number.isInteger(pid) && pid > 1 ? pid : undefined; // never 1: kill(-1) is every process the user has
}

/** Whether the run's process tree (its group and every descendant of the harness's process) is still there. */
export function runAlive(home: string, run: string): boolean {
  const pid = runPid(home, run);
  return pid !== undefined && treeAlive(pid);
}

/** The tokens a finished claude run used (`tokensOf`): its transcript, and its session file when it has no result. */
export function runTokens(home: string, run: string): number | undefined {
  const p = outputPath(home, run);
  if (!existsSync(p)) return undefined;
  const transcript = readFileSync(p, "utf8");
  const sid = sessionIdOf(transcript);
  const cfg = configDirPath(home, run);
  const dir = existsSync(cfg) ? readFileSync(cfg, "utf8").trim() : undefined;
  const file = sid && dir ? sessionFile(dir, sid) : undefined;
  return tokensOf(transcript, file ? readFileSync(file, "utf8") : undefined);
}

/** The path with every symlink resolved, or as given when it doesn't exist (yet). */
export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

export class ClaudeHarness implements Harness {
  readonly name = "claude";
  /** Read-only runs get no Edit, Write or NotebookEdit; the judge's snapshot is a separate read-only checkout. */
  readonly guarantees: ReadonlySet<Guarantee> = new Set<Guarantee>(["read-only"]);

  skills(run: Pick<RunSpec, "capability">): SkillMode {
    return skillModeOf("claude", run.capability);
  }

  constructor(
    private readonly model: string | undefined,
    private readonly bin = "claude",
  ) {}

  alive(run: Pick<RunSpec, "run" | "home">): boolean {
    return runAlive(run.home, run.run);
  }

  async start(spec: RunSpec): Promise<HarnessResult> {
    const p = homePaths(spec.home);
    const runDir = p.runDir(spec.run);
    ensureDir(runDir);
    ensureDir(p.subjectDir(spec.subject));
    const briefPath = spec.env.FLAIWHEEL_BRIEF ?? p.brief(spec.run);
    const brief = readFileSync(briefPath, "utf8");
    const settings = join(runDir, "settings.json");
    writeFileAtomic(settings, `${hookSettings(spec.capability)}\n`);
    const { cmd, env, cwd } = claudeCommand({
      run: spec.run,
      capability: spec.capability,
      cwd: spec.cwd,
      env: spec.env,
      brief,
      // real paths: Claude Code matches a writer's deny rules against the resolved path (a home under /tmp is /private/tmp)
      addDirs: addDirsFor(spec.capability, spec.home, spec.run, spec.subject).map(realPath),
      bin: this.bin,
      settings,
      ...(this.model ? { model: this.model } : {}),
    });
    const config = claudeConfigDir(env);
    if (config) writeFileAtomic(configDirPath(spec.home, spec.run), `${config}\n`);
    const out = openSync(outputPath(spec.home, spec.run), "w");
    const err = openSync(stderrPath(spec.home, spec.run), "w");
    try {
      const child = spawn(cmd[0]!, cmd.slice(1), { cwd, env, detached: true, stdio: ["ignore", out, err] });
      child.on("error", () => {}); // no pid then: the reconciler sees the run gone and records the crash
      child.unref();
      if (child.pid === undefined) throw new Error(`could not start ${cmd[0]}`);
      writeFileAtomic(p.pid(spec.run), `${child.pid}\n`);
      chmodSync(p.pid(spec.run), 0o444);
      spec.onOutput?.(`started ${cmd[0]} -p (pid ${child.pid}, output in ${outputPath(spec.home, spec.run)})`);
      return { exitCode: null, detached: true, pid: child.pid };
    } finally {
      closeSync(out);
      closeSync(err);
    }
  }
}
