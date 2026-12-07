/**
 * A kernel-level simulator: a journal, a pretend world (branch, base, PR) and scripted agents.
 * It executes `step`'s actions by appending the entries the runtime would write (SPEC §12), so
 * multi-step scenarios can mirror the goldens without git or a CLI.
 */
import { validateEntry, type Author, type Entry, type EntryKind, type FlatGraph, type Json, type Versions } from "../../src/schema/index.ts";
import { capabilityOf, type Capability } from "../../src/schema/common.ts";
import { goalStates, producedGoalOf, readHistory, step, type Action } from "../../src/kernel/index.ts";
import { OBSERVATIONS } from "../../src/vocab/index.ts";

export const T0 = Date.parse("2026-12-04T10:00:00.000Z");
export const DAY = 86_400_000;

export interface AgentCtx {
  sim: Sim;
  run: string;
  capability: Capability;
}
/** A scripted agent: acts through the sim; returns `crash` (exits without ending) or `stop` (killed at the time limit). */
export type Agent = (ctx: AgentCtx) => void | "crash" | "stop";

export interface Pr {
  number: number;
  state: "open" | "merged" | "closed";
  ready: boolean;
  comments: string[];
  tree: string;
}

export class Sim {
  entries: Entry[] = [];
  log: string[] = [];
  now = T0;
  graph: FlatGraph;
  subject = "issue-1";
  issue = { labels: ["flaiwheel"], assignee: "you" };
  /** The story branch; `head` is its commit, given a fresh id on the next observation when unset (every assignment is a new commit). */
  branch: { diff: string | null; tree: string; paths?: string[]; head?: string } | null = null;
  base = "C0";
  branchBase = "C0";
  pr: Pr | null = null;
  spec: string | null = null;
  /** The next update-branch conflicts (files). */
  conflict: string[] | null = null;
  /** The next crossing of a goal's door fails with this result error. */
  failDoor: Record<string, string> = {};
  checkOk: (tree: string) => boolean = () => true;
  /** Scripts by capability ref (`writer`, `writer/pr`, `judge/security`): a ref's k-th run plays its k-th script. */
  agents: Partial<Record<string, Agent[]>> = {};
  private played: Partial<Record<string, number>> = {};
  private n = { tree: 0, diff: 0, text: 0, commit: 1, head: 0 };

  constructor(graph: FlatGraph) {
    this.graph = graph;
  }

  // ids, normalised as the goldens do
  tree(): string {
    return `T${++this.n.tree}`;
  }
  diff(): string {
    return `D${++this.n.diff}`;
  }
  text(): string {
    return `H${++this.n.text}`;
  }

  iso(): string {
    return new Date(this.now).toISOString();
  }

  advance(ms: number): void {
    this.now += ms;
  }

  /** Append one entry, validated as the journal would. */
  add(kind: EntryKind, author: Author, data: unknown, opts: { note?: string; cause?: number; run?: string } = {}): Entry {
    const seq = this.entries.length + 1;
    const raw: Record<string, unknown> = { v: 1, seq, id: `${this.subject}:${seq}`, at: this.iso(), subject: this.subject, author, kind, data };
    if (opts.note !== undefined) raw.note = opts.note;
    if (opts.cause !== undefined) raw.cause = opts.cause;
    if (opts.run !== undefined) raw.run = opts.run;
    const r = validateEntry(raw);
    if (!r.ok) throw new Error(`invalid ${kind}: ${r.error}`);
    this.entries.push(r.entry);
    this.log.push(`${seq} ${summary(r.entry)}`);
    return r.entry;
  }

  step(): Action[] {
    return step(this.entries, this.graph, this.now);
  }

  states() {
    return goalStates(this.entries, this.graph);
  }

  state(goal: string): string | undefined {
    return this.states().get(goal)?.state;
  }

  /** The tracker sees the issue: `observed issue`, `subject.started` with the pinned graph. */
  start(): void {
    this.add("observed", "world", { sensor: "issue", key: "1", value: { labels: this.issue.labels, assignee: this.issue.assignee } });
    this.add("subject.started", "runtime", { policy: this.graph.policy, graph: this.graph, issue: 1, title: "Add ok file", owner: "you" });
  }

  private latest(sensor: string): Json | undefined {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (e.kind === "observed" && e.data.sensor === sensor) return e.data.value;
    }
    return undefined;
  }

  private observeIfChanged(sensor: string, key: string, value: Json): void {
    const prev = this.latest(sensor);
    if (prev !== undefined && JSON.stringify(prev) === JSON.stringify(value)) return;
    this.add("observed", "world", { sensor, key, value });
  }

  /** Refresh observations: the base (for `on: base`), the branch head, and every observe goal neither off nor blocked. */
  observe(): void {
    if (this.graph.goals.some((g) => g.on.includes("base"))) this.observeIfChanged("base", "main", this.base);
    if (this.branch) {
      this.branch.head ??= `K${++this.n.head}`;
      const v: Record<string, Json> = { diff: this.branch.diff, tree: this.branch.tree, head: this.branch.head };
      if (this.branch.paths) v.paths = this.branch.paths;
      this.observeIfChanged("branch", `story/${this.subject}`, v);
    }
    if (!this.pr) return;
    const states = this.states();
    for (const g of this.graph.goals) {
      if (g.producer.kind !== "observe") continue;
      const st = states.get(g.name)?.state;
      if (st === "off" || st === "blocked") continue;
      const o = OBSERVATIONS[g.producer.name]!;
      const value: Json = o.sensor === "pr-comments" ? { open: [...this.pr.comments] } : this.pr.state;
      this.observeIfChanged(o.sensor, String(this.pr.number), value);
    }
  }

  /** Observe, step, execute, until step returns nothing (at most 20 rounds). */
  settle(): void {
    for (let i = 0; i < 20; i++) {
      this.observe();
      const actions = this.step();
      if (actions.length === 0) return;
      for (const a of actions) this.exec(a);
    }
    throw new Error("settle did not converge in 20 rounds");
  }

  /** One tick: settle; launch a planned run, play its agent, settle again. */
  tick(): string[] {
    const from = this.log.length;
    this.settle();
    const h = readHistory(this.entries);
    const r = h.runs[h.runs.length - 1];
    if (r && !r.started && !r.end && !h.closed) {
      this.launch(r.run);
      this.settle();
    }
    return this.log.slice(from);
  }

  ticks(n: number): string[] {
    const out: string[] = [];
    for (let i = 0; i < n; i++) out.push(...this.tick());
    return out;
  }

  private launch(run: string): void {
    const h = readHistory(this.entries);
    const r = h.runById.get(run)!;
    const goal = producedGoalOf(r, this.graph);
    const versions = (goal && this.states().get(goal.name)?.versions) ?? {};
    const cap = capabilityOf(r.capability);
    const runner = cap === "builder" ? "worktree" : cap === "judge" ? "snapshot" : "subject-folder";
    this.add("run.started", "runtime", { run, capability: r.capability, harness: "scripted", model: null, runner, cwd: "/tmp/x", versions });
    const k = this.played[r.capability] ?? 0;
    this.played[r.capability] = k + 1;
    const agent = this.agents[r.capability]?.[k] ?? DEFAULT_AGENTS[cap];
    const res = agent({ sim: this, run, capability: cap });
    if (res === "crash") this.add("run.crashed", "runtime", { run });
    else if (res === "stop") this.add("run.stopped", "runtime", { run, reason: "time" });
  }

  // agent commands
  agentEnd(run: string, status: "ok" | "waiting" | "stuck" = "ok", note?: string): void {
    this.add("run.ended", `agent:${run}`, { status }, note !== undefined ? { note } : {});
  }
  agentCommit(paths?: string[]): void {
    this.branch = { diff: this.diff(), tree: this.tree(), ...(paths ? { paths } : {}) };
  }
  agentWriteSpec(): void {
    this.spec = this.text();
  }
  agentFinding(run: string, fid: string, blocking = true, title = "a finding"): void {
    this.add("finding.raised", `agent:${run}`, { fid, blocking, title, diff: this.branch?.diff ?? "none" });
  }
  agentResolve(run: string, fid: string): void {
    this.add("finding.resolved", `agent:${run}`, { fid, diff: this.branch?.diff ?? "none" });
  }
  agentOutcome(run: string, outcome: "accept" | "needs-info" | "duplicate" | "wont-fix"): void {
    this.add("outcome.recorded", `agent:${run}`, { outcome }, { note: "a note" });
  }
  agentAsk(run: string, question: string): void {
    this.add("question.asked", `agent:${run}`, { question });
  }
  /** `flaiwheel check <name>` from a run: evidence at the committed head's tree. */
  agentCheck(run: string, goal = "tests"): void {
    const tree = this.branch!.tree;
    this.add("evidence", "runtime", {
      goal,
      ok: this.checkOk(tree),
      class: "computed",
      versions: { code: tree },
      product: {},
      detail: { log: `${run}-${goal}.log` },
      run,
    });
  }

  // owner commands
  private waitingVersions(goal: string): Versions {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (e.kind === "waiting" && e.data.goal === goal) return e.data.versions;
    }
    throw new Error(`${goal} is not waiting`);
  }
  approve(goal: string): void {
    this.add("decided", "owner", { goal, verdict: "approve", versions: this.waitingVersions(goal) });
  }
  reject(goal: string, note: string): void {
    this.add("decided", "owner", { goal, verdict: "reject", versions: this.waitingVersions(goal) }, { note });
  }
  answer(text: string): void {
    this.add("answered", "owner", { text });
  }
  migrate(graph: FlatGraph): void {
    this.add("policy.migrated", "owner", { graph });
    this.graph = graph;
  }

  // world
  pushBase(conflict?: string[]): void {
    this.base = `C${++this.n.commit}`;
    this.conflict = conflict ?? null;
  }
  comment(id: string): void {
    this.pr!.comments.push(id);
  }
  resolveComment(id: string): void {
    this.pr!.comments = this.pr!.comments.filter((c) => c !== id);
  }
  merge(): void {
    this.pr!.state = "merged";
  }

  /** Execute one action as the runtime would. */
  exec(a: Action): void {
    switch (a.type) {
      case "close":
        this.add("subject.closed", "runtime", { reason: a.reason });
        return;
      case "escalate": {
        const data: Record<string, unknown> = { reason: a.reason };
        if (a.goal !== undefined) data.goal = a.goal;
        this.add("escalated", "runtime", data, a.cause !== undefined ? { cause: a.cause } : {});
        this.add("waiting", "runtime", { goal: "escalation", who: "owner", versions: {} });
        return;
      }
      case "ask":
        this.add("waiting", "runtime", { goal: a.goal, who: "owner", versions: a.versions });
        return;
      case "wait":
        this.add("waiting", "runtime", { goal: a.goal, who: "world", versions: a.versions });
        return;
      case "run_check": {
        const tree = this.branch!.tree;
        this.add("evidence", "runtime", {
          goal: a.goal,
          ok: this.checkOk(tree),
          class: "computed",
          versions: a.versions,
          product: {},
          detail: { log: `${a.goal}.log` },
        });
        return;
      }
      case "plan_run":
        this.add(
          "run.planned",
          "runtime",
          { run: a.run, goal: a.goal, capability: a.capability, reason: a.reason, rework: a.rework },
          a.cause !== undefined ? { cause: a.cause } : {},
        );
        return;
      case "record_evidence": {
        const product = { ...a.product };
        if (a.fill === "text") product.text = this.spec ?? "none";
        this.add(
          "evidence",
          "runtime",
          { goal: a.goal, ok: a.ok, class: a.class, versions: a.versions, product, detail: a.detail, run: a.run },
          { cause: a.cause },
        );
        return;
      }
      case "cross_door":
        this.crossDoor(a);
        return;
    }
  }

  private crossDoor(a: Extract<Action, { type: "cross_door" }>): void {
    this.add("door.requested", "runtime", { door: a.door, goal: a.goal, key: a.key, params: a.params });
    const finish = (ok: boolean, result: Json, versions: Versions = a.versions) =>
      this.add("door.finished", "runtime", { door: a.door, goal: a.goal, key: a.key, ok, result, replayed: false, versions });
    const error = this.failDoor[a.goal];
    if (error !== undefined) {
      delete this.failDoor[a.goal];
      return void finish(false, { error });
    }
    switch (a.door) {
      case "open-pr": {
        const { tree, head } = this.branch!;
        if (!this.pr) this.pr = { number: 1, state: "open", ready: false, comments: [], tree };
        this.pr.tree = tree;
        return void finish(true, { pr: 1, tree }, { ...a.versions, ...(head !== undefined ? { head } : {}) });
      }
      case "update-branch": {
        if (this.branchBase === this.base) return void finish(true, { summary: `already contains ${this.base}` });
        if (this.conflict) {
          const error = `merge conflict: ${this.conflict.join(", ")}`;
          return void finish(false, { error });
        }
        const tree = this.tree();
        const { head: _merged, ...rest } = this.branch!; // the merge is a new commit
        this.branch = { ...rest, tree };
        this.branchBase = this.base;
        return void finish(true, { summary: `merged ${this.base}` }, { code: tree, base: this.base, tree });
      }
      case "mark-ready":
        this.pr!.ready = true;
        return void finish(true, { pr: 1 });
      case "label":
        return void finish(true, { label: "triage:accept" });
    }
    throw new Error(`unknown door ${a.door}`);
  }

  /** A builder resolving the conflict: merges the base with a new diff (and a new tree, unless `tree` names the one it comes back to). */
  agentMergeBase(tree?: string): void {
    this.branch = { diff: this.diff(), tree: tree ?? this.tree() };
    this.branchBase = this.base;
    this.conflict = null;
  }
}

const DEFAULT_AGENTS: Record<Capability, Agent> = {
  writer: ({ sim, run }) => {
    sim.agentWriteSpec();
    sim.agentEnd(run);
  },
  builder: ({ sim, run }) => {
    sim.agentCommit();
    sim.agentCheck(run);
    sim.agentEnd(run);
  },
  judge: ({ sim, run }) => sim.agentEnd(run),
  decider: ({ sim, run }) => {
    sim.agentOutcome(run, "accept");
    sim.agentEnd(run);
  },
};

/** One short line per entry: `<kind> <summary>`. */
export function summary(e: Entry): string {
  switch (e.kind) {
    case "observed": {
      // a branch's head is a commit id the goldens don't print
      const v = e.data.sensor === "branch" && e.data.value !== null && typeof e.data.value === "object" && !Array.isArray(e.data.value)
        ? Object.fromEntries(Object.entries(e.data.value).filter(([k]) => k !== "head"))
        : e.data.value;
      return `observed ${e.data.sensor} ${typeof v === "string" ? v : JSON.stringify(v)}`;
    }
    case "subject.started":
      return `subject.started ${e.data.policy}`;
    case "subject.closed":
      return `subject.closed ${e.data.reason}`;
    case "policy.migrated":
      return "policy.migrated";
    case "run.planned":
      return `run.planned ${e.data.run} ${e.data.capability} for ${e.data.goal}: ${e.data.reason}`;
    case "run.started":
      return `run.started ${e.data.run}`;
    case "run.crashed":
      return `run.crashed ${e.data.run}`;
    case "run.stopped":
      return `run.stopped ${e.data.run}`;
    case "run.ended":
      return `run.ended ${e.data.status}`;
    case "evidence":
      return `evidence ${e.data.goal} ${e.data.ok ? "ok" : "failed"} ${JSON.stringify(e.data.versions)}`;
    case "door.requested":
      return `door.requested ${e.data.key}`;
    case "door.finished":
      return `door.finished ${e.data.key} ${e.data.ok ? "ok" : "failed"}`;
    case "waiting":
      return `waiting ${e.data.goal} for ${e.data.who}`;
    case "escalated":
      return `escalated ${e.data.reason}`;
    case "decided":
      return `decided ${e.data.goal} ${e.data.verdict}`;
    case "finding.raised":
      return `finding.raised ${e.data.fid}`;
    case "finding.resolved":
      return `finding.resolved ${e.data.fid}`;
    case "outcome.recorded":
      return `outcome.recorded ${e.data.outcome}`;
    case "question.asked":
      return "question.asked";
    case "answered":
      return "answered";
    case "run.cost":
      return "run.cost";
  }
}

/** Only the lines of some kinds, without the seq. */
export function kinds(lines: string[], ...ks: string[]): string[] {
  return lines.map((l) => l.replace(/^\d+ /, "")).filter((l) => ks.some((k) => l.startsWith(`${k} `)));
}

/** Lines without their seq. */
export function bare(lines: string[]): string[] {
  return lines.map((l) => l.replace(/^\d+ /, ""));
}
