/**
 * The claude harness (SPEC §10.3): `claude -p` (Claude Code, non-interactive) in the run's workspace with the brief
 * as the prompt, `--output-format stream-json --verbose` (every message and tool call, one JSON line each, saved to
 * `runs/<run>/transcript.jsonl`: the operator's record of what the agent ran, and the source of `run.cost`), the one
 * tool policy as flags, `--plugin-dir` flaiwheel's plugin (SPEC §10.5), `--settings` with flaiwheel's hooks (§10.6),
 * `--model` from the executor, and the run's env without the calling session's `CLAUDECODE` / `CLAUDE_CODE_*`
 * variables. Detached in its own process group with a pid file; the reconciler enforces `time` and sees a crash, and
 * records `run.cost` from its transcript (and Claude Code's session file, `tokensOf`) once the process tree is gone.
 *
 * One tool policy for every run (SPEC §10.3): any shell inside its checkout (`--dangerously-skip-permissions`), the
 * outward commands denied (`--disallowedTools`, one argument each), and the file tools denied by path (`//<real path>/**`)
 * on the home's clone, the state's `journals/`, `forge/` and (for a copy run) `worktrees/`, and the run folder's
 * `bin/` and `pid`. Deny rules are a best-effort guard; what holds is the workspace.
 *
 * `claudeCommand` and `toolArgs` are pure and unit-tested; tests never start claude.
 */
import { spawn } from "node:child_process";
import { chmodSync, closeSync, existsSync, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { ensureDir, statePaths, writeFileAtomic } from "../util/fs.ts";
import { groupAlive, treeAlive } from "../util/proctree.ts";
import type { Harness, HarnessResult, RunSpec } from "./harness.ts";

export { groupAlive };

/** Env of a calling Claude Code session that must not leak into the run's own session (SPEC §10.3). */
export const PARENT_SESSION_ENV = /^(CLAUDECODE|CLAUDE_CODE_.*)$/;

/** The variable that names the home: the run's env never carries it, its `flaiwheel` shim does (SPEC §10.3). */
const NAMES_HOME = "FLAIWHEEL_REPO";

/** The commands that would make an outward effect; the brief's Rules name them (SPEC §10.2, §10.3). */
export const OUTWARD_COMMANDS = ["git push", "git remote", "gh", "curl", "wget", "ssh", "scp", "rsync", "nc"] as const;

/** Built-in tools that reach the network. */
export const WEB_TOOLS = ["WebFetch", "WebSearch"] as const;

/** The outward commands as permission rules, denied to every run (SPEC §10.3). */
export const OUTWARD_DENIED: readonly string[] = [...OUTWARD_COMMANDS.map((c) => `Bash(${c}:*)`), ...WEB_TOOLS];

/** The file tools, denied by path (SPEC §10.3). */
export const WRITE_TOOLS = ["Edit", "Write", "NotebookEdit"] as const;

/** flaiwheel's plugin (SPEC §10.5), passed to every claude run with `--plugin-dir`. */
export const PLUGIN_DIR = resolve(import.meta.dir, "..", "plugin");

/** The plugin's skill names: the folders under its `skills/` (SPEC §10.5), sorted. */
export function pluginSkills(dir: string = PLUGIN_DIR): string[] {
  const skills = join(dir, "skills");
  if (!existsSync(skills)) return [];
  return readdirSync(skills, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort();
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** flaiwheel's Stop and reminder hooks (src/adapters/run-hooks.ts), run by the runtime's own bun. */
export const RUN_HOOKS_SCRIPT = resolve(import.meta.dir, "run-hooks.ts");

/**
 * The `--settings` JSON of every run (SPEC §10.6): a `Stop` hook (no ending the turn without `run.ended`) and the
 * reminder on `SessionStart` after a compaction or a resume and on `UserPromptSubmit`. Hooks only: the permission
 * rules are flags, and there is no hook on tool calls.
 */
export function hookSettings(exec: string = process.execPath, script: string = RUN_HOOKS_SCRIPT): string {
  const command = (mode: "stop" | "remind") => ({ type: "command", command: `${shellQuote(exec)} ${shellQuote(script)} ${mode}` });
  return JSON.stringify({
    hooks: {
      Stop: [{ hooks: [command("stop")] }],
      SessionStart: [{ matcher: "compact|resume", hooks: [command("remind")] }],
      UserPromptSubmit: [{ hooks: [command("remind")] }],
    },
  });
}

/** The folders the file tools are denied on, for a run (SPEC §10.3); the harness passes them through `realPath`. */
export function deniedFolders(home: string, state: string, run: string, workspace: "worktree" | "copy"): string[] {
  const p = statePaths(state);
  const r = p.run(run);
  return [home, p.journals, join(state, "forge"), ...(workspace === "copy" ? [join(state, "worktrees")] : []), r.bin, r.pid];
}

/** A path rule: `//<abs path>/**` (Claude Code honours no single-slash absolute rule). */
function pathRule(tool: string, dir: string): string {
  if (!isAbsolute(dir)) throw new Error(`a path rule's folder is not absolute: ${dir}`);
  return `${tool}(/${dir.replace(/\/+$/, "")}/**)`;
}

/** The flags of the one tool policy (SPEC §10.3), `--plugin-dir` and `--settings` aside. Pure. */
export function toolArgs(denied: readonly string[]): string[] {
  const byPath = denied.flatMap((d) => WRITE_TOOLS.map((t) => pathRule(t, d)));
  return ["--dangerously-skip-permissions", "--disallowedTools", ...OUTWARD_DENIED, ...byPath];
}

export interface ClaudeCommandInput {
  cwd: string;
  /** The run's env as the launcher built it (FLAIWHEEL_*, the shim first on PATH). */
  env: Record<string, string>;
  /** The brief's text: the prompt. */
  brief: string;
  model?: string;
  /** The folders the file tools are denied on, real paths (`deniedFolders`, then `realPath`). */
  denied: readonly string[];
  /** The claude binary; default `claude`. */
  bin?: string;
  /** `--settings`: a file or JSON with flaiwheel's hooks; default `hookSettings()` (SPEC §10.6). */
  settings?: string;
  /** `--plugin-dir`; default flaiwheel's plugin. */
  pluginDir?: string;
}

export interface ClaudeCommand {
  cmd: string[];
  env: Record<string, string>;
  cwd: string;
}

/** The `claude -p` command line, env and cwd for a run. Pure. */
export function claudeCommand(i: ClaudeCommandInput): ClaudeCommand {
  // stream-json (which needs --verbose with -p): the transcript of every command the agent ran, kept in the run folder
  const cmd = [i.bin ?? "claude", "-p", i.brief, "--output-format", "stream-json", "--verbose"];
  cmd.push(...toolArgs(i.denied));
  cmd.push("--plugin-dir", i.pluginDir ?? PLUGIN_DIR);
  cmd.push("--settings", i.settings ?? hookSettings());
  if (i.model) cmd.push("--model", i.model);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(i.env)) if (!PARENT_SESSION_ENV.test(k) && k !== NAMES_HOME) env[k] = v;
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
export function configDirPath(state: string, run: string): string {
  return join(statePaths(state).run(run).dir, "claude-config-dir");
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
export function outputPath(state: string, run: string): string {
  return join(statePaths(state).run(run).dir, "transcript.jsonl");
}

/** `runs/<run>/stderr.log`: what claude printed on stderr, kept apart from the result. */
export function stderrPath(state: string, run: string): string {
  return join(statePaths(state).run(run).dir, "stderr.log");
}

/** The pid in `runs/<run>/pid`, if any. */
export function runPid(state: string, run: string): number | undefined {
  const f = statePaths(state).run(run).pid;
  if (!existsSync(f)) return undefined;
  const pid = Number(readFileSync(f, "utf8").trim());
  return Number.isInteger(pid) && pid > 1 ? pid : undefined; // never 1: kill(-1) is every process the user has
}

/** Whether the run's process tree (its group and every descendant of the harness's process) is still there. */
export function runAlive(state: string, run: string): boolean {
  const pid = runPid(state, run);
  return pid !== undefined && treeAlive(pid);
}

/** The tokens a finished claude run used (`tokensOf`): its transcript, and its session file when it has no result. */
export function runTokens(state: string, run: string): number | undefined {
  const p = outputPath(state, run);
  if (!existsSync(p)) return undefined;
  const transcript = readFileSync(p, "utf8");
  const sid = sessionIdOf(transcript);
  const cfg = configDirPath(state, run);
  const dir = existsSync(cfg) ? readFileSync(cfg, "utf8").trim() : undefined;
  const file = sid && dir ? sessionFile(dir, sid) : undefined;
  return tokensOf(transcript, file ? readFileSync(file, "utf8") : undefined);
}

/**
 * The path with every symlink resolved; a path that doesn't exist (yet) resolves through its nearest existing
 * parent, so a rule on it matches the path Claude Code resolves (a home under /tmp is /private/tmp).
 */
export function realPath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    const parent = dirname(path);
    return parent === path ? path : join(realPath(parent), basename(path));
  }
}

/** The claude harness (SPEC §10.3): detached, the reconciler watches it. */
export class ClaudeHarness implements Harness {
  readonly name = "claude";

  /**
   * @param model the executor's model; absent: claude's own default
   * @param bin the claude binary, a name looked up on `path` or a path (`FLAIWHEEL_CLAUDE`)
   * @param path the PATH `available()` looks `bin` up on; default the runtime's own
   */
  constructor(
    private readonly model: string | undefined,
    private readonly bin = "claude",
    private readonly path?: string,
  ) {}

  /** Whether the claude binary is there to run (SPEC §10.3: false, launch tries the executor list's next entry). */
  available(): boolean {
    return Bun.which(this.bin, this.path !== undefined ? { PATH: this.path } : undefined) !== null;
  }

  unavailableReason(): string {
    return this.available() ? "" : `${this.bin} not found`;
  }

  alive(run: Pick<RunSpec, "run" | "state">): boolean {
    return runAlive(run.state, run.run);
  }

  /** The run's hook settings (SPEC §10.6), written before `run.started` (SPEC §12 step 4). */
  prepare(spec: Pick<RunSpec, "run" | "state">): void {
    const p = statePaths(spec.state).run(spec.run);
    ensureDir(p.dir);
    writeFileAtomic(p.settings, `${hookSettings()}\n`);
  }

  async start(spec: RunSpec): Promise<HarnessResult> {
    const p = statePaths(spec.state).run(spec.run);
    ensureDir(p.dir);
    const briefPath = spec.env.FLAIWHEEL_BRIEF ?? p.brief;
    const brief = readFileSync(briefPath, "utf8");
    const { cmd, env, cwd } = claudeCommand({
      cwd: spec.cwd,
      env: spec.env,
      brief,
      // real paths: Claude Code matches path rules against the resolved path (a state under /tmp is /private/tmp)
      denied: deniedFolders(spec.home, spec.state, spec.run, spec.workspace).map(realPath),
      bin: this.bin,
      settings: p.settings,
      ...(this.model ? { model: this.model } : {}),
    });
    const config = claudeConfigDir(env);
    if (config) writeFileAtomic(configDirPath(spec.state, spec.run), `${config}\n`);
    const out = openSync(outputPath(spec.state, spec.run), "w");
    const err = openSync(stderrPath(spec.state, spec.run), "w");
    try {
      const child = spawn(cmd[0]!, cmd.slice(1), { cwd, env, detached: true, stdio: ["ignore", out, err] });
      child.on("error", () => {}); // no pid then: the reconciler sees the run gone and records the crash
      child.unref();
      if (child.pid === undefined) throw new Error(`could not start ${cmd[0]}`);
      writeFileAtomic(p.pid, `${child.pid}\n`);
      chmodSync(p.pid, 0o444);
      spec.onOutput?.(`started ${cmd[0]} -p (pid ${child.pid}, output in ${outputPath(spec.state, spec.run)})`);
      return { exitCode: null, detached: true, pid: child.pid };
    } finally {
      closeSync(out);
      closeSync(err);
    }
  }
}
