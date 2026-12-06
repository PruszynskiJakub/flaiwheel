/**
 * One tick (SPEC §12): observe, reconcile, settle, launch, the waiting list. Each phase goes over every open
 * subject before the next starts; a launched run's subject is settled again right after its run. A run planned
 * while settling starts in the same tick (NOTES.md, Spec questions); one planned after a run (the second settle)
 * starts on the next.
 *
 * Every entry appended is printed as one line (src/runtime/summary.ts), a scripted agent's output indented
 * between them; entries an agent's own CLI calls append are printed once its run is over.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runAlive, runTokens } from "../adapters/harness-claude.ts";
import { isDetached } from "../adapters/harness.ts";
import { JournalConflict, readJournal } from "../journal/index.ts";
import { matchPolicy } from "../loader/index.ts";
import { goalStates, pinnedGraph, readHistory, runPhase, step, subjectPhase, type Action } from "../kernel/index.ts";
import { compareSubjects, type FlatGraph, type Json } from "../schema/index.ts";
import { checkEvidence, runCheck } from "../vocab/producers/check.io.ts";
import { textProduct } from "../vocab/capabilities/ends/index.io.ts";
import { OBSERVATIONS } from "../vocab/observations/index.ts";
import { OBSERVATION_SENSORS } from "../vocab/observations/index.io.ts";
import { issueSensor, listIssues, type IssueListing } from "../vocab/triggers/issue.io.ts";
import { gitRaw } from "../util/git.ts";
import type { HomePaths } from "../util/fs.ts";
import { killTree } from "../util/proctree.ts";
import { closedReason, storyBranch, type SubjectContext } from "./context.ts";
import { crossDoor, faultHook, replayDoors } from "./doors.ts";
import { branchHead, evidenceHead, stopEndedRuns } from "./ended.ts";
import { dropSnapshot, launchSubject } from "./launch.ts";
import { knownSubjects, subjectContext, subjectTrigger, type Runtime } from "./repo.ts";
import { baseSensor, branchSensorAt, lastObserved, recordObservation } from "./sensors.ts";
import { pidAlive, takeSubjectLock } from "./subject-lock.ts";
import { entryLine, type SummaryContext } from "./summary.ts";
import { writeWaiting } from "./waiting.ts";
import { moduleOfRun } from "./inputs.ts";

export const SETTLE_ROUNDS = 20;

/** The tree of a commit, for summaries (`worktree at <tree>`). */
export function summaryContext(repo: string): SummaryContext {
  return {
    treeOfCommit: (sha) => {
      const r = gitRaw(["rev-parse", "--verify", "-q", `${sha}^{tree}`], { cwd: repo });
      return r.code === 0 ? r.stdout.trim() : undefined;
    },
  };
}

class Printer {
  lines = 0;
  private printed = new Map<string, number>();
  /** The journals there were when the tick began: one made since (a door's doing) is printed whole once. */
  private readonly known: Set<string>;
  constructor(
    private readonly write: (line: string) => void,
    private readonly sctx: SummaryContext,
    private readonly paths: HomePaths,
    private readonly writeNote: (line: string) => void = write,
  ) {
    this.known = new Set(knownSubjects(paths));
  }

  /** Print from the journal's head on: what was there before this tick opened it was printed by an earlier tick. */
  mark(ctx: SubjectContext): void {
    if (this.printed.has(ctx.subject)) return;
    this.printed.set(ctx.subject, ctx.journal.entries.length);
  }

  print(line: string): void {
    this.lines++;
    this.write(line);
  }

  /** A line about the tick, not about anything it did (a refusal it repeats every tick): it doesn't count. */
  note(line: string): void {
    this.writeNote(line);
  }

  flush(ctx: SubjectContext): void {
    const from = this.printed.get(ctx.subject) ?? 0;
    const entries = ctx.journal.entries;
    for (let i = from; i < entries.length; i++) this.print(entryLine(entries, entries[i]!, this.sctx));
    this.printed.set(ctx.subject, entries.length);
    if (entries.slice(from).some((e) => e.kind === "door.finished")) this.made();
  }

  /**
   * Subjects a door made this tick (a split's children, fan-out experiment): printed whole, right after the door,
   * once. The tick that later opens one prints from its head on, so nothing is printed twice.
   */
  private made(): void {
    for (const subject of knownSubjects(this.paths)) {
      if (this.known.has(subject)) continue;
      this.known.add(subject);
      if (this.printed.has(subject)) continue; // opened by this tick (an issue it started): its own flush prints it
      const entries = readJournal(this.paths, subject);
      for (const e of entries) this.print(entryLine(entries, e, this.sctx));
      this.printed.set(subject, entries.length);
    }
  }
}

export class Tick {
  private readonly contexts = new Map<string, SubjectContext>();
  private readonly releases: (() => void)[] = [];
  private readonly busy = new Set<string>();
  /** Subjects with an ended run whose process is still there: no worktree door crosses (NOTES, Live run 2, N1). */
  private readonly lingering = new Set<string>();
  readonly out: Printer;

  constructor(
    readonly rt: Runtime,
    write: (line: string) => void,
    note?: (line: string) => void,
  ) {
    this.out = new Printer(write, summaryContext(rt.repo), rt.paths, note);
  }

  /** The subject's context, under the subject lock for the rest of the tick; undefined while another tick holds it. */
  subject(subject: string): SubjectContext | undefined {
    const known = this.contexts.get(subject);
    if (known) return known;
    if (this.busy.has(subject)) return undefined;
    const release = takeSubjectLock(this.rt.paths, subject);
    if (!release) {
      this.busy.add(subject);
      return undefined;
    }
    this.releases.push(release);
    const ctx = subjectContext(this.rt, subject);
    this.contexts.set(subject, ctx);
    this.out.mark(ctx);
    return ctx;
  }

  release(): void {
    for (const r of this.releases.splice(0)) r();
  }

  /** Open subjects this tick holds: by issue number, the parent before its children, slices in natural order. */
  open(): SubjectContext[] {
    return [...this.contexts.values()]
      .filter((c) => this.isOpen(c))
      .sort((a, b) => compareSubjects(a.subject, b.subject));
  }

  now(): number {
    return this.rt.clock().getTime();
  }

  // 1. Observe

  observe(): IssueListing[] {
    const listings = listIssues(this.rt);
    const known = new Set(knownSubjects(this.rt.paths));
    const listed = new Set<string>();
    let loadNoted = false;
    for (const l of listings) {
      if (!l.ok) continue;
      const subject = `issue-${l.issue.number}`;
      listed.add(subject);
      if (known.has(subject)) {
        const ctx = this.subject(subject);
        if (!ctx || !this.isOpen(ctx)) continue;
        this.retrying(ctx, () => {
          recordObservation(ctx, issueSensor(ctx));
          this.observeBase(ctx);
        });
        this.out.flush(ctx);
        continue;
      }
      if (!this.rt.load.ok) {
        if (!loadNoted) this.out.note(`policies refused, no subject started: ${this.rt.load.refusals.map((r) => r.message).join("; ")}`);
        loadNoted = true;
        continue;
      }
      const m = matchPolicy(this.rt.load, l.issue, this.rt.config.owner);
      const graph = m.winner ? this.rt.load.policies.find((p) => p.name === m.winner)?.graph : undefined;
      if (!graph) continue;
      const ctx = this.subject(subject);
      if (!ctx || ctx.journal.entries.length > 0) continue;
      this.start(ctx, graph, l.issue);
      this.retrying(ctx, () => this.observeBase(ctx));
      this.out.flush(ctx);
    }
    // a subject whose issue file is gone still watches its base
    for (const subject of known) {
      if (listed.has(subject)) continue;
      const ctx = this.subject(subject);
      if (!ctx || !this.isOpen(ctx)) continue;
      this.retrying(ctx, () => this.observeBase(ctx));
      this.out.flush(ctx);
    }
    return listings.filter((l) => !l.ok);
  }

  /**
   * Run `fn`, which appends at the head it saw; an owner command appending meanwhile (owner commands don't take
   * the subject lock) is a JournalConflict: read the journal again and redo `fn`, which decides from it again.
   */
  retrying(ctx: SubjectContext, fn: () => void): void {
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
    this.out.print(`${ctx.subject}: the journal kept moving; left for the next tick`);
  }

  private isOpen(ctx: SubjectContext): boolean {
    return subjectPhase(readHistory(ctx.journal.entries)) === "open";
  }

  private start(ctx: SubjectContext, graph: FlatGraph, issue: { number: number; title: string; labels: string[]; assignee: string | null }): void {
    ctx.journal.append("world", {
      kind: "observed",
      data: { sensor: "issue", key: String(issue.number), value: { labels: issue.labels, assignee: issue.assignee } },
    });
    ctx.journal.append("runtime", {
      kind: "subject.started",
      data: { policy: graph.policy, graph, issue: issue.number, title: issue.title, owner: this.rt.config.owner },
    });
  }

  private observeBase(ctx: SubjectContext): void {
    const graph = pinnedGraph(ctx.journal.entries);
    if (graph?.goals.some((g) => g.on.includes("base"))) recordObservation(ctx, baseSensor(ctx));
  }

  // 2. Reconcile

  reconcile(ctx: SubjectContext): void {
    ctx.journal.reload();
    this.out.flush(ctx);
    if (this.endByTrigger(ctx)) return;
    // an ended run's work is over: its group is killed before anything else touches the subject
    const lingering = stopEndedRuns(ctx, readHistory(ctx.journal.entries));
    if (lingering.length > 0) {
      this.lingering.add(ctx.subject);
      this.out.note(`${ctx.subject}: ${lingering[0]} ended and its process is still there; its worktree is left alone`);
    } else {
      this.lingering.delete(ctx.subject);
      const hook = faultHook(this.rt.env);
      replayDoors(ctx, hook ? { afterEffect: hook } : {});
      this.out.flush(ctx);
    }
    const h = readHistory(ctx.journal.entries);
    const time = h.pinned?.limits.time;
    for (const r of h.runs) {
      if (runPhase(r) !== "live" || !r.started) continue;
      const pidFile = ctx.paths.pid(r.run);
      const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8").trim()) : NaN;
      // the run's process group: the harness's process leads it, and whatever the agent started is in it
      const alive = Number.isInteger(pid) && pid > 1 && pidAlive(-pid);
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
  }

  /**
   * The trigger's end rule (fanout-goals §2, child-of): a subject whose parent closed in a way its trigger ends it
   * for is closed (`abandoned`), its live run stopped first. The runtime's doing, not the kernel's: the parent's
   * journal is another subject's. True when it closed the subject.
   */
  endByTrigger(ctx: SubjectContext): boolean {
    const t = subjectTrigger(ctx.journal.entries);
    if (!t?.trigger.endsWhen || !t.trigger.parentOf) return false;
    const parent = t.trigger.parentOf(t.relation);
    const parentReason = parent !== undefined ? closedReason(readJournal(ctx.paths, parent)) : undefined;
    const end = parentReason !== undefined ? t.trigger.endsWhen(parentReason) : undefined;
    if (end === undefined) return false;
    for (const r of readHistory(ctx.journal.entries).runs) {
      if (runPhase(r) !== "live") continue;
      const pidFile = ctx.paths.pid(r.run);
      const pid = existsSync(pidFile) ? Number(readFileSync(pidFile, "utf8").trim()) : NaN;
      if (Number.isInteger(pid) && pid > 1 && pidAlive(-pid)) killTree(pid);
    }
    ctx.journal.append("runtime", { kind: "subject.closed", data: { reason: end }, note: `parent ${parent} closed ${parentReason}` });
    this.out.flush(ctx);
    return true;
  }

  /**
   * A detached run (claude) that is over and whose process group is gone: its snapshot is dropped, and its
   * `run.cost` recorded once if the CLI reported usage. `runs/<run>/done` marks it handled.
   */
  private afterDetached(ctx: SubjectContext): void {
    const h = readHistory(ctx.journal.entries);
    for (const r of h.runs) {
      if (runPhase(r) !== "ended" || !isDetached(r.started?.data.harness)) continue;
      const marker = join(ctx.paths.runDir(r.run), "done");
      if (existsSync(marker)) continue;
      if (runAlive(ctx.paths.home, r.run)) continue;
      dropSnapshot(ctx, r.run); // a judge's or a writer's, if it has one
      const tokens = runTokens(ctx.paths.home, r.run);
      // the journal says whether it was recorded: a crash before the marker doesn't record it twice
      const recorded = h.entries.some((e) => e.kind === "run.cost" && e.data.run === r.run);
      if (tokens !== undefined && !recorded) ctx.journal.append("runtime", { kind: "run.cost", data: { run: r.run, tokens } });
      writeFileSync(marker, "");
      this.out.flush(ctx);
    }
  }

  // 3. Settle

  /**
   * Observe what settle derives from. A base that flaiwheel moves itself (`story/<parent>`, which a sibling's
   * landing moves in this same tick) is read again first, so up-to-date goes stale before anything merges on a
   * stale view (fanout-goals §4.4).
   */
  refresh(ctx: SubjectContext, graph: FlatGraph): void {
    if (ctx.config.base.startsWith("story/")) this.observeBase(ctx);
    // a branch with nothing of its own yet (the worktree was just cut, the run committed nothing) is not news:
    // its first observation is the first diff; after that an empty diff (a revert) is recorded like any change
    // a builder's evidence is for the branch at its end; a commit after the end is observed once that is recorded
    const at = evidenceHead(ctx, readHistory(ctx.journal.entries));
    const head = at ? branchHead(ctx) : undefined;
    if (at && head !== undefined && head !== at.head) {
      this.out.print(
        `${ctx.subject}: ${storyBranch(ctx.subject)} moved after ${at.run} ended (${at.head.slice(0, 7)} -> ${head.slice(0, 7)}): its evidence is for ${at.head.slice(0, 7)}, the later commits are checked and reviewed as a new change`,
      );
    }
    const branch = branchSensorAt(ctx, at?.head);
    const empty = (branch?.value as { diff?: unknown } | undefined)?.diff === null;
    if (branch && !(empty && !lastObserved(ctx.journal.entries, branch.sensor))) recordObservation(ctx, branch);
    const states = goalStates(ctx.journal.entries, graph);
    const done = new Set<string>();
    const doneGoals = new Set(graph.done);
    for (const g of graph.goals) {
      if (g.producer.kind !== "observe" || done.has(g.producer.name)) continue;
      const st = states.get(g.name)?.state;
      // a done goal already read once is read again while blocked: done is judged on its own evidence
      // (fanout-goals §4.1), and a base move in the same tick (often the merge itself) blocks it through up-to-date
      const readAgain = doneGoals.has(g.name) && lastObserved(ctx.journal.entries, OBSERVATIONS[g.producer.name]?.sensor ?? g.producer.name) !== undefined;
      if (st === "off" || (st === "blocked" && !readAgain)) continue;
      done.add(g.producer.name);
      const sensor = OBSERVATION_SENSORS[g.producer.name];
      if (sensor) recordObservation(ctx, sensor(ctx));
    }
  }

  settle(ctx: SubjectContext): void {
    for (let round = 0; round < SETTLE_ROUNDS; round++) {
      try {
        const graph = pinnedGraph(ctx.journal.entries);
        if (!graph) return;
        this.refresh(ctx, graph);
        this.out.flush(ctx);
        // the kernel gates worktree doors on the journal's live run; an ended run's process still there is the runtime's to know
        const lingering = this.lingering.has(ctx.subject);
        const actions = step(ctx.journal.entries, graph, this.now()).filter((a) => !(lingering && a.type === "cross_door" && a.touchesWorktree));
        if (actions.length === 0) return;
        for (const a of actions) {
          this.execute(ctx, graph, a);
          this.out.flush(ctx);
        }
      } catch (err) {
        if (!(err instanceof JournalConflict)) throw err;
        ctx.journal.reload(); // someone else wrote (an owner command): decide again
        this.out.flush(ctx);
      }
    }
    this.out.print(`${ctx.subject}: settle did not converge in ${SETTLE_ROUNDS} rounds`);
  }

  /** The backstop again, right before a worktree door: true (and noted) while an ended run's tree is still there. */
  private endedRunLingers(ctx: SubjectContext): boolean {
    const lingering = stopEndedRuns(ctx, readHistory(ctx.journal.entries));
    if (lingering.length === 0) return false;
    this.lingering.add(ctx.subject);
    this.out.note(`${ctx.subject}: ${lingering[0]} ended and its process is still there; its worktree is left alone`);
    return true;
  }

  /** Execute one action by writing the entries the kernel expects. */
  private execute(ctx: SubjectContext, graph: FlatGraph, a: Action): void {
    const j = ctx.journal;
    switch (a.type) {
      case "close":
        j.append("runtime", { kind: "subject.closed", data: { reason: a.reason } });
        return;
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
          data: { run: a.run, goal: a.goal, capability: a.capability, reason: a.reason, rework: a.rework },
          ...(a.cause !== undefined ? { cause: a.cause } : {}),
        });
        return;
      case "record_evidence": {
        const product = { ...a.product };
        let ok = a.ok;
        const detail: Record<string, Json> = { ...a.detail };
        if (a.fill === "text") {
          // the files the run's goal declares (spec.md alone by default; experiment: `with: { files }`)
          const hist = readHistory(j.entries);
          const run = hist.runById.get(a.run);
          const text = textProduct(ctx, (run ? moduleOfRun(hist, run).textFiles : undefined) ?? ["spec.md"]);
          if ("text" in text) product.text = text.text;
          else {
            ok = false;
            detail.summary = `${text.missing} not written`;
          }
        }
        j.append("runtime", {
          kind: "evidence",
          data: { goal: a.goal, ok, class: a.class, versions: a.versions, product, detail, run: a.run },
          cause: a.cause,
        });
        return;
      }
      case "run_check": {
        const goal = graph.goals.find((g) => g.name === a.goal)!;
        const on = goal.on.filter((t) => t !== "base");
        const tree = on.map((t) => a.versions[t]).find((v) => v !== undefined) ?? Object.values(a.versions)[0];
        if (tree === undefined) throw new Error(`run_check ${a.goal}: no tree in ${JSON.stringify(a.versions)}`);
        const out = runCheck(ctx, { check: a.check, goal: a.goal, on, tree, logOwner: ctx.subject });
        j.append("runtime", checkEvidence(a.goal, out));
        return;
      }
      case "cross_door": {
        // a run may have ended since the reconcile: its process tree goes before a door touches its worktree
        if (a.touchesWorktree && this.endedRunLingers(ctx)) return;
        const hook = faultHook(this.rt.env);
        crossDoor(ctx, { door: a.door, goal: a.goal, key: a.key, params: a.params, versions: a.versions }, hook ? { afterEffect: hook } : {});
        return;
      }
    }
  }
}

/**
 * One tick. `write` gets each line as it happens; `note` (default `write`) gets the lines the tick says again
 * every time until someone acts. Returns how many lines were printed, notes not counted.
 */
export async function tick(rt: Runtime, write: (line: string) => void, note?: (line: string) => void): Promise<number> {
  const t = new Tick(rt, write, note);
  try {
    const skipped = t.observe();
    for (const ctx of t.open()) t.retrying(ctx, () => t.reconcile(ctx));
    for (const ctx of t.open()) t.settle(ctx);
    for (const ctx of t.open()) {
      const launched = await launchSubject(rt, ctx, { print: (l) => t.out.print(l), note: (l) => t.out.note(l), flush: () => t.out.flush(ctx) });
      if (launched) t.settle(ctx);
    }
    writeWaiting(rt, skipped);
    return t.out.lines;
  } finally {
    t.release();
  }
}

