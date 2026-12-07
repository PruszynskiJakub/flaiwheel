#!/usr/bin/env bun
/**
 * flaiwheel CLI (SPEC §11). Exit codes: 0 ok, 1 error, 2 usage, 3 refused.
 *
 * Authority (SPEC §10.4) comes from the entry point, never from arguments: a check's code is refused everything;
 * `FLAIWHEEL_RUN` set (the launcher's marker in every run's env) makes the caller `agent:<run>`, which gets agent
 * commands only; otherwise the caller is the owner, which gets owner and world commands only, unless it runs inside a
 * live run or check (its process ancestry, src/runtime/confine.ts), whatever it did to its env. A refusal writes
 * nothing.
 */
import { writeSync } from "node:fs";
import { readJournal } from "./journal/index.ts";
import { AGENT_COMMANDS, agentCommand, type AgentArgs } from "./runtime/agent.ts";
import { authorize, callerOf, type Caller } from "./runtime/authority.ts";
import { readHistory } from "./kernel/index.ts";
import { isIssueId } from "./schema/index.ts";
import { explainPolicy, matchPolicy, renderCheck, renderMatch } from "./loader/index.ts";
import { init } from "./runtime/init.ts";
import { migrate } from "./runtime/migrate.ts";
import { confinedIn } from "./runtime/confine.ts";
import { answer, decide, failed, ok, refused, type CommandResult } from "./runtime/owner.ts";
import { knownIssues, openRuntime, statePathsFor, type Env, type Runtime } from "./runtime/repo.ts";
import { renderIssues, renderStatus, statusJson } from "./runtime/status.ts";
import { entryLine } from "./runtime/summary.ts";
import { summaryContext, tick } from "./runtime/tick.ts";
import { worldCommand } from "./runtime/world.ts";

export const USAGE = `usage: flaiwheel <command> [args] [--json]

owner:  init [--github <owner/name>] | tick | watch [--interval <ms>] [--max-ticks <n>] | status [<issue>] | journal <issue>
        approve <issue> <goal> [--note <text>] | reject <issue> <goal> --note <text> | answer <issue> <text>
        policy explain <policy> [--paths <p>…] [--labels <l>…] | policy match <issue> | policy check
        policy migrate <issue>
agent:  brief | status | why <goal> | check <name> | ask <question> | end ok|waiting|stuck [--note <text>]
world:  world merge <pr> | comment <pr> <text> | resolve <pr> <comment> | push-base <file> <content>
        (local forge only)
`;

function emit(fd: 1 | 2, lines: string[]): void {
  for (const l of lines) {
    const data = Buffer.from(`${l}\n`);
    let off = 0;
    while (off < data.length) off += writeSync(fd, data, off);
  }
}

interface Parsed {
  positional: string[];
  flags: Map<string, string | true>;
  lists: Map<string, string[]>;
}

const VALUE_FLAGS = new Set(["note", "interval", "max-ticks", "github"]);
const BOOL_FLAGS = new Set<string>();
/** Flags that take every following argument up to the next flag; commas also separate. */
const LIST_FLAGS = new Set(["paths", "labels"]);

function parse(args: string[]): Parsed | string {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  const lists = new Map<string, string[]>();
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    const name = a.slice(2);
    if (VALUE_FLAGS.has(name)) {
      const v = args[++i];
      if (v === undefined) return `--${name} needs a value`;
      flags.set(name, v);
    } else if (BOOL_FLAGS.has(name)) flags.set(name, true);
    else if (LIST_FLAGS.has(name)) {
      const list = lists.get(name) ?? [];
      while (i + 1 < args.length && !args[i + 1]!.startsWith("--")) list.push(...args[++i]!.split(",").filter(Boolean));
      lists.set(name, list);
    } else return `unknown flag ${a}`;
  }
  return { positional, flags, lists };
}

function str(p: Parsed, flag: string): string | undefined {
  const v = p.flags.get(flag);
  return typeof v === "string" ? v : undefined;
}

/**
 * True when the caller is inside a run or a check: its env carries one of the launcher's run markers, or it
 * descends from a live run's or check's process group (src/runtime/confine.ts), however it changed its env.
 * Such a caller is never the owner.
 */
function inRun(env: Env, cwd: string): boolean {
  if (env.FLAIWHEEL_RUN || env.FLAIWHEEL_ISSUE || env.FLAIWHEEL_BRIEF || env.FLAIWHEEL_OUT) return true;
  const paths = statePathsFor(env, cwd);
  return paths !== undefined && confinedIn(paths) !== undefined;
}

export async function main(argv: string[], env: Env, cwd: string): Promise<CommandResult> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "help" || command === "--help") return ok(USAGE.trimEnd());
  const caller = callerOf(env);
  const verdict = authorize(command, caller, AGENT_COMMANDS, () => inRun(env, cwd));
  if (!verdict.ok) return verdict.code === 2 ? failed(`${verdict.line}\n${USAGE.trimEnd()}`, 2) : refused(verdict.line);

  const json = rest.includes("--json");
  const p = parse(rest.filter((a) => a !== "--json"));
  if (typeof p === "string") return failed(`${p}\n${USAGE.trimEnd()}`, 2);
  if (command === "init") {
    if (p.positional.length > 0) return failed(USAGE.trimEnd(), 2);
    const github = str(p, "github");
    const r = init(env, cwd, github === undefined ? {} : { github });
    return json ? asJson(r) : r;
  }
  if (command === "watch") return json ? failed(`watch has no --json form (it prints as it goes)\n${USAGE.trimEnd()}`, 2) : watch(p, env, cwd);
  const rt = openRuntime(env, cwd);
  const r = await dispatch(rt, caller, command, p, json);
  return json && !r.json ? asJson(r) : r;
}

/** `--json` (SPEC §11): one JSON value. Commands without their own shape give `{ code, out, err }`. */
function asJson(r: CommandResult): CommandResult {
  const value = { code: r.code, out: r.out, ...(r.err ? { err: r.err } : {}) };
  return { code: r.code, out: [JSON.stringify(value)], json: true };
}

function jsonResult(value: unknown): CommandResult {
  return { code: 0, out: [JSON.stringify(value)], json: true };
}

/** `watch`: a tick every `--interval` ms (default 5000), `--max-ticks` times (default: until killed). */
async function watch(p: Parsed, env: Env, cwd: string): Promise<CommandResult> {
  if (p.positional.length > 0) return failed(USAGE.trimEnd(), 2);
  const interval = Number(str(p, "interval") ?? 5000);
  const maxTicks = str(p, "max-ticks") === undefined ? Infinity : Number(str(p, "max-ticks"));
  if (!Number.isInteger(interval) || interval < 0) return failed("--interval needs a whole number of ms", 2);
  if (maxTicks !== Infinity && (!Number.isInteger(maxTicks) || maxTicks < 1)) return failed("--max-ticks needs a whole number ≥ 1", 2);
  let notes = new Set<string>();
  for (let n = 0; n < maxTicks; n++) {
    if (n > 0) await Bun.sleep(interval);
    // the files are read again every tick: a policy edited meanwhile starts new issues under its new graph
    const seen = new Set<string>();
    // a note the tick repeats is said once; a line that is no entry goes to stderr
    const once = (fd: 1 | 2) => (line: string) => {
      seen.add(line);
      if (!notes.has(line)) emit(fd, [line]);
    };
    try {
      const rt = openRuntime(env, cwd);
      await tick(rt, (line) => emit(1, [line]), once(1), once(2));
    } catch (err) {
      // the first tick's failure is the command's (a home that can't run); later, a tick that fails (repo.yaml refused
      // mid-edit, the world unreachable) ends without its rest and the loop goes on
      if (n === 0) throw err;
      once(2)(`tick failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    notes = seen;
  }
  return ok();
}

async function dispatch(rt: Runtime, caller: Caller, command: string, p: Parsed, json: boolean): Promise<CommandResult> {
  if (caller.kind === "agent") {
    // `status --json` too goes through the agent's checks (a live run, its issue)
    const args: AgentArgs = { positional: p.positional, json };
    const note = str(p, "note");
    if (note !== undefined) args.note = note;
    return agentCommand(rt, caller.run, command, args);
  }

  const [a, b, ...more] = p.positional;
  switch (command) {
    case "tick": {
      if (p.positional.length > 0) break;
      if (json) {
        const lines: string[] = [];
        const n = await tick(rt, (line) => lines.push(line), undefined, (line) => emit(2, [line]));
        return jsonResult({ lines: n === 0 ? [...lines, "nothing to do"] : lines });
      }
      // a line that is no journal entry is a note on stderr: it never makes the tick's output new (SPEC §12)
      const n = await tick(rt, (line) => emit(1, [line]), undefined, (line) => emit(2, [line]));
      return n === 0 ? ok("nothing to do") : ok();
    }
    case "status":
      if (b !== undefined) break;
      if (json) return jsonResult(a === undefined ? issuesJson(rt) : statusJson(rt, a));
      return ok(a === undefined ? renderIssues(rt) : renderStatus(rt, a));
    case "journal": {
      if (a === undefined || b !== undefined) break;
      if (!isIssueId(a)) return failed(`not an issue: ${a}`, 2);
      const entries = readJournal(rt.paths, a);
      if (entries.length === 0) return failed(`no issue ${a}`);
      if (json) return jsonResult(entries);
      const sctx = summaryContext(rt);
      return ok(...entries.map((e) => entryLine(entries, e, sctx)));
    }
    case "approve":
    case "reject": {
      if (a === undefined || b === undefined || more.length > 0) break;
      const note = str(p, "note");
      if (command === "reject" && note === undefined) return failed("reject needs --note <text>", 2);
      return decide(rt, a, b, command, note);
    }
    case "answer":
      if (a === undefined || b === undefined) break;
      return answer(rt, a, [b, ...more].join(" "));
    case "world":
      return worldCommand(rt, p.positional);
    case "policy":
      return policyCommand(rt, p);
  }
  return failed(USAGE.trimEnd(), 2);
}

/** `policy explain|match|check|migrate` (SPEC §11). */
function policyCommand(rt: Runtime, p: Parsed): CommandResult {
  const [sub, arg, ...more] = p.positional;
  switch (sub) {
    case "explain": {
      if (arg === undefined || more.length > 0) break;
      const paths = p.lists.get("paths");
      const labels = p.lists.get("labels");
      const r = explainPolicy(rt.load, arg, { base: rt.config.base, ...(paths ? { paths } : {}), ...(labels ? { labels } : {}) });
      return r.ok ? ok(r.text) : failed(r.error);
    }
    case "match": {
      if (arg === undefined || more.length > 0) break;
      // `7`, `#7` or `issue-7`
      const n = isIssueId(arg) ? Number(/^issue-([0-9]+)/.exec(arg)![1]) : Number(arg.replace(/^#/, ""));
      if (!Number.isInteger(n) || n < 1) return failed(`not an issue: ${arg}`, 2);
      const read = rt.tracker.read(n);
      if (!read) return failed(`no issue #${n} in the tracker`);
      if (!read.ok) return failed(`issue #${n} is malformed: ${read.error}`);
      const issue = { number: n, title: read.issue.title, labels: read.issue.labels, assignee: read.issue.assignee };
      return ok(renderMatch(matchPolicy(rt.load, issue, rt.config.owner), issue));
    }
    case "check": {
      if (arg !== undefined) break;
      const text = renderCheck(rt.load);
      return rt.load.ok ? ok(text) : { code: 1, out: text.split("\n") };
    }
    case "migrate":
      if (arg === undefined || more.length > 0) break;
      return migrate(rt, arg);
  }
  return failed(`usage: flaiwheel policy explain <policy> [--paths …] [--labels …] | match <issue> | check | migrate <issue>`, 2);
}

function issuesJson(rt: Runtime): unknown {
  return knownIssues(rt.paths).map((s) => {
    const h = readHistory(readJournal(rt.paths, s));
    return { issue: s, policy: h.pinned?.policy ?? null, closed: h.closed?.data.reason ?? null };
  });
}

if (import.meta.main) {
  let r: CommandResult;
  try {
    r = await main(process.argv.slice(2), process.env, process.cwd());
  } catch (err) {
    r = failed(`error: ${err instanceof Error ? err.message : String(err)}`);
  }
  emit(1, r.out);
  if (r.err) emit(2, r.err);
  process.exit(r.code);
}
