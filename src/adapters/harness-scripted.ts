#!/usr/bin/env bun
/**
 * The scripted harness (SPEC §10.3): plays `agents.json`, per capability a queue of scripts; the k-th run of a
 * capability (counted over every journal in the home) plays script k (a `<ref>@<subject>` queue counts only its
 * own runs); none left: `flaiwheel end ok` with nothing
 * done. Steps: `cli` (a `flaiwheel` command, through the shim on PATH), `write`, `commit`, `sh`, `sleep`, `exit`.
 *
 * The adapter runs this same file as a child process (`bun harness-scripted.ts <agents.json> <key> <index>`) in
 * the run's cwd and env, in its own process group. It runs inside the tick, so it enforces the time limit itself:
 * at the limit the whole group is killed and the result says `timedOut`; the launcher writes `run.stopped`, or
 * `run.crashed` when the child exits without `run.ended`.
 */
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { z } from "zod";
import { readJournal } from "../journal/index.ts";
import { capabilityOf, isSubjectId } from "../schema/index.ts";
import { ensureDir, homePaths } from "../util/fs.ts";
import { git, gitRaw } from "../util/git.ts";
import { skillModeOf, type Guarantee, type Harness, type HarnessResult, type RunSpec, type SkillMode } from "./harness.ts";

const SELF = import.meta.path;

export const ScriptStep = z.union([
  z.strictObject({ cli: z.array(z.string()).min(1) }),
  z.strictObject({ write: z.strictObject({ path: z.string().min(1), content: z.string() }) }),
  z.strictObject({ commit: z.string().min(1) }),
  z.strictObject({ sh: z.string().min(1) }),
  z.strictObject({ sleep: z.number().int().min(0) }),
  z.strictObject({ exit: z.number().int().min(0).max(255) }),
]);
export type ScriptStep = z.infer<typeof ScriptStep>;

/** `{ "<capability ref>": [script, …] }`, a script being a list of steps. */
export const AgentsFile = z.record(z.string().min(1), z.array(z.array(ScriptStep)));
export type AgentsFile = z.infer<typeof AgentsFile>;

export function readAgents(path: string): AgentsFile {
  if (!existsSync(path)) return {};
  return AgentsFile.parse(JSON.parse(readFileSync(path, "utf8")));
}

/**
 * The queue a run plays from: `<ref>@<subject>` if agents.json has one (fan-out tests address one child), else
 * `<ref>`, else its capability's.
 */
export function scriptKey(agents: AgentsFile, capability: string, subject?: string): string {
  if (subject !== undefined && agents[`${capability}@${subject}`] !== undefined) return `${capability}@${subject}`;
  return agents[capability] !== undefined ? capability : capabilityOf(capability);
}

/** How many other runs of the same key were started in the home: the index of the script this run plays. */
export function scriptIndex(home: string, run: string, key: string, agents: AgentsFile): number {
  const paths = homePaths(home);
  let n = 0;
  if (!existsSync(paths.journalsDir)) return 0;
  const files = readdirSync(paths.journalsDir);
  for (const f of files) {
    const id = f.endsWith(".jsonl") ? f.slice(0, -".jsonl".length) : "";
    if (!isSubjectId(id)) continue;
    for (const e of readJournal(paths, id)) {
      if (e.kind === "run.started" && e.data.run !== run && scriptKey(agents, e.data.capability, id) === key) n++;
    }
  }
  return n;
}

function killGroup(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    // the group is gone already
  }
}

async function* lines(stream: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of stream) {
    buf += decoder.decode(chunk, { stream: true });
    let i: number;
    while ((i = buf.indexOf("\n")) >= 0) {
      yield buf.slice(0, i);
      buf = buf.slice(i + 1);
    }
  }
  buf += decoder.decode();
  if (buf) yield buf;
}

export class ScriptedHarness implements Harness {
  readonly name = "scripted";
  /** Scripts are test fixtures: they do only what they say, and a judge's snapshot is a separate checkout. */
  readonly guarantees: ReadonlySet<Guarantee> = new Set<Guarantee>(["read-only"]);

  skills(_run: Pick<RunSpec, "capability">): SkillMode {
    return skillModeOf("scripted");
  }
  private readonly running = new Set<string>();

  constructor(readonly agentsPath: string) {}

  alive(run: Pick<RunSpec, "run" | "home">): boolean {
    return this.running.has(run.run);
  }

  async start(spec: RunSpec): Promise<HarnessResult> {
    const agents = readAgents(this.agentsPath);
    const key = scriptKey(agents, spec.capability, spec.subject);
    const index = scriptIndex(spec.home, spec.run, key, agents);
    const proc = Bun.spawn([process.execPath, SELF, this.agentsPath, key, String(index)], {
      cwd: spec.cwd,
      env: spec.env,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      detached: true,
    });
    const pidFile = homePaths(spec.home).pid(spec.run);
    ensureDir(dirname(pidFile));
    writeFileSync(pidFile, `${proc.pid}\n`);
    this.running.add(spec.run);
    let timedOut = false;
    const timer =
      spec.timeoutMs !== undefined
        ? setTimeout(() => {
            timedOut = true;
            killGroup(proc.pid);
          }, spec.timeoutMs)
        : undefined;
    try {
      const stderr = new Response(proc.stderr).text();
      for await (const line of lines(proc.stdout)) spec.onOutput?.(line);
      const exited = await proc.exited;
      for (const line of (await stderr).split("\n")) if (line.trim()) spec.onOutput?.(`stderr: ${line}`);
      return { exitCode: timedOut ? null : exited, detached: false, pid: proc.pid, ...(timedOut ? { timedOut } : {}) };
    } finally {
      if (timer) clearTimeout(timer);
      killGroup(proc.pid); // nothing a script started outlives its run
      this.running.delete(spec.run);
      rmSync(pidFile, { force: true });
    }
  }
}

// ---------------------------------------------------------------- the child: one scripted agent

function say(text: string): void {
  const data = Buffer.from(text.endsWith("\n") ? text : `${text}\n`);
  let off = 0;
  while (off < data.length) off += writeSync(1, data, off);
}

function shellQuote(arg: string): string {
  return /^[\w@%+=:,./-]+$/.test(arg) ? arg : JSON.stringify(arg);
}

function sayOutput(out: string, code: number | null): void {
  const text = out.replace(/\n+$/, "");
  for (const line of text ? text.split("\n") : []) say(`  ${line}`);
  if (code !== 0) say(`  [exit ${code ?? "signal"}]`);
}

function runCli(args: string[]): void {
  say(`$ flaiwheel ${args.map(shellQuote).join(" ")}`);
  const p = Bun.spawnSync(["flaiwheel", ...args], { cwd: process.cwd(), env: process.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  sayOutput(`${p.stdout.toString()}${p.stderr.toString()}`, p.exitCode);
}

async function playStep(step: ScriptStep): Promise<void> {
  if ("cli" in step) return runCli(step.cli);
  if ("write" in step) {
    const abs = isAbsolute(step.write.path) ? step.write.path : join(process.cwd(), step.write.path);
    ensureDir(dirname(abs));
    writeFileSync(abs, step.write.content);
    say(`write ${step.write.path} (${Buffer.byteLength(step.write.content)} bytes)`);
    return;
  }
  if ("commit" in step) {
    git(["add", "-A"], { cwd: process.cwd() });
    const r = gitRaw(["commit", "-q", "-m", step.commit], { cwd: process.cwd() });
    say(`commit ${JSON.stringify(step.commit)}`);
    if (r.code !== 0) sayOutput(`${r.stdout}${r.stderr}`, r.code);
    return;
  }
  if ("sh" in step) {
    say(`$ ${step.sh}`);
    const p = Bun.spawnSync(["sh", "-c", step.sh], { cwd: process.cwd(), env: process.env, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    sayOutput(`${p.stdout.toString()}${p.stderr.toString()}`, p.exitCode);
    return;
  }
  if ("sleep" in step) {
    say(`sleep ${step.sleep} ms`);
    await Bun.sleep(step.sleep);
    return;
  }
  process.exit(step.exit);
}

async function child(argv: string[]): Promise<void> {
  const [agentsPath, key, indexArg] = argv;
  if (!agentsPath || !key || indexArg === undefined) {
    say("usage: harness-scripted.ts <agents.json> <key> <index>");
    process.exit(2);
  }
  const script = readAgents(agentsPath)[key]?.[Number(indexArg)];
  if (!script) {
    runCli(["end", "ok"]);
    return;
  }
  for (const step of script) await playStep(step);
}

if (import.meta.main) {
  await child(process.argv.slice(2));
  process.exit(0);
}
