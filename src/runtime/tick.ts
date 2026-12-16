/**
 * One tick (SPEC §12): observe, reconcile, settle, launch, the waiting list. Each phase goes over every open
 * issue before the next starts; a launched run's issue is settled again right after its run. A run planned
 * while settling starts in the same tick; one planned after a run (the second settle)
 * starts on the next (at most one launch per issue per tick).
 *
 * Every entry appended is printed as one line (src/runtime/summary.ts), a scripted agent's output indented
 * between them; entries an agent's own CLI calls append are printed once its run is over, and entries appended
 * between ticks by a run (a detached run's end, findings, questions, the checks it asked for) at the start of the
 * next tick. A cursor per issue in the state (`journals/<issue>.printed`) says how far is printed; an owner's
 * entries are never printed here (the owner's command printed them). A line that isn't an
 * entry (a refusal the tick repeats, a branch moved after its run, a journal that kept moving) is a note: it never
 * counts as new output, so a tick that appended nothing still prints `nothing to do` (SPEC §12).
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runAlive, runTokens } from "../adapters/harness-claude.ts";
import { GhError } from "../adapters/gh.ts";
import { isDetached } from "../adapters/harness.ts";
import { JournalConflict, readJournal } from "../journal/index.ts";
import { matchPolicy, type ListedIssue } from "../loader/index.ts";
import {
  activeRun,
  finishedPolicy,
  goalStates,
  isIdle,
  issuePhase,
  OBSERVED,
  pinnedGraph,
  readHistory,
  runPhase,
  step,
  UNLISTED,
  type Move,
  type RunInfo,
} from "../kernel/index.ts";
import { compareIssues, type Entry, type FlatGraph } from "../schema/index.ts";
import { checkEvidence, runCheck } from "../vocab/check.io.ts";
import { readDelivered, textHash } from "../vocab/delivered/index.io.ts";
import { WAITS } from "../vocab/waits/index.ts";
import { WAIT_READERS } from "../vocab/waits/index.io.ts";
import { issueNumberOf } from "../vocab/context.io.ts";
import { gitRaw } from "../util/git.ts";
import { writeFileAtomic } from "../util/fs.ts";
import { killTree } from "../util/proctree.ts";
import { baseRef, storyBranch, type IssueContext, type RepoContext } from "./context.ts";
import { takeAction, faultHook, replayActions } from "./actions.ts";
import { branchHead, evidenceHead, stopEndedRunsGently } from "./ended.ts";
import { launchIssue } from "./launch.ts";
import { cleanupClosed } from "./cleanup.ts";
import { issueContext, knownIssues, type Runtime } from "./repo.ts";
import {
  listIssues,
  observedLookup,
  readBase,
  readBranchAt,
  readIssue,
  lastObserved,
  recordObservation,
  type IssueListing,
} from "./world-reads.ts";
import { pidAlive, takeIssueLock } from "./issue-lock.ts";
import { dropCopy } from "./workspace.ts";
import { entryLine, type SummaryContext } from "./summary.ts";
import { writeWaiting } from "./waiting.ts";

export const SETTLE_ROUNDS = 20;

/** Finished or idle: the kernel moves nothing for it, so the tick reads nothing for it but its issue. */
function isQuiet(entries: readonly Entry[], graph: FlatGraph): boolean {
  return finishedPolicy(entries, graph) !== undefined || isIdle(readHistory(entries));
}

/** The pid a run's harness wrote (`runs/<run>/pid`), NaN when there is none. */
function runPid(ctx: IssueContext, run: string): number {
  const pidFile = ctx.paths.run(run).pid;
  return existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8").trim()) : NaN;
}

/** Whether the run's process group is there: the harness's process leads it, and whatever the agent started is in it. */
function groupAlive(pid: number): boolean {
  return Number.isInteger(pid) && pid > 1 && pidAlive(-pid);
}

/**
 * Trees for summaries (`worktree at <tree>`): a commit's, and, given the repo's context, the base ref's (a copy
 * made before its issue observed `base` or had a branch). A bare path gives only the first.
 */
export function summaryContext(home: string | RepoContext): SummaryContext {
  const repo = typeof home === "string" ? home : home.repo;
  const treeOf = (rev: string): string | undefined => {
    const r = gitRaw(["rev-parse", "--verify", "-q", `${rev}^{tree}`], { cwd: repo });
    return r.code === 0 ? r.stdout.trim() : undefined;
  };
  return {
    treeOfCommit: treeOf,
    ...(typeof home === "string" ? {} : { baseTree: () => treeOf(baseRef(home)) }),
  };
}

/** `journals/<issue>.printed`: how many of the issue's entries tick or `watch` has printed (or skipped as the owner's). Never in the journal. */
function printedPath(ctx: IssueContext): string {
  return join(ctx.paths.journals, `${ctx.issue}.printed`);
}

function readPrinted(ctx: IssueContext): number | undefined {
  const path = printedPath(ctx);
  if (!existsSync(path)) return undefined;
  const n = Number(readFileSync(path, "utf8").trim());
  return Number.isInteger(n) && n >= 0 ? n : undefined;
}

function writePrinted(ctx: IssueContext, n: number): void {
  writeFileAtomic(printedPath(ctx), `${n}\n`);
}

class Printer {
  lines = 0;
  private printed = new Map<string, number>();
  constructor(
    private readonly write: (line: string) => void,
    private readonly sctx: SummaryContext,
    private readonly writeNote: (line: string) => void = write,
    private readonly writeWarn: (line: string) => void = writeNote,
  ) {}

  /**
   * Take up the issue's printed cursor (`journals/<issue>.printed`) and print what a run appended since it, between
   * ticks: a detached run's end, findings and questions (author `agent:<run>`), the checks it asked for (envelope
   * `run`). The rest past the cursor is a tick's that died before printing it (GOLDENS 5: only the journal shows
   * it) or an owner's, which its command printed. An issue without a cursor (a state from before it) starts at the head.
   */
  mark(ctx: IssueContext): void {
    if (this.printed.has(ctx.issue)) return;
    const entries = ctx.journal.entries;
    const saved = readPrinted(ctx);
    const from = Math.min(saved ?? entries.length, entries.length);
    for (let i = from; i < entries.length; i++) {
      const e = entries[i]!;
      if (e.author.startsWith("agent:") || e.run !== undefined) this.print(entryLine(entries, e, this.sctx));
    }
    this.printed.set(ctx.issue, entries.length);
    if (saved !== entries.length) writePrinted(ctx, entries.length);
  }

  print(line: string): void {
    this.lines++;
    this.write(line);
  }

  /** A line about the tick, not about anything it did (a refusal it repeats every tick): it doesn't count. */
  note(line: string): void {
    this.writeNote(line);
  }

  private warned = new Set<string>();

  /**
   * A line about the state of things that is no journal entry (a branch moved after its run, a journal that kept
   * moving, a settle that did not converge): it doesn't count, and goes to `writeWarn` (the CLI: stderr), once per tick.
   */
  warn(line: string): void {
    if (this.warned.has(line)) return;
    this.warned.add(line);
    this.writeWarn(line);
  }

  /**
   * Print the issue's entries past its cursor, whoever appended them, and move the cursor (kept in the state, so the
   * next tick or `watch` goes on from there). An owner's entry is skipped: the command that appended it printed it.
   */
  flush(ctx: IssueContext): void {
    const entries = ctx.journal.entries;
    const from = Math.min(this.printed.get(ctx.issue) ?? 0, entries.length);
    if (from === entries.length && this.printed.has(ctx.issue)) return;
    for (let i = from; i < entries.length; i++) {
      const e = entries[i]!;
      if (e.author !== "owner") this.print(entryLine(entries, e, this.sctx));
    }
    this.printed.set(ctx.issue, entries.length);
    writePrinted(ctx, entries.length);
  }
}

export class Tick {
  private readonly contexts = new Map<string, IssueContext>();
  private readonly releases: (() => void)[] = [];
  private readonly busy = new Set<string>();
  /** Issues with an ended run whose process is still there: no worktree action is taken. */
  private readonly lingering = new Set<string>();
  readonly out: Printer;

  constructor(
    readonly rt: Runtime,
    write: (line: string) => void,
    note?: (line: string) => void,
    warn?: (line: string) => void,
  ) {
    this.out = new Printer(write, summaryContext(rt), note, warn ?? note);
  }

  /** The issue's context, under the issue lock for the rest of the tick; undefined while another tick holds it. */
  issue(issue: string): IssueContext | undefined {
    const known = this.contexts.get(issue);
    if (known) return known;
    if (this.busy.has(issue)) return undefined;
    const release = takeIssueLock(this.rt.paths, issue);
    if (!release) {
      this.busy.add(issue);
      return undefined;
    }
    this.releases.push(release);
    const ctx = issueContext(this.rt, issue);
    this.contexts.set(issue, ctx);
    this.out.mark(ctx);
    return ctx;
  }

  release(): void {
    for (const r of this.releases.splice(0)) r();
  }

  /** Open issues this tick holds, by issue number. */
  open(): IssueContext[] {
    return [...this.contexts.values()]
      .filter((c) => this.isOpen(c))
      .sort((a, b) => compareIssues(a.issue, b.issue));
  }

  now(): number {
    return this.rt.clock().getTime();
  }

  // 1. Observe

  observe(): IssueListing[] {
    let listings: IssueListing[] = [];
    // only a list that succeeded and is whole shows an issue gone: a gh failure, a list cut short at its limit or an
    // entry with no number withdraws nothing (rebuild-rulings R18)
    let whole = false;
    this.reachable(undefined, () => {
      ({ listings, whole } = listIssues(this.rt));
    });
    const known = new Set(knownIssues(this.rt.paths));
    const listed = new Set<string>();
    // a malformed issue is still there: listed, never gone
    for (const l of listings) if (!l.ok && l.number > 0) listed.add(`issue-${l.number}`);
    let loadNoted = false;
    for (const l of listings) {
      if (!l.ok) continue;
      const issue = `issue-${l.issue.number}`;
      listed.add(issue);
      const ctx = this.issue(issue);
      if (!ctx) continue;
      if (this.isOpen(ctx)) {
        this.reachable(ctx, () => {
          this.retrying(ctx, () => recordObservation(ctx, readIssue(ctx)));
          this.swapWhenRelabelled(ctx);
          this.retrying(ctx, () => this.observeBase(ctx));
        });
        this.out.flush(ctx);
        continue;
      }
      if (issuePhase(readHistory(ctx.journal.entries)) !== "new") continue;
      if (!this.rt.load.ok) {
        if (!loadNoted) this.out.note(`policies refused, no issue started: ${this.rt.load.refusals.map((r) => r.message).join("; ")}`);
        loadNoted = true;
        continue;
      }
      const m = matchPolicy(this.rt.load, l.issue, this.rt.config.owner);
      const graph = "runs" in m ? this.rt.load.policies.find((p) => p.name === m.runs)?.graph : undefined;
      this.retrying(ctx, () => {
        this.observeListed(ctx, l.issue);
        if (graph) this.start(ctx, graph, l.issue);
      });
      if (graph) this.retrying(ctx, () => this.observeBase(ctx));
      this.out.flush(ctx);
    }
    // a known open issue missing from a whole list left it (closed or its `flaiwheel` label removed, its file gone): observed
    // `{ listed: false }`, and the kernel closes it in the settle. Missing from a list that isn't whole
    // (or malformed), it still watches its base
    for (const issue of known) {
      if (listed.has(issue)) continue;
      const ctx = this.issue(issue);
      if (!ctx || !this.isOpen(ctx)) continue;
      this.retrying(ctx, () => {
        if (whole) recordObservation(ctx, { name: OBSERVED.issue, key: String(issueNumberOf(ctx)), value: UNLISTED });
        else this.observeBase(ctx);
      });
      this.out.flush(ctx);
    }
    return listings.filter((l) => !l.ok);
  }

  /**
   * Run `fn`; a failed `gh` call (GitHub unreachable, the login gone) is warned and what `fn` had left is left for
   * the next tick. What `fn` appended stays: each entry is whole, and the next tick looks at the world again.
   */
  reachable(ctx: IssueContext | undefined, fn: () => void): void {
    try {
      fn();
    } catch (err) {
      if (!(err instanceof GhError)) throw err;
      this.out.warn(`${ctx ? `${ctx.issue}: ` : ""}${err.message}; left for the next tick`);
    }
  }

  /** `reachable` for work that awaits. */
  async reachableAsync(ctx: IssueContext, fn: () => Promise<void>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      if (!(err instanceof GhError)) throw err;
      this.out.warn(`${ctx.issue}: ${err.message}; left for the next tick`);
    }
  }

  /**
   * Run `fn`, which appends at the head it saw; an owner command appending meanwhile (owner commands don't take
   * the issue lock) is a JournalConflict: read the journal again and redo `fn`, which decides from it again.
   */
  retrying(ctx: IssueContext, fn: () => void): void {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        fn();
        return;
      } catch (err) {
        if (!(err instanceof JournalConflict)) throw err;
        ctx.journal.reload();
        this.out.flush(ctx);
      }
    }
    this.out.warn(`${ctx.issue}: the journal kept moving; left for the next tick`);
  }

  /** `retrying` for work that awaits (an action's effect). */
  async retryingAsync(ctx: IssueContext, fn: () => Promise<void>): Promise<void> {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await fn();
        return;
      } catch (err) {
        if (!(err instanceof JournalConflict)) throw err;
        ctx.journal.reload();
        this.out.flush(ctx);
      }
    }
    this.out.warn(`${ctx.issue}: the journal kept moving; left for the next tick`);
  }

  private isOpen(ctx: IssueContext): boolean {
    return issuePhase(readHistory(ctx.journal.entries)) === "open";
  }

  /** A visible issue that runs nothing yet: its `observed issue`, as the list gave it, when it changed. */
  private observeListed(ctx: IssueContext, issue: ListedIssue): void {
    recordObservation(ctx, { name: OBSERVED.issue, key: String(issue.number), value: { labels: issue.labels, assignee: issue.assignee } });
  }

  private start(ctx: IssueContext, graph: FlatGraph, issue: ListedIssue): void {
    ctx.journal.append("runtime", {
      kind: "issue.started",
      data: { policy: graph.policy, graph, number: issue.number, title: issue.title, owner: this.rt.config.owner },
    });
  }

  /** A finished or idle issue reads no more of the world than its issue: nothing it observes would move it. */
  private observeBase(ctx: IssueContext): void {
    const graph = pinnedGraph(ctx.journal.entries);
    if (!graph || isQuiet(ctx.journal.entries, graph)) return;
    if (graph.goals.some((g) => g.redoWhen.includes("$main"))) recordObservation(ctx, readBase(ctx));
  }

  /** The graph of the policy the issue's policy label now names, when it is another than the pinned one: a swap. */
  private relabelledTo(ctx: IssueContext): FlatGraph | undefined {
    if (!this.rt.load.ok) return undefined;
    const h = readHistory(ctx.journal.entries);
    if (!h.pinned || issuePhase(h) !== "open") return undefined;
    const m = observedLookup(this.rt.load, this.rt.config.owner, h);
    if (!m || !("runs" in m) || m.runs === h.pinned.policy) return undefined;
    return this.rt.load.policies.find((p) => p.name === m.runs)?.graph;
  }

  /**
   * A swap: a run planned or live is stopped first (`run.stopped swap`), then `policy.swapped` pins the new policy's
   * graph. Evidence carries over by goal name.
   */
  private swapWhenRelabelled(ctx: IssueContext): void {
    if (!this.relabelledTo(ctx)) return;
    let stopped: RunInfo | undefined;
    this.retrying(ctx, () => {
      stopped = undefined;
      const r = activeRun(readHistory(ctx.journal.entries));
      if (!r || !this.relabelledTo(ctx)) return;
      ctx.journal.append("runtime", { kind: "run.stopped", data: { run: r.run, reason: "swap" } });
      stopped = r;
    });
    if (stopped) this.endStoppedRun(ctx, stopped);
    this.retrying(ctx, () => {
      const to = this.relabelledTo(ctx);
      const from = pinnedGraph(ctx.journal.entries);
      if (!to || !from) return;
      ctx.journal.append("runtime", { kind: "policy.swapped", data: { from: from.policy, to: to.policy, graph: to } });
    });
    this.out.flush(ctx);
  }

  // 2. Reconcile

  async reconcile(ctx: IssueContext): Promise<void> {
    ctx.journal.reload();
    this.out.flush(ctx);
    // an ended run's work is over: its group is killed before anything else touches the issue
    // no grace here (the tick is the backstop); the async waits let a killed child of this process be reaped
    const lingering = await stopEndedRunsGently(ctx, readHistory(ctx.journal.entries), 0);
    if (lingering.length > 0) {
      this.lingering.add(ctx.issue);
      this.out.note(`${ctx.issue}: ${lingering[0]} ended and its process is still there; its worktree is left alone`);
    } else {
      this.lingering.delete(ctx.issue);
      const hook = faultHook(this.rt.env);
      await replayActions(ctx, hook ? { afterEffect: hook } : {});
      this.out.flush(ctx);
    }
    const h = readHistory(ctx.journal.entries);
    const time = h.pinned?.limits.time;
    for (const r of h.runs) {
      if (runPhase(r) !== "live" || !r.started) continue;
      const pid = runPid(ctx, r.run);
      const alive = groupAlive(pid);
      if (!alive) {
        ctx.journal.append("runtime", { kind: "run.crashed", data: { run: r.run } });
      } else if (time !== undefined && this.now() - Date.parse(r.started.at) > time) {
        // recorded first: should the append meet a JournalConflict, the retry decides again with the run still alive
        ctx.journal.append("runtime", { kind: "run.stopped", data: { run: r.run, reason: "time" } });
        killTree(pid);
      }
      this.out.flush(ctx);
    }
    this.afterDetached(ctx);
    this.dropOverCopies(ctx);
  }

  /**
   * A copy whose run is over is removed (SPEC §12 reconcile): a synchronous run's copy the launcher could not drop
   * (the tick died during the run). A detached run's copy is `afterDetached`'s; a group still there keeps its copy.
   */
  private dropOverCopies(ctx: IssueContext): void {
    for (const r of readHistory(ctx.journal.entries).runs) {
      if (runPhase(r) !== "ended" || isDetached(r.started?.data.harness)) continue;
      if (!existsSync(ctx.paths.copy(r.run)) || groupAlive(runPid(ctx, r.run))) continue;
      dropCopy(ctx, r.run);
    }
  }

  /**
   * A detached run (claude) that is over and whose process group is gone: its copy is dropped, and its `run.cost`
   * recorded once if the CLI reported usage. `runs/<run>/done` marks it handled.
   */
  private afterDetached(ctx: IssueContext): void {
    const h = readHistory(ctx.journal.entries);
    for (const r of h.runs) {
      if (runPhase(r) !== "ended" || !isDetached(r.started?.data.harness)) continue;
      const marker = join(ctx.paths.run(r.run).dir, "done");
      if (existsSync(marker)) continue;
      if (runAlive(ctx.paths.root, r.run)) continue;
      dropCopy(ctx, r.run);
      const tokens = runTokens(ctx.paths.root, r.run);
      // the journal says whether it was recorded: a crash before the marker doesn't record it twice
      const recorded = h.entries.some((e) => e.kind === "run.cost" && e.data.run === r.run);
      if (tokens !== undefined && !recorded) ctx.journal.append("runtime", { kind: "run.cost", data: { run: r.run, tokens } });
      writeFileSync(marker, "");
      this.out.flush(ctx);
    }
  }

  // 3. Settle

  /** Observe what settle derives from (SPEC §12 step 3): the branch, and every wait that isn't blocked. */
  refresh(ctx: IssueContext, graph: FlatGraph): void {
    // a branch with nothing of its own yet (the worktree was just cut, the run committed nothing) is not a change:
    // its first observation is the first diff; after that an empty diff (a revert) is recorded like any change
    // a `make: $code` run's evidence is for the branch at its end; a commit after the end is observed once that is recorded
    const at = evidenceHead(ctx, readHistory(ctx.journal.entries));
    const head = at ? branchHead(ctx) : undefined;
    if (at && head !== undefined && head !== at.head) {
      this.out.warn(
        `${ctx.issue}: ${storyBranch(ctx.issue)} moved after ${at.run} ended (${at.head.slice(0, 7)} -> ${head.slice(0, 7)}): its evidence is for ${at.head.slice(0, 7)}, the later commits are checked and reviewed as a new change`,
      );
    }
    const branch = readBranchAt(ctx, at?.head);
    const empty = (branch?.value as { diff?: unknown } | undefined)?.diff === null;
    if (branch && !(empty && !lastObserved(ctx.journal.entries, branch.name))) recordObservation(ctx, branch);
    const states = goalStates(ctx.journal.entries, graph);
    const done = new Set<string>();
    const doneGoals = new Set(graph.done);
    for (const g of graph.goals) {
      if (g.kind !== "wait" || done.has(g.target)) continue;
      const st = states.get(g.name)?.state;
      // a done goal already read once is read again while blocked: done is judged on its own evidence, and a base
      // move in the same tick (often the merge itself) blocks it through up-to-date
      const readAgain = doneGoals.has(g.name) && lastObserved(ctx.journal.entries, WAITS[g.target]?.watch ?? g.target) !== undefined;
      if (st === "blocked" && !readAgain) continue;
      done.add(g.target);
      const read = WAIT_READERS[g.target];
      if (read) recordObservation(ctx, read(ctx));
    }
  }

  async settle(ctx: IssueContext): Promise<void> {
    for (let round = 0; round < SETTLE_ROUNDS; round++) {
      try {
        const graph = pinnedGraph(ctx.journal.entries);
        if (!graph) return;
        if (!isQuiet(ctx.journal.entries, graph)) this.refresh(ctx, graph);
        this.out.flush(ctx);
        // the kernel gates worktree actions on the journal's live run; an ended run's process still there is the runtime's to know
        const lingering = this.lingering.has(ctx.issue);
        const actions = step(ctx.journal.entries, graph, this.now()).filter((a) => !(lingering && a.kind === "take_action" && a.touchesWorktree));
        if (actions.length === 0) return;
        for (const a of actions) {
          await this.execute(ctx, graph, a);
          this.out.flush(ctx);
          // an action that moves the branch (update-branch): the rest of this step was decided on the old head;
          // stop here, observe the branch and step again in the next round (live run findings, 2)
          if (a.kind === "take_action" && a.touchesWorktree) break;
        }
      } catch (err) {
        if (!(err instanceof JournalConflict)) throw err;
        ctx.journal.reload(); // someone else wrote (an owner command): decide again
        this.out.flush(ctx);
      }
    }
    this.out.warn(`${ctx.issue}: settle did not converge in ${SETTLE_ROUNDS} rounds`);
  }

  /** The backstop again, right before a worktree action: true (and noted) while an ended run's tree is still there. */
  private async endedRunLingers(ctx: IssueContext): Promise<boolean> {
    const lingering = await stopEndedRunsGently(ctx, readHistory(ctx.journal.entries), 0);
    if (lingering.length === 0) return false;
    this.lingering.add(ctx.issue);
    this.out.note(`${ctx.issue}: ${lingering[0]} ended and its process is still there; its worktree is left alone`);
    return true;
  }

  /**
   * As at the time limit: `run.stopped` recorded first, then its process tree killed and its copy dropped; a worktree
   * is cleanup's.
   */
  private stopRun(ctx: IssueContext, r: RunInfo, reason: "closed" | "idle"): void {
    ctx.journal.append("runtime", { kind: "run.stopped", data: { run: r.run, reason } });
    this.endStoppedRun(ctx, r);
  }

  private endStoppedRun(ctx: IssueContext, r: RunInfo): void {
    const pid = runPid(ctx, r.run);
    if (groupAlive(pid)) killTree(pid);
    dropCopy(ctx, r.run);
    this.out.flush(ctx);
  }

  /** Execute one action by writing the entries the kernel expects. */
  private async execute(ctx: IssueContext, graph: FlatGraph, a: Move): Promise<void> {
    const j = ctx.journal;
    switch (a.kind) {
      case "close": {
        // a run still live stops with its issue (rebuild-rulings R18)
        for (const r of readHistory(j.entries).runs) {
          if (runPhase(r) !== "live" || !r.started) continue;
          this.stopRun(ctx, r, "closed");
        }
        j.append("runtime", { kind: "issue.closed", data: { reason: a.reason } });
        return;
      }
      case "stop_run": {
        const r = readHistory(j.entries).runById.get(a.run);
        if (r) this.stopRun(ctx, r, "idle");
        return;
      }
      case "escalate":
        j.append("runtime", {
          kind: "escalated",
          data: { reason: a.reason, ...(a.goal !== undefined ? { goal: a.goal } : {}) },
          ...(a.cause !== undefined ? { cause: a.cause } : {}),
        });
        j.append("runtime", { kind: "waiting", data: { goal: "escalation", who: "owner", versions: {} } });
        return;
      case "ask":
        j.append("runtime", { kind: "waiting", data: { goal: a.goal, who: "owner", versions: a.versions } });
        return;
      case "wait":
        j.append("runtime", { kind: "waiting", data: { goal: a.goal, who: "world", versions: a.versions } });
        return;
      case "plan_run":
        j.append("runtime", {
          kind: "run.planned",
          data: { run: a.run, goal: a.goal, reason: a.reason, rework: a.rework, ...(a.from !== undefined ? { from: a.from } : {}) },
          ...(a.cause !== undefined ? { cause: a.cause } : {}),
        });
        return;
      case "record_evidence": {
        const version = { ...a.version };
        if (a.needsTextHash) {
          // several delivered files: the §5 combined hash over them, in order, as `end ok` checked them
          const bytes = readDelivered(ctx.paths.run(a.run).out, a.needsTextHash);
          const files = a.needsTextHash.map((n) => [n, bytes[n]] as const).filter((f): f is readonly [string, Uint8Array] => f[1] !== undefined);
          if (files.length > 0) version.text = textHash(files);
        }
        j.append("runtime", {
          kind: "evidence",
          data: { goal: a.goal, ok: a.ok, versions: a.versions, version, detail: a.detail, run: a.run },
          cause: a.cause,
        });
        return;
      }
      case "run_check": {
        const tree = a.versions.$files;
        if (tree === undefined) throw new Error(`run_check ${a.goal}: no tree in ${JSON.stringify(a.versions)}`);
        const out = runCheck(ctx, { check: a.check, goal: a.goal, tree, logOwner: ctx.issue });
        j.append("runtime", checkEvidence(a.goal, out));
        return;
      }
      case "take_action": {
        // a run may have ended since the reconcile: its process tree goes before an action touches its worktree
        if (a.touchesWorktree && (await this.endedRunLingers(ctx))) return;
        const hook = faultHook(this.rt.env);
        await takeAction(ctx, { action: a.action, goal: a.goal, key: a.key, params: a.params, versions: a.versions }, hook ? { afterEffect: hook } : {});
        return;
      }
    }
  }
}

/**
 * One tick. `write` gets each line as it happens; `note` (default `write`) gets the lines the tick says again
 * every time until someone acts; `warn` (default `note`) the lines about the state of things that are no entry,
 * each once. Returns how many lines were printed, notes and warnings not counted.
 */
export async function tick(
  rt: Runtime,
  write: (line: string) => void,
  note?: (line: string) => void,
  warn?: (line: string) => void,
): Promise<number> {
  const t = new Tick(rt, write, note, warn);
  try {
    const skipped = t.observe();
    for (const ctx of t.open()) await t.reachableAsync(ctx, () => t.retryingAsync(ctx, () => t.reconcile(ctx)));
    for (const ctx of t.open()) await t.reachableAsync(ctx, () => t.settle(ctx));
    for (const ctx of t.open()) {
      await t.reachableAsync(ctx, async () => {
        const launched = await launchIssue(rt, ctx, { print: (l) => t.out.print(l), note: (l) => t.out.note(l), flush: () => t.out.flush(ctx) });
        // SPEC §12 step 4: only after a synchronous harness returns; a detached run is the reconciler's next tick
        if (launched === "returned") await t.settle(ctx);
      });
    }
    // SPEC §12 step 5, §13 cleanup on close: after the launches, under each issue's lock; appends nothing, never throws
    cleanupClosed(rt, (issue) => t.issue(issue), (line) => t.out.warn(line));
    writeWaiting(rt, skipped);
    return t.out.lines;
  } finally {
    t.release();
  }
}

