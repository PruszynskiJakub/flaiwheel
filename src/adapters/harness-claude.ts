/**
 * The claude harness (SPEC §10.3): `claude -p` (Claude Code, non-interactive) in the run's folder with the brief
 * as the prompt, `--output-format json`, a permission mode, the tools each capability may use, `--add-dir` for the
 * run and subject folders, `--model` from the crew, and the run's env without the calling session's `CLAUDECODE` /
 * `CLAUDE_CODE_*` variables. Detached in its own process group with a pid file; the reconciler enforces `time`
 * and sees a crash, and records `run.cost` from the JSON result once the process is gone.
 *
 * Permissions (NOTES.md, Chunk 5b): nobody is there to answer a prompt, so every tool a run needs is granted up
 * front and the rest are denied. Only a builder, which works in its own worktree, gets
 * `--dangerously-skip-permissions`; a writer may edit files but runs Bash only for `flaiwheel`; a judge and a
 * decider are read-only (no Edit, Write or NotebookEdit; Bash only for `flaiwheel` and reading git).
 *
 * `claudeCommand` is pure and unit-tested; tests never start claude.
 */
import { spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { capabilityOf, type Capability } from "../schema/index.ts";
import { ensureDir, homePaths, writeFileAtomic } from "../util/fs.ts";
import type { Guarantee, Harness, HarnessResult, RunSpec } from "./harness.ts";

/** Env of a calling Claude Code session that must not leak into the run's own session (SPEC §10.3). */
export const PARENT_SESSION_ENV = /^(CLAUDECODE|CLAUDE_CODE_.*)$/;

export const READ_ONLY_DENIED = ["Edit", "Write", "NotebookEdit"];

/** Tools each capability may use without asking. */
export const ALLOWED_TOOLS: Record<Capability, string[]> = {
  builder: [], // --dangerously-skip-permissions: every tool, in its own worktree
  writer: ["Read", "Glob", "Grep", "Edit", "Write", "Bash(flaiwheel:*)"],
  judge: ["Read", "Glob", "Grep", "Bash(flaiwheel:*)", "Bash(git diff:*)", "Bash(git log:*)", "Bash(git show:*)", "Bash(git status:*)"],
  decider: ["Read", "Glob", "Grep", "Bash(flaiwheel:*)"],
};

export interface ClaudeCommandInput {
  run: string;
  capability: string;
  cwd: string;
  /** The run's env as the launcher built it (FLAIWHEEL_*, the shim first on PATH). */
  env: Record<string, string>;
  /** The brief's text: the prompt. */
  brief: string;
  model?: string;
  /** Folders outside the cwd the run reads or writes: its run folder (brief, handoff) and the subject folder. */
  addDirs: string[];
  /** The claude binary; default `claude`. */
  bin?: string;
}

export interface ClaudeCommand {
  cmd: string[];
  env: Record<string, string>;
  cwd: string;
}

/** The `claude -p` command line, env and cwd for a run. Pure. */
export function claudeCommand(i: ClaudeCommandInput): ClaudeCommand {
  const cap = capabilityOf(i.capability);
  const cmd = [i.bin ?? "claude", "-p", i.brief, "--output-format", "json"];
  if (cap === "builder") cmd.push("--dangerously-skip-permissions");
  else {
    cmd.push("--permission-mode", "default");
    cmd.push("--allowedTools", ALLOWED_TOOLS[cap].join(" "));
    if (cap !== "writer") cmd.push("--disallowedTools", READ_ONLY_DENIED.join(" "));
  }
  for (const d of i.addDirs) cmd.push("--add-dir", d);
  if (i.model) cmd.push("--model", i.model);
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(i.env)) if (!PARENT_SESSION_ENV.test(k)) env[k] = v;
  return { cmd, env, cwd: i.cwd };
}

/** Tokens from `claude -p --output-format json`'s result, if it reports usage. */
export function tokensOf(output: string): number | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(output.trim().split("\n").filter(Boolean).at(-1) ?? "");
  } catch {
    return undefined;
  }
  const usage = (parsed as { usage?: Record<string, unknown> } | null)?.usage;
  if (!usage || typeof usage !== "object") return undefined;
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

/** `runs/<run>/output.json`: what claude printed. */
export function outputPath(home: string, run: string): string {
  return join(homePaths(home).runDir(run), "output.json");
}

/** The tokens a finished claude run reported, read from its output file. */
export function runTokens(home: string, run: string): number | undefined {
  const p = outputPath(home, run);
  if (!existsSync(p)) return undefined;
  return tokensOf(readFileSync(p, "utf8"));
}

export class ClaudeHarness implements Harness {
  readonly name = "claude";
  /** Read-only runs get no Edit, Write or NotebookEdit; the judge's snapshot is a separate read-only checkout. */
  readonly guarantees: ReadonlySet<Guarantee> = new Set<Guarantee>(["read-only"]);

  constructor(
    private readonly model: string | undefined,
    private readonly bin = "claude",
  ) {}

  alive(run: Pick<RunSpec, "run">): boolean {
    void run;
    return false; // the reconciler reads the pid file (src/runtime/tick.ts)
  }

  async start(spec: RunSpec): Promise<HarnessResult> {
    const p = homePaths(spec.home);
    const runDir = p.runDir(spec.run);
    ensureDir(runDir);
    ensureDir(p.subjectDir(spec.subject));
    const briefPath = spec.env.FLAIWHEEL_BRIEF ?? p.brief(spec.run);
    const brief = readFileSync(briefPath, "utf8");
    const { cmd, env, cwd } = claudeCommand({
      run: spec.run,
      capability: spec.capability,
      cwd: spec.cwd,
      env: spec.env,
      brief,
      addDirs: [runDir, p.subjectDir(spec.subject)],
      bin: this.bin,
      ...(this.model ? { model: this.model } : {}),
    });
    const out = openSync(outputPath(spec.home, spec.run), "w");
    try {
      const child = spawn(cmd[0]!, cmd.slice(1), { cwd, env, detached: true, stdio: ["ignore", out, out] });
      child.on("error", () => {}); // no pid then: the reconciler sees the run gone and records the crash
      child.unref();
      if (child.pid === undefined) throw new Error(`could not start ${cmd[0]}`);
      writeFileAtomic(p.pid(spec.run), `${child.pid}\n`);
      spec.onOutput?.(`started ${cmd[0]} -p (pid ${child.pid}, output in ${outputPath(spec.home, spec.run)})`);
      return { exitCode: null, detached: true, pid: child.pid };
    } finally {
      closeSync(out);
    }
  }
}
