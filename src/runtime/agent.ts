/**
 * Agent commands (SPEC §11), for a live run only: subject and run from the env. Capability-only commands
 * (`finding`, `resolve`, `outcome`) only for their capability. Every reply to a live run, a failed one too, ends
 * with the news line (SPEC §10.4): entries since the run's cursor not written by itself; the reply moves the cursor.
 * The `runtime` evidence of a check the run asked for counts as news (GOLDENS 1: `news: 1 new since seq 11
 * (evidence)` right under `tests passed`): the runtime wrote it. With `--json` the news is a field of the value.
 */
import { existsSync, readFileSync } from "node:fs";
import { branchValue, readHistory, runPhase, type RunInfo } from "../kernel/index.ts";
import { capabilityOf, subjectOfRun, type Capability } from "../schema/index.ts";
import { writeFileAtomic } from "../util/fs.ts";
import { revParse, treeOf } from "../util/git.ts";
import { branchExists } from "../util/worktree.ts";
import { checkEvidence, runCheck } from "../vocab/producers/check.io.ts";
import { endCheckProblems } from "../vocab/capabilities/ends/index.io.ts";
import { storyBranch, type SubjectContext } from "./context.ts";
import { failed, ok, refused, withRetry, type CommandResult } from "./owner.ts";
import { recordHeadAtEnd, stopOwnRun } from "./ended.ts";
import { subjectContext, type Runtime } from "./repo.ts";
import { renderStatus, statusJson } from "./status.ts";
import { explainWhy } from "./why.ts";
import { HANDOFF_CAP, HANDOFF_SECTIONS, isHandoffSection, seedHandoff, setHandoffSection } from "./handoff.ts";
import { moduleOfRun } from "./inputs.ts";

export const AGENT_COMMANDS = ["brief", "status", "news", "why", "check", "finding", "resolve", "outcome", "ask", "handoff", "end"] as const;
const ONLY: Partial<Record<string, Capability>> = { finding: "judge", resolve: "judge", outcome: "decider" };

export interface AgentArgs {
  positional: string[];
  note?: string;
  blocking: boolean;
  json?: boolean;
}


/** The news line, and the cursor moved to the head. */
export function newsLine(ctx: SubjectContext, run: string): string {
  ctx.journal.reload();
  const entries = ctx.journal.entries;
  const path = ctx.paths.cursor(run);
  const started = readHistory(entries).runById.get(run)?.started?.seq ?? 0;
  const cursor = existsSync(path) ? Number(readFileSync(path, "utf8").trim()) || started : started;
  const fresh = entries.filter((e) => e.seq > cursor && e.author !== `agent:${run}`);
  writeFileAtomic(path, `${entries.length}\n`);
  if (fresh.length === 0) return "news: none";
  const kinds = [...new Set(fresh.map((e) => e.kind))];
  return `news: ${fresh.length} new since seq ${cursor} (${kinds.join(", ")})`;
}

/** Every reply to a live run ends with the news, a failed one too (a refusal, which says nothing happened, aside). */
function withNews(ctx: SubjectContext, run: string, r: CommandResult): CommandResult {
  if (r.code === 3) return r;
  if (r.json) {
    const value = JSON.parse(r.out.join("\n")) as Record<string, unknown>;
    return { ...r, out: [JSON.stringify({ ...value, news: newsLine(ctx, run) })] };
  }
  // a failed reply's text is on stderr: the news goes after it there, so it is still the reply's last line
  if (r.code !== 0 && r.err) return { ...r, err: [...r.err, newsLine(ctx, run)] };
  return { ...r, out: [...r.out, newsLine(ctx, run)] };
}

export function agentCommand(rt: Runtime, run: string, command: string, args: AgentArgs): CommandResult {
  const subject = subjectOfRun(run);
  if (rt.env.FLAIWHEEL_SUBJECT && rt.env.FLAIWHEEL_SUBJECT !== subject) return refused(`refused: ${run} is not a run of ${rt.env.FLAIWHEEL_SUBJECT}`);
  const ctx = subjectContext(rt, subject);
  const info = readHistory(ctx.journal.entries).runById.get(run);
  if (!info || runPhase(info) !== "live") return refused(`refused: ${run} is not a live run`);
  const cap = capabilityOf(info.capability);
  const only = ONLY[command];
  if (only && only !== cap) return refused(`refused: ${command} is a ${only} command`);
  try {
    return withNews(ctx, run, withRetry(ctx, () => dispatch(rt, ctx, info, cap, command, args)));
  } finally {
    // the run's work stops at its end (NOTES, Live run 2, N1; Live run 3): once `run.ended` is in the journal a
    // claude run's process tree is killed, this process with it, whatever failed after the append
    if (command === "end" && endedInJournal(ctx, run)) stopOwnRun(ctx, info);
  }
}

/** Whether the run's `run.ended` is in the journal (read again; if even that fails, the end counts as written). */
function endedInJournal(ctx: SubjectContext, run: string): boolean {
  try {
    ctx.journal.reload();
    const info = readHistory(ctx.journal.entries).runById.get(run);
    return info !== undefined && runPhase(info) === "ended";
  } catch {
    return true;
  }
}

function dispatch(rt: Runtime, ctx: SubjectContext, info: RunInfo, cap: Capability, command: string, a: AgentArgs): CommandResult {
  const run = info.run;
  const author = `agent:${run}` as const;
  const [first, ...rest] = a.positional;
  switch (command) {
    case "brief": {
      const p = ctx.paths.brief(run);
      return ok(existsSync(p) ? readFileSync(p, "utf8").replace(/\n+$/, "") : "(no brief)");
    }
    case "news":
      return ok();
    case "status":
      if (a.json) return { code: 0, out: [JSON.stringify(statusJson(rt, ctx.subject))], json: true };
      return ok(renderStatus(rt, ctx.subject, { forAgent: true }));
    case "why": {
      if (!first || rest.length > 0) return failed("usage: flaiwheel why <goal>", 2);
      const r = explainWhy(rt, ctx, run, first);
      return r.ok ? ok(...r.lines) : failed(r.error);
    }
    case "end": {
      const status = first;
      if (status !== "ok" && status !== "waiting" && status !== "stuck") return failed("usage: flaiwheel end ok|waiting|stuck [--note <text>]", 2);
      if (status === "stuck" && a.note === undefined) return failed("end stuck needs --note", 2);
      // SPEC §10.7: refused while the handoff is over 8 KB; its path is in run.ended when the run wrote to it
      const path = ctx.paths.handoff(run);
      const text = existsSync(path) ? readFileSync(path, "utf8") : undefined;
      if (text !== undefined && Buffer.byteLength(text) > HANDOFF_CAP) {
        return failed(`refused: the handoff is ${Buffer.byteLength(text)} bytes, over 8 KB (${HANDOFF_CAP}); shorten a section with \`flaiwheel handoff <section> <text>\`, then end`);
      }
      // the goal's end check (experiment: `with: { check }`): every problem listed, the run stays live to fix them
      const runMod = moduleOfRun(readHistory(ctx.journal.entries), info);
      const problems = status === "ok" ? endCheckProblems(ctx, runMod.textFiles ?? ["spec.md"], runMod.endCheck) : undefined;
      if (problems && problems.length > 0) {
        const n = problems.length;
        return {
          code: 3,
          out: [],
          err: [`refused: ${n} problem${n === 1 ? "" : "s"} to fix before \`flaiwheel end ok\`:`, ...problems.map((p) => `  problem: ${p}`)],
        };
      }
      const wrote = text !== undefined && text !== seedHandoff(readHistory(ctx.journal.entries), info, ctx.paths.handoff);
      recordHeadAtEnd(ctx, info);
      const e = ctx.journal.append(author, {
        kind: "run.ended",
        data: { status, ...(wrote ? { handoff: path } : {}) },
        run,
        ...(a.note !== undefined ? { note: a.note } : {}),
      });
      return ok(`ended ${status} (${e.id})`);
    }
    case "handoff": {
      const usage = `usage: flaiwheel handoff ${HANDOFF_SECTIONS.map(([s]) => s).join("|")} <text>`;
      const text = rest.join(" ");
      if (!first || !isHandoffSection(first) || !text.trim()) return failed(usage, 2);
      const path = ctx.paths.handoff(run);
      const before = existsSync(path) ? readFileSync(path, "utf8") : seedHandoff(readHistory(ctx.journal.entries), info, ctx.paths.handoff);
      const after = setHandoffSection(before, first, text);
      writeFileAtomic(path, after);
      const n = Buffer.byteLength(after);
      return ok(`handoff ${first} written (${n} of ${HANDOFF_CAP} bytes${n > HANDOFF_CAP ? "; over 8 KB: end is refused until it is shorter" : ""})`);
    }
    case "ask": {
      const question = a.positional.join(" ");
      if (!question) return failed("usage: flaiwheel ask <question>", 2);
      const e = ctx.journal.append(author, { kind: "question.asked", data: { question }, run });
      return ok(`asked (${e.id}); now end with \`flaiwheel end waiting\``);
    }
    case "finding": {
      const title = a.positional.join(" ");
      if (!title) return failed("usage: flaiwheel finding <title> [--blocking]", 2);
      const h = readHistory(ctx.journal.entries);
      const n = Math.max(0, ...h.raised.map((f) => Number(f.data.fid.slice(1)))) + 1;
      const diff = info.started?.data.versions.code ?? branchValue(h)?.diff ?? "none";
      const fid = `F${n}`;
      ctx.journal.append(author, { kind: "finding.raised", data: { fid, blocking: a.blocking, title, diff }, run }, );
      return ok(`raised ${fid} (${a.blocking ? "blocking" : "non-blocking"}) at ${diff}`);
    }
    case "resolve": {
      const fid = first;
      if (!fid || rest.length > 0) return failed("usage: flaiwheel resolve <fid>", 2);
      const h = readHistory(ctx.journal.entries);
      if (!h.raised.some((f) => f.data.fid === fid)) return failed(`no finding ${fid}`);
      const diff = info.started?.data.versions.code ?? branchValue(h)?.diff ?? "none";
      ctx.journal.append(author, { kind: "finding.resolved", data: { fid, diff }, run });
      return ok(`resolved ${fid} at ${diff}`);
    }
    case "outcome": {
      // experiment: the values are the goal's (`with: { of }`), today's four by default
      const choices = moduleOfRun(readHistory(ctx.journal.entries), info).choices ?? [];
      const outcome = choices.find((o) => o === first);
      if (!outcome || rest.length > 0) return failed(`usage: flaiwheel outcome ${choices.join("|")} --note <text>`, 2);
      if (a.note === undefined) return failed("outcome needs --note", 2);
      const e = ctx.journal.append(author, { kind: "outcome.recorded", data: { outcome }, run, note: a.note });
      return ok(`recorded outcome ${outcome} (${e.id})`);
    }
    case "check":
      return check(rt, ctx, info, cap, first, rest);
  }
  return failed(`unknown command: ${command}`, 2);
}

/** `flaiwheel check <name>` (SPEC §9): the check on the committed head; uncommitted files are named, not checked. */
function check(rt: Runtime, ctx: SubjectContext, info: RunInfo, _cap: Capability, name: string | undefined, rest: string[]): CommandResult {
  if (!name || rest.length > 0) return failed("usage: flaiwheel check <name>", 2);
  if (rt.config.checks[name] === undefined) return failed(`no check named ${name} in repo.yaml`);
  const branch = storyBranch(ctx.subject);
  if (!branchExists(ctx.repo, branch)) return failed(`nothing committed on ${branch} yet`);
  const ref = `refs/heads/${branch}`;
  const commit = revParse(ctx.repo, ref);
  const tree = treeOf(ctx.repo, ref);
  const graph = readHistory(ctx.journal.entries).pinned;
  const goal = graph?.goals.find((g) => g.producer.kind === "run" && g.producer.name === name);
  const worktree = info.started?.data.runner === "worktree" ? info.started.data.cwd : undefined;
  const out = runCheck(ctx, {
    check: name,
    goal: goal?.name ?? name,
    on: goal ? goal.on.filter((t) => t !== "base") : [],
    tree,
    commit,
    logOwner: info.run,
    ...(worktree ? { uncommittedIn: worktree } : {}),
  });
  if (goal) ctx.journal.append("runtime", checkEvidence(goal.name, out, info.run));
  const n = out.uncommitted.length;
  const ignored = n > 0 ? `; ${n} uncommitted file${n === 1 ? "" : "s"} not checked: ${out.uncommitted.join(", ")}` : "";
  return ok(`${out.detail.summary} (log: ${out.detail.log})${ignored}`);
}
