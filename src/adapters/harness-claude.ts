/**
 * The claude harness (SPEC §10.3): `claude -p` (Claude Code, non-interactive) in the run's folder with the brief
 * as the prompt, `--output-format stream-json --verbose` (every message and tool call, one JSON line each, saved to
 * `runs/<run>/transcript.jsonl`: the operator's record of what the agent ran, and the source of `run.cost`), the
 * capability's tool policy mapped to flags, `--plugin-dir` for the run's skills, `--settings` with flaiwheel's
 * hooks, `--model` from the crew, and the run's env without the calling session's `CLAUDECODE` / `CLAUDE_CODE_*`
 * variables. Detached in its own process group with a pid file; the reconciler enforces `time` and sees a crash, and
 * records `run.cost` from its transcript (and Claude Code's session file, `tokensOf`) once the process tree is gone.
 *
 * Tools (NOTES, Rulings 2026-12-05, D9): authority is the harness's and the runner's, never a parse of shell text.
 * Each capability module declares its tool policy as data (src/vocab/types.ts, `ToolPolicy`); `policyArgs` maps it:
 * `restricted` to `--restricted --strict-mcp-config` (no settings file, so nothing an agent committed grants
 * anything; no MCP server), `mode` to `--permission-mode default` (read-only calls run unasked, anything else not
 * allowed is refused at once under `-p`) or `--dangerously-skip-permissions`, `tools` to `--tools`, `allow` (and the
 * repo's check commands where `checks`) to `--allowedTools`, `deny` plus the doors list to `--disallowedTools`, one
 * argument each, and `reads` to `--add-dir`, each also denied to the write tools by path (`//<real path>/**`) for a
 * run that has them. Folder words are resolved to real paths here (`foldersOf`, `realPath`). Deny rules are a
 * best-effort guard (SPEC §10.5): what holds is the runner (a snapshot without a remote, read-only; the writer's
 * subject folder; no credentials in a non-builder's env; no run that can write reaching its run folder).
 *
 * Skills (SPEC §10.6, D10): every run gets `runs/<run>/plugin/` (the plugin `flaiwheel`) with `--plugin-dir`; the
 * brief names each skill `flaiwheel:<name>` and the Skill tool loads it (mode `plugin`). A restricted run has `Skill`
 * in its `--tools` and reads the plugin through `--add-dir` (a skill's sibling files) or its run folder.
 *
 * Every run, builders too, gets flaiwheel's `Stop` and reminder hooks in `--settings` (`runs/<run>/settings.json`,
 * SPEC §10.8, src/adapters/run-hooks.ts), and nothing else there: no hook on tool calls.
 *
 * `claudeCommand` and `policyArgs` are pure and unit-tested; tests never start claude.
 */
import { spawn } from "node:child_process";
import { chmodSync, closeSync, existsSync, openSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { capabilityOf } from "../schema/index.ts";
import { ensureDir, homePaths, writeFileAtomic } from "../util/fs.ts";
import { groupAlive, treeAlive } from "../util/proctree.ts";
import { CAPABILITY_MODULES, DOORS_DENIED, WRITE_TOOLS, type FolderWord, type ToolPolicy } from "../vocab/index.ts";
import { skillModeOf, type Guarantee, type Harness, type HarnessResult, type RunSpec, type SkillMode } from "./harness.ts";

export { groupAlive };

/** Env of a calling Claude Code session that must not leak into the run's own session (SPEC §10.3). */
export const PARENT_SESSION_ENV = /^(CLAUDECODE|CLAUDE_CODE_.*)$/;

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/** flaiwheel's Stop and reminder hooks (src/adapters/run-hooks.ts), run by the runtime's own bun. */
export const RUN_HOOKS_SCRIPT = resolve(import.meta.dir, "run-hooks.ts");

/**
 * The `--settings` JSON of every run (SPEC §10.8): a `Stop` hook (no ending the turn without `run.ended`) and the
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

/** The real path of each folder word of a run (SPEC §10.3); the harness passes them through `realPath`. */
export type Folders = Record<FolderWord, string>;

export function foldersOf(home: string, run: string, subject: string): Folders {
  const p = homePaths(home);
  return { snapshot: p.snapshot(run), inputs: p.inputs(run), plugin: p.plugin(run), run: p.runDir(run), subject: p.subjectDir(subject) };
}

/** Whether a policy's tools write files: the default set does. */
function writes(p: ToolPolicy): boolean {
  return p.tools === undefined || p.tools.some((t) => (WRITE_TOOLS as readonly string[]).includes(t));
}

/** A path rule: `//<abs path>/**` (Claude Code honours no single-slash absolute rule). */
function pathRule(tool: string, dir: string): string {
  if (!isAbsolute(dir)) throw new Error(`a path rule's folder is not absolute: ${dir}`);
  return `${tool}(/${dir.replace(/\/+$/, "")}/**)`;
}

/** The flags a tool policy maps to (SPEC §10.3), `--plugin-dir` and `--settings` aside. Pure. */
/**
 * The allow rules for the repo's check commands: `Bash(<command>:*)` each. Claude Code matches each part of a
 * compound command on its own, so a check joined with `&&`, `||` or `;` (and no quotes, which could hide one) gets one
 * rule per part. This splits the owner's config, never a run's shell text.
 */
export function checkRules(checks: readonly string[]): string[] {
  const parts = checks.flatMap((c) => (/['"`]/.test(c) ? [c] : c.split(/&&|\|\||;/)));
  return [...new Set(parts.map((c) => c.trim()).filter(Boolean))].map((c) => `Bash(${c}:*)`);
}

export function policyArgs(p: ToolPolicy, folders: Folders, checks: readonly string[], cwd?: string): string[] {
  const out: string[] = [];
  if (p.restricted) out.push("--restricted", "--strict-mcp-config");
  if (p.mode === "bypass") out.push("--dangerously-skip-permissions");
  else out.push("--permission-mode", "default");
  if (p.tools) out.push("--tools", p.tools.join(","));
  if (p.checks && writes(p) && p.mode !== "bypass") throw new Error("a policy with a write tool may not allow the checks: a check runs what the run wrote");
  // experiment: a path-limited write is an allow rule per glob, under the run's real cwd (`Edit` also covers shell writes there)
  if (p.writes && p.mode === "bypass") throw new Error("a policy in bypass may not limit its writes by path: no path rule holds there");
  if (p.writes && cwd === undefined) throw new Error("a path-limited policy needs the run's cwd");
  // only Edit path rules are honoured, and they cover every file-editing tool (Claude Code says so for a Write rule)
  const byGlob = p.writes ? p.writes.map((g) => `Edit(/${realPath(cwd!).replace(/\/+$/, "")}/${g})`) : [];
  const allow = [...p.allow, ...byGlob, ...(p.checks ? checkRules(checks) : [])];
  if (allow.length > 0) out.push("--allowedTools", ...allow);
  const reads = p.reads.map((w) => folders[w]);
  const byPath = writes(p) ? reads.flatMap((d) => WRITE_TOOLS.map((t) => pathRule(t, d))) : [];
  out.push("--disallowedTools", ...p.deny, ...byPath, ...DOORS_DENIED);
  for (const d of reads) out.push("--add-dir", d);
  return out;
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
  /** The run's folders, real paths (`foldersOf`, then `realPath`). */
  folders: Folders;
  /** The repo's check commands, allowed where the policy says `checks`. */
  checks?: readonly string[];
  /** The run's goal's tool policy (experiment: its grants changed by `with: { may }`); absent: its capability's. */
  policy?: ToolPolicy;
  /** The claude binary; default `claude`. */
  bin?: string;
  /** `--settings`: a file or JSON with flaiwheel's hooks; default `hookSettings()` (SPEC §10.8). */
  settings?: string;
}

export interface ClaudeCommand {
  cmd: string[];
  env: Record<string, string>;
  cwd: string;
}

/** The `claude -p` command line, env and cwd for a run, from its capability's tool policy. Pure. */
export function claudeCommand(i: ClaudeCommandInput): ClaudeCommand {
  const policy = i.policy ?? CAPABILITY_MODULES[capabilityOf(i.capability)]!.toolPolicy;
  // stream-json (which needs --verbose with -p): the transcript of every command the agent ran, kept in the run folder
  const cmd = [i.bin ?? "claude", "-p", i.brief, "--output-format", "stream-json", "--verbose"];
  const args = policyArgs(policy, i.folders, i.checks ?? [], i.cwd);
  const firstAddDir = args.indexOf("--add-dir");
  const flags = firstAddDir < 0 ? args : args.slice(0, firstAddDir);
  const dirs = firstAddDir < 0 ? [] : args.slice(firstAddDir);
  cmd.push(...flags);
  cmd.push("--plugin-dir", i.folders.plugin);
  cmd.push("--settings", i.settings ?? hookSettings());
  cmd.push(...dirs);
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

export class ClaudeHarness implements Harness {
  readonly name = "claude";
  /** Read-only runs get no Edit, Write or NotebookEdit; the judge's snapshot is a separate read-only clone. */
  readonly guarantees: ReadonlySet<Guarantee> = new Set<Guarantee>(["read-only"]);

  skills(_run: Pick<RunSpec, "capability">): SkillMode {
    return skillModeOf(this.name);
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
    writeFileAtomic(settings, `${hookSettings()}\n`);
    const f = foldersOf(spec.home, spec.run, spec.subject);
    const { cmd, env, cwd } = claudeCommand({
      run: spec.run,
      capability: spec.capability,
      cwd: spec.cwd,
      env: spec.env,
      brief,
      // real paths: Claude Code matches path rules against the resolved path (a home under /tmp is /private/tmp)
      folders: Object.fromEntries(Object.entries(f).map(([k, v]) => [k, realPath(v)])) as Folders,
      checks: spec.checks ?? [],
      ...(spec.toolPolicy ? { policy: spec.toolPolicy } : {}),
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
