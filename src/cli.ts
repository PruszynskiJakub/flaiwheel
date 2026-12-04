#!/usr/bin/env bun
/**
 * flaiwheel CLI (SPEC §11). Exit codes: 0 ok, 1 error, 2 usage, 3 refused.
 *
 * Authority (SPEC §10.5) comes from the entry point, never from arguments: a check's code is refused everything;
 * `FLAIWHEEL_RUN` set (the launcher's marker in every run's env) makes the caller `agent:<run>`, which gets agent
 * commands only; otherwise the caller is the owner, which gets owner and world commands only, unless it runs inside a
 * live run or check (its process ancestry, src/runtime/confine.ts), whatever it did to its env. A refusal writes
 * nothing.
 */
import { writeSync } from "node:fs";
import { readJournal } from "./journal/index.ts";
import { AGENT_COMMANDS, agentCommand, type AgentArgs } from "./runtime/agent.ts";
import { callerOf, checkRefusal, type Caller } from "./runtime/authority.ts";
import { goalStates, readHistory } from "./kernel/index.ts";
import { explainPolicy, matchPolicy, renderCheck, renderMatch } from "./loader/index.ts";
import { tracker } from "./runtime/context.ts";
import { migrate } from "./runtime/migrate.ts";
import { subjectOfRun } from "./schema/index.ts";
import { confinedIn } from "./runtime/confine.ts";
import { answer, decide, failed, ok, refused, type CommandResult } from "./runtime/owner.ts";
import { knownSubjects, openRuntime, type Env, type Runtime } from "./runtime/repo.ts";
import { renderStatus, renderSubjects } from "./runtime/status.ts";
import { entryLine } from "./runtime/summary.ts";
import { summaryContext, tick } from "./runtime/tick.ts";
import { worldCommand } from "./runtime/world.ts";
import { homePaths, resolveHome } from "./util/fs.ts";

export const USAGE = `usage: flaiwheel <command> [args] [--json]

owner:  tick | watch [--interval <ms>] [--max-ticks <n>] | status [<subject>] | journal <subject>
        approve <subject> <goal> [--note <text>] | reject <subject> <goal> --note <text> | answer <subject> <text>
        policy explain <policy> [--paths <p>…] [--labels <l>…] | policy match <issue> | policy check
        policy migrate <subject>
agent:  brief | status | news | why <goal> | check <name> | finding <title> [--blocking]
        resolve <fid> | outcome <outcome> --note <text> | ask <question> | end ok|waiting|stuck [--note] [--handoff <file>]
world:  world merge <pr> | comment <pr> <text> | resolve <pr> <comment> | push-base <file> <content>
`;

const OWNER_COMMANDS = ["tick", "watch", "status", "journal", "approve", "reject", "answer", "policy", "world"] as const;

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

const VALUE_FLAGS = new Set(["note", "handoff", "interval", "max-ticks"]);
const BOOL_FLAGS = new Set(["blocking"]);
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
function inRun(env: Env): boolean {
  if (env.FLAIWHEEL_RUN || env.FLAIWHEEL_SUBJECT || env.FLAIWHEEL_BRIEF) return true;
  return confinedIn(homePaths(resolveHome(env))) !== undefined;
}

export async function main(argv: string[], env: Env, cwd: string): Promise<CommandResult> {
  const [command, ...rest] = argv;
  if (command === undefined || command === "help" || command === "--help") return ok(USAGE.trimEnd());
  const caller = callerOf(env);
  if (caller.kind === "check") return refused(checkRefusal(command));

  const isAgentCommand = (AGENT_COMMANDS as readonly string[]).includes(command);
  const isOwnerCommand = (OWNER_COMMANDS as readonly string[]).includes(command);
  if (caller.kind === "agent") {
    // `status` is both: from a run it is the agent's view. Anything else from a run is refused (SPEC §10.5).
    if (!isAgentCommand) return refused(`refused: ${command} is ${isOwnerCommand ? "an owner command" : "not an agent command"}`);
  } else if (!isAgentCommand && !isOwnerCommand) return failed(`unknown command: ${command}\n${USAGE.trimEnd()}`, 2);
  else {
    if (!isOwnerCommand) return refused(`refused: ${command} is an agent command`);
    if (inRun(env)) return refused(`refused: ${command} is an owner command`);
  }

  const json = rest.includes("--json");
  const p = parse(rest.filter((a) => a !== "--json"));
  if (typeof p === "string") return failed(`${p}\n${USAGE.trimEnd()}`, 2);
  if (command === "watch") return watch(p, env, cwd);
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
    // the files are read again every tick: a policy edited meanwhile starts new subjects under its new graph
    const rt = openRuntime(env, cwd);
    const seen = new Set<string>();
    await tick(
      rt,
      (line) => emit(1, [line]),
      (line) => {
        seen.add(line);
        if (!notes.has(line)) emit(1, [line]); // a note the tick repeats is said once
      },
    );
    notes = seen;
  }
  return ok();
}

async function dispatch(rt: Runtime, caller: Caller, command: string, p: Parsed, json: boolean): Promise<CommandResult> {
  if (caller.kind === "agent") {
    if (command === "status" && json) return jsonResult(statusJson(rt, subjectOfRun(caller.run)));
    const args: AgentArgs = { positional: p.positional, blocking: p.flags.get("blocking") === true };
    const note = str(p, "note");
    const handoff = str(p, "handoff");
    if (note !== undefined) args.note = note;
    if (handoff !== undefined) args.handoff = handoff;
    return agentCommand(rt, caller.run, command, args);
  }

  const [a, b, ...more] = p.positional;
  switch (command) {
    case "tick": {
      if (p.positional.length > 0) break;
      if (json) {
        const lines: string[] = [];
        const n = await tick(rt, (line) => lines.push(line));
        return jsonResult({ lines: n === 0 ? [...lines, "nothing to do"] : lines });
      }
      const n = await tick(rt, (line) => emit(1, [line]));
      return n === 0 ? ok("nothing to do") : ok();
    }
    case "status":
      if (b !== undefined) break;
      if (json) return jsonResult(a === undefined ? subjectsJson(rt) : statusJson(rt, a));
      return ok(a === undefined ? renderSubjects(rt) : renderStatus(rt, a));
    case "journal": {
      if (a === undefined || b !== undefined) break;
      const entries = readJournal(rt.paths, a);
      if (entries.length === 0) return failed(`no subject ${a}`);
      if (json) return jsonResult(entries);
      const sctx = summaryContext(rt.repo);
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
      const n = Number(arg.replace(/^(issue-|#)/, ""));
      if (!Number.isInteger(n) || n < 1) return failed(`not an issue: ${arg}`, 2);
      const read = tracker(rt).read(n);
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
  return failed(`usage: flaiwheel policy explain <policy> [--paths …] [--labels …] | match <issue> | check | migrate <subject>`, 2);
}

function subjectsJson(rt: Runtime): unknown {
  return knownSubjects(rt.paths).map((s) => {
    const h = readHistory(readJournal(rt.paths, s));
    return { subject: s, policy: h.pinned?.policy ?? null, closed: h.closed?.data.reason ?? null };
  });
}

function statusJson(rt: Runtime, subject: string): unknown {
  const entries = readJournal(rt.paths, subject);
  const h = readHistory(entries);
  if (!h.pinned) throw new Error(`no subject ${subject}`);
  const goals = [...goalStates(entries, h.pinned).values()].map((s) => ({
    goal: s.goal.name,
    state: s.state,
    versions: s.versions,
    blockedBy: s.blockedBy,
    ...(s.dueReason ? { dueReason: s.dueReason } : {}),
  }));
  return { subject, policy: h.pinned.policy, title: h.started?.data.title ?? null, closed: h.closed?.data.reason ?? null, goals };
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
