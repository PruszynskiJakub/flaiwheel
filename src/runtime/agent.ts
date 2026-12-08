/**
 * Agent commands (SPEC §11), for a live run only: issue and run from the env. `brief`, `status`, `why`, `check`,
 * `ask`, `end`. `end ok` checks each delivered file of the run's goal first (SPEC §10.1): any problem refuses it
 * (exit 3, one line per problem, nothing written); else it writes the finding entries a `findings.json` makes, then
 * `run.ended` with each delivered file's sha256.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openFindings, readHistory, rulesOf, runPhase, type RunInfo } from "../kernel/index.ts";
import { runIssue, type FlatGoal } from "../schema/index.ts";
import { revParse, treeOf } from "../util/git.ts";
import { branchExists } from "../util/worktree.ts";
import { checkEvidence, runCheck } from "../vocab/check.io.ts";
import { checkDelivered, deliveredFiles, FINDINGS_FILE, findingsEntries, nextFid, parseFindings, refusalLine } from "../vocab/index.ts";
import { readDelivered, sha256Hex } from "../vocab/delivered/index.io.ts";
import { storyBranch, type IssueContext } from "./context.ts";
import { failed, ok, refused, withRetry, type CommandResult } from "./owner.ts";
import { recordHeadAtEnd, stopOwnRun } from "./ended.ts";
import { issueContext, type Runtime } from "./repo.ts";
import { renderStatus, statusJson } from "./status.ts";
import { explainWhy } from "./why.ts";

export const AGENT_COMMANDS = ["brief", "status", "why", "check", "ask", "end"] as const;

export interface AgentArgs {
  positional: string[];
  note?: string;
  json?: boolean;
}

export function agentCommand(rt: Runtime, run: string, command: string, args: AgentArgs): CommandResult {
  let issue: string;
  try {
    issue = runIssue(run);
  } catch {
    return refused(`refused: ${run} is not a run id`);
  }
  if (rt.env.FLAIWHEEL_ISSUE && rt.env.FLAIWHEEL_ISSUE !== issue) return refused(`refused: ${run} is not a run of ${rt.env.FLAIWHEEL_ISSUE}`);
  const ctx = issueContext(rt, issue);
  const info = readHistory(ctx.journal.entries).runById.get(run);
  if (!info || runPhase(info) !== "live") return refused(`refused: ${run} is not a live run`);
  try {
    // a check runs once, outside the retry: a conflict only redoes its evidence append (SPEC §9)
    if (command === "check") return check(rt, ctx, info, args.positional[0], args.positional.slice(1));
    return withRetry(ctx, () => dispatch(rt, ctx, info, command, args));
  } finally {
    // the run's work stops at its end: once `run.ended` is in the journal a claude run's process tree is killed,
    // this process with it, whatever failed after the append
    if (command === "end" && endedInJournal(ctx, run)) stopOwnRun(ctx, info);
  }
}

/** Whether the run's `run.ended` is in the journal (read again; if even that fails, the end counts as written). */
function endedInJournal(ctx: IssueContext, run: string): boolean {
  try {
    ctx.journal.reload();
    const info = readHistory(ctx.journal.entries).runById.get(run);
    return info !== undefined && runPhase(info) === "ended";
  } catch {
    return true;
  }
}

/** The run's goal in the pinned graph. */
function goalOf(ctx: IssueContext, info: RunInfo): FlatGoal | undefined {
  return readHistory(ctx.journal.entries).pinned?.goals.find((g) => g.name === info.goal);
}

function dispatch(rt: Runtime, ctx: IssueContext, info: RunInfo, command: string, a: AgentArgs): CommandResult {
  const run = info.run;
  const author = `agent:${run}` as const;
  const [first, ...rest] = a.positional;
  switch (command) {
    case "brief": {
      const p = ctx.paths.run(run).brief;
      return ok(existsSync(p) ? readFileSync(p, "utf8").replace(/\n+$/, "") : "(no brief)");
    }
    case "status":
      if (a.json) return { code: 0, out: [JSON.stringify(statusJson(rt, ctx.issue))], json: true };
      return ok(renderStatus(rt, ctx.issue, { forAgent: true }));
    case "why": {
      if (!first || rest.length > 0) return failed("usage: flaiwheel why <goal>", 2);
      const r = explainWhy(rt, ctx, run, first);
      return r.ok ? ok(...r.lines) : failed(r.error);
    }
    case "end": {
      const status = first;
      if (status !== "ok" && status !== "waiting" && status !== "stuck") return failed("usage: flaiwheel end ok|waiting|stuck [--note <text>]", 2);
      if (status === "stuck" && a.note === undefined) return failed("end stuck needs --note", 2);
      // `ask`, then `end waiting` (SPEC §11): a run that asked nothing has nothing to wait for
      if (status === "waiting" && !info.question) return refused("refused: end waiting needs a question first: `flaiwheel ask <question>`");
      return status === "ok" ? endOk(ctx, info, a.note) : endOther(ctx, info, status, a.note);
    }
    case "ask": {
      const question = a.positional.join(" ");
      if (!question) return failed("usage: flaiwheel ask <question>", 2);
      const e = ctx.journal.append(author, { kind: "question.asked", data: { question }, run });
      return ok(`asked (${e.id}); now end with \`flaiwheel end waiting\``);
    }
  }
  return failed(`unknown command: ${command}`, 2);
}

function endOther(ctx: IssueContext, info: RunInfo, status: "waiting" | "stuck", note: string | undefined): CommandResult {
  recordHeadAtEnd(ctx, info);
  const e = ctx.journal.append(`agent:${info.run}`, {
    kind: "run.ended",
    data: { status },
    run: info.run,
    ...(note !== undefined ? { note } : {}),
  });
  return ok(`ended ${status} (${e.id})`);
}

/** The code's diff the run started at: its `run.started` version of the `on:` goal that makes code (SPEC §6). */
function startDiff(ctx: IssueContext, info: RunInfo, goal: FlatGoal): string {
  const graph = readHistory(ctx.journal.entries).pinned;
  for (const t of goal.on) {
    const target = graph?.goals.find((g) => g.name === t);
    if (target && rulesOf(target).makes === "code") return info.started?.data.versions[t] ?? "";
  }
  return "";
}

/** `end ok` (SPEC §10.1, §11): check the delivered files, write the finding entries, then `run.ended`. */
function endOk(ctx: IssueContext, info: RunInfo, note: string | undefined): CommandResult {
  const run = info.run;
  const author = `agent:${run}` as const;
  const goal = goalOf(ctx, info);
  const outDir = ctx.paths.run(run).out;
  const names = goal ? deliveredFiles(goal) : [];
  const bytes = readDelivered(outDir, names);
  const h = readHistory(ctx.journal.entries);
  // a retry after a JournalConflict sees the finding entries this run already wrote: decide as before them, and
  // skip them below, so none is written twice and a fid the run itself resolved still counts as open
  const own = ctx.journal.entries.filter((e) => e.run === run && (e.kind === "finding.raised" || e.kind === "finding.resolved"));
  const before = own[0] ? own[0].seq - 1 : Infinity;
  const open = new Set(openFindings(h, before).map((f) => f.data.fid));
  const problems = goal ? checkDelivered(goal, bytes, { openFids: open }) : [];
  if (problems.length > 0) return { code: 3, out: [], err: problems.map((p) => refusalLine(join(outDir, p.file), p)) };

  const lines: string[] = [];
  if (goal?.delivers?.findings) {
    const parsed = parseFindings(bytes[FINDINGS_FILE], open);
    if (parsed.ok) {
      const fids = h.raised.filter((f) => f.seq <= before).map((f) => f.data.fid);
      const entries = findingsEntries(parsed.value, { nextFid: nextFid(fids), diff: startDiff(ctx, info, goal), open });
      for (const [i, e] of entries.entries()) {
        if (i >= own.length) ctx.journal.append(author, { ...e, run } as Parameters<typeof ctx.journal.append>[1]);
        lines.push(e.kind === "finding.raised" ? `raised ${e.data.fid} (${e.data.blocking ? "blocking" : "note"}) at ${e.data.diff}` : `resolved ${e.data.fid} at ${e.data.diff}`);
      }
    }
  }
  const files: Record<string, string> = {};
  for (const n of names) {
    const b = bytes[n];
    if (b !== undefined) files[n] = sha256Hex(b);
  }
  recordHeadAtEnd(ctx, info);
  const e = ctx.journal.append(author, {
    kind: "run.ended",
    data: { status: "ok", ...(Object.keys(files).length > 0 ? { files } : {}) },
    run,
    ...(note !== undefined ? { note } : {}),
  });
  return ok(...lines, `ended ok (${e.id})`);
}

/** `flaiwheel check <name>` (SPEC §9): the check on the committed head; uncommitted files are named, not checked. */
function check(rt: Runtime, ctx: IssueContext, info: RunInfo, name: string | undefined, rest: string[]): CommandResult {
  if (!name || rest.length > 0) return failed("usage: flaiwheel check <name>", 2);
  if (rt.config.checks[name] === undefined) return failed(`no check named ${name} in repo.yaml`);
  const branch = storyBranch(ctx.issue);
  if (!branchExists(ctx.repo, branch)) return failed(`nothing committed on ${branch} yet`);
  const ref = `refs/heads/${branch}`;
  const commit = revParse(ctx.repo, ref);
  const tree = treeOf(ctx.repo, ref);
  const graph = readHistory(ctx.journal.entries).pinned;
  const goal = graph?.goals.find((g) => g.keyword === "check" && g.target === name);
  const worktree = info.started?.data.workspace === "worktree" ? info.started.data.cwd : undefined;
  const startedAt = ctx.journal.entries.length;
  const out = runCheck(ctx, {
    check: name,
    goal: goal?.name ?? name,
    on: goal ? goal.on.filter((t) => t !== "base") : [],
    tree,
    commit,
    logOwner: info.run,
    ...(worktree ? { uncommittedIn: worktree } : {}),
  });
  let skipped = "";
  if (goal) {
    // the journal as it is now: a conflict reloads and decides again whether the evidence still goes in
    withRetry(ctx, () => {
      skipped = evidenceSkipped(ctx, info.run, goal.name, out.versions, startedAt);
      if (!skipped) ctx.journal.append("runtime", checkEvidence(goal.name, out, info.run));
      return ok();
    });
  }
  const n = out.uncommitted.length;
  const ignored = n > 0 ? `; ${n} uncommitted file${n === 1 ? "" : "s"} not checked: ${out.uncommitted.join(", ")}` : "";
  const notRecorded = skipped ? `; not recorded: ${skipped}` : "";
  return ok(`${out.detail.summary} (log: ${out.detail.log})${ignored}${notRecorded}`);
}

/** Why a check's evidence no longer goes in: its run is no longer live, or evidence for the goal at the same versions came after the check began. */
function evidenceSkipped(ctx: IssueContext, run: string, goal: string, versions: Record<string, string>, startedAt: number): string {
  const entries = ctx.journal.entries;
  const info = readHistory(entries).runById.get(run);
  if (!info || runPhase(info) !== "live") return `${run} is no longer live`;
  const same = (v: Record<string, string>) => Object.keys(v).length === Object.keys(versions).length && Object.entries(versions).every(([k, x]) => v[k] === x);
  const newer = entries.slice(startedAt).some((e) => e.kind === "evidence" && e.data.goal === goal && same(e.data.versions));
  return newer ? `newer evidence for ${goal} at ${Object.values(versions).join(", ")}` : "";
}
