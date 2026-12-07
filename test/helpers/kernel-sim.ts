/**
 * A kernel-level simulator: a journal, a pretend world (branch, base, PR, tracker) and scripted agents.
 * It executes `step`'s actions by appending the entries the runtime would write (SPEC §12), so multi-step
 * scenarios can mirror the goldens without git, a loader or a CLI. The built-in graphs are written out by hand
 * here (SPEC §4.3), so these tests don't depend on the loader.
 */
import { validateEntry, type Author, type Entry, type EntryKind, type FlatGoal, type FlatGraph, type Json, type Versions } from "../../src/schema/index.ts";
import { deriveStates, readHistory, rulesOf, step, type Action } from "../../src/kernel/index.ts";
import { OBSERVATIONS } from "../../src/vocab/index.ts";

export const T0 = Date.parse("2026-12-04T10:00:00.000Z");
export const DAY = 86_400_000;
export const MIN = 60_000;

// ---------------------------------------------------------------------------------------------------------------
// The built-in graphs, flattened by hand (SPEC §4.3)

export type GoalSpec = Omit<FlatGoal, "source" | "needs" | "on"> & { on?: string[]; needs?: string[]; source?: string };

function goal(g: GoalSpec, source: string): FlatGoal {
  return { on: [], needs: [], source, ...g } as FlatGoal;
}

const PR_DELIVERY = (src: string, code: GoalSpec = { name: "code", keyword: "by", target: "coder", delivers: { commits: true }, skills: ["flaiwheel-build"] }): FlatGoal[] =>
  [
    code,
    { name: "tests", keyword: "check", target: "tests", on: ["code"], rework: "code" },
    { name: "review", keyword: "by", target: "reviewer", delivers: { findings: true }, skills: ["flaiwheel-review"], on: ["code"], needs: ["tests"], rework: "code" },
    { name: "description", keyword: "by", target: "writer", delivers: { files: ["pr.md"] }, skills: ["flaiwheel-pr"], on: ["code"], needs: ["review"] },
    { name: "pr", keyword: "door", target: "open-pr", on: ["description"], needs: ["review"], rework: "code" },
    { name: "up-to-date", keyword: "door", target: "update-branch", on: ["base"], needs: ["pr"], rework: "code" },
    { name: "comments", keyword: "observe", target: "pr-comments-resolved", needs: ["pr"], rework: "code" },
    { name: "ready-approved", keyword: "approve", target: "owner", on: ["code"], needs: ["pr"], peopleLast: ["tests", "review", "description"] },
    { name: "ready", keyword: "door", target: "mark-ready", needs: ["ready-approved", "up-to-date", "comments"] },
    { name: "merged", keyword: "observe", target: "pr-merged", needs: ["ready"] },
  ].map((g) => goal(g as GoalSpec, g === code && code.source ? code.source : src));

/** `story` as loaded from the built-ins: spec, spec-approved, then pr-delivery with story's `code`. */
export function storyGraph(limits: FlatGraph["limits"] = { rework: 2, time: 60 * MIN, wait: 3 * DAY }): FlatGraph {
  const s = "built-in story";
  return {
    policy: "story",
    starts: { issue: { labels: ["flaiwheel"], assignee: "owner" } },
    extends: ["pr-delivery"],
    sources: ["built-in pr-delivery", s],
    goals: [
      goal({ name: "spec", keyword: "by", target: "writer", delivers: { files: ["spec.md"] }, skills: ["flaiwheel-spec"] }, s),
      goal({ name: "spec-approved", keyword: "approve", target: "owner", on: ["spec"] }, s),
      ...PR_DELIVERY("built-in pr-delivery", {
        name: "code",
        keyword: "by",
        target: "coder",
        delivers: { commits: true },
        on: ["spec-approved"],
        skills: ["flaiwheel-build"],
        source: s,
      }),
    ],
    done: ["merged"],
    limits,
  };
}

/** `hotfix` (SPEC §4.3): pr-delivery as is, `rework: 1`, `time: 30m`. */
export function hotfixGraph(): FlatGraph {
  return {
    policy: "hotfix",
    starts: { issue: { labels: ["flaiwheel", "hotfix"], assignee: "owner" } },
    extends: ["pr-delivery"],
    sources: ["built-in pr-delivery", "built-in hotfix"],
    goals: PR_DELIVERY("built-in pr-delivery"),
    done: ["merged"],
    limits: { rework: 1, time: 30 * MIN, wait: 3 * DAY },
  };
}

/** `triage` (SPEC §4.3). */
export function triageGraph(): FlatGraph {
  const s = "built-in triage";
  return {
    policy: "triage",
    starts: { issue: { unlabelled: true } },
    extends: [],
    sources: [s],
    goals: [
      goal({ name: "answer", keyword: "by", target: "writer", delivers: { files: ["comment.md"] } }, s),
      goal({ name: "comment", keyword: "door", target: "comment", on: ["answer"] }, s),
    ],
    done: ["comment"],
    limits: { rework: 0, time: 30 * MIN },
  };
}

/** A policy of the given goals, in order (a test's own policy). */
export function policyGraph(policy: string, goals: GoalSpec[], done: string[], limits: FlatGraph["limits"] = { rework: 2, wait: 3 * DAY }): FlatGraph {
  const src = `.flaiwheel/policies/${policy}.yaml`;
  return { policy, starts: { issue: { labels: [policy] } }, extends: [], sources: [src], goals: goals.map((g) => goal(g, src)), done, limits };
}

/** A graph with goals replaced or added (a home policy's goal replaces the built-in's whole, in its position). */
export function withGoals(graph: FlatGraph, goals: GoalSpec[], limits?: FlatGraph["limits"]): FlatGraph {
  // goals are copied, so a test may edit the result
  const out = graph.goals.map((g) => {
    const r = goals.find((x) => x.name === g.name);
    return r ? goal(r, ".flaiwheel/policies/story.yaml") : { ...g };
  });
  for (const g of goals) if (!graph.goals.some((x) => x.name === g.name)) out.push(goal(g, ".flaiwheel/policies/story.yaml"));
  return { ...graph, goals: out, limits: limits ?? graph.limits };
}

// ---------------------------------------------------------------------------------------------------------------
// The simulator

export interface AgentCtx {
  sim: Sim;
  run: string;
  goal: FlatGoal;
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
  issue = "issue-1";
  labels = ["flaiwheel"];
  /** The story branch; `head` is its commit, given a fresh id on the next observation when unset (every assignment is a new commit). */
  branch: { diff: string | null; tree: string; paths?: string[]; head?: string } | null = null;
  base = "C0";
  branchBase = "C0";
  pr: Pr | null = null;
  comments: string[] = [];
  /** The next update-branch conflicts (files). */
  conflict: string[] | null = null;
  /** The next crossing of a goal's door fails with this result error. */
  failDoor: Record<string, string> = {};
  checkOk: (tree: string) => boolean = () => true;
  /** Scripts by goal: a goal's k-th run plays its k-th script; past them, the default for what the goal makes. */
  agents: Partial<Record<string, Agent[]>> = {};
  /** Text hashes (sha256 hex) by their printed name `H<n>`. */
  private hashName = new Map<string, string>();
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
  /** A new text hash: a sha256-shaped hex, printed `H<n>`. */
  text(): string {
    const k = ++this.n.text;
    const hex = k.toString(16).padStart(64, "0");
    this.hashName.set(hex, `H${k}`);
    return hex;
  }
  /** `H<n>` for a hash the sim made; the value otherwise. */
  name(v: string): string {
    return this.hashName.get(v) ?? v;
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
    const raw: Record<string, unknown> = { v: 1, seq, id: `${this.issue}:${seq}`, at: this.iso(), issue: this.issue, author, kind, data };
    if (opts.note !== undefined) raw.note = opts.note;
    if (opts.cause !== undefined) raw.cause = opts.cause;
    if (opts.run !== undefined) raw.run = opts.run;
    const r = validateEntry(raw);
    if (!r.ok) throw new Error(`invalid ${kind}: ${r.error}`);
    this.entries.push(r.entry);
    this.log.push(`${seq} ${this.summary(r.entry)}`);
    return r.entry;
  }

  step(): Action[] {
    return step(this.entries, this.graph, this.now);
  }

  states() {
    return deriveStates(this.entries, this.graph, this.now);
  }

  state(goal: string): string | undefined {
    return this.states().get(goal)?.state;
  }

  goal(name: string): FlatGoal {
    const g = this.graph.goals.find((x) => x.name === name);
    if (!g) throw new Error(`no goal ${name}`);
    return g;
  }

  /** The tracker sees the issue: `observed issue`, `issue.started` with the pinned graph. */
  start(): void {
    this.add("observed", "world", { name: "issue", key: "1", value: { labels: this.labels, assignee: "you" } });
    this.add("issue.started", "runtime", { policy: this.graph.policy, graph: this.graph, number: 1, title: "Add ok file", owner: "you" });
  }

  private latest(name: string): Json | undefined {
    for (let i = this.entries.length - 1; i >= 0; i--) {
      const e = this.entries[i]!;
      if (e.kind === "observed" && e.data.name === name) return e.data.value;
    }
    return undefined;
  }

  private observeIfChanged(name: string, key: string, value: Json): void {
    const prev = this.latest(name);
    if (prev !== undefined && JSON.stringify(prev) === JSON.stringify(value)) return;
    this.add("observed", "world", { name, key, value });
  }

  /** Refresh observations: the base (for `on: base`), the branch head, and every observe goal neither off nor blocked. */
  observe(): void {
    if (this.graph.goals.some((g) => g.on.includes("base"))) this.observeIfChanged("base", "main", this.base);
    if (this.branch) {
      this.branch.head ??= `K${++this.n.head}`;
      const v: Record<string, Json> = { diff: this.branch.diff, tree: this.branch.tree, head: this.branch.head };
      if (this.branch.paths) v.paths = this.branch.paths;
      this.observeIfChanged("branch", `story/${this.issue}`, v);
    }
    if (!this.pr) return;
    const states = this.states();
    for (const g of this.graph.goals) {
      if (g.keyword !== "observe") continue;
      const st = states.get(g.name)?.state;
      if (st === "off" || st === "blocked") continue;
      const o = OBSERVATIONS[g.target]!;
      const value: Json = o.watch === "pr-comments" ? { open: [...this.pr.comments] } : this.pr.state;
      this.observeIfChanged(o.watch, String(this.pr.number), value);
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
    const g = this.goal(r.goal);
    const versions = this.states().get(g.name)?.versions ?? {};
    const workspace = g.delivers?.commits ? "worktree" : "copy";
    this.add("run.started", "runtime", { run, goal: g.name, executor: g.target, harness: "scripted", model: null, workspace, cwd: "/tmp/x", versions });
    const k = this.played[g.name] ?? 0;
    this.played[g.name] = k + 1;
    const agent = this.agents[g.name]?.[k] ?? defaultAgent(g);
    const res = agent({ sim: this, run, goal: g });
    if (res === "crash") this.add("run.crashed", "runtime", { run });
    else if (res === "stop") this.add("run.stopped", "runtime", { run, reason: "time" });
  }

  // agent commands
  /** `flaiwheel end`; `ok` with `files`: each delivered file's hash (default: a new hash per file the goal names). */
  agentEnd(run: string, status: "ok" | "waiting" | "stuck" = "ok", note?: string, files?: Record<string, string>): void {
    const data: Record<string, unknown> = { status };
    if (status === "ok") {
      const g = this.goal(readHistory(this.entries).runById.get(run)!.goal);
      const names = g.delivers?.files ?? [];
      const f = files ?? Object.fromEntries(names.map((n) => [n, this.text()]));
      if (Object.keys(f).length > 0) data.files = f;
    }
    this.add("run.ended", `agent:${run}`, data, note !== undefined ? { note } : {});
  }
  agentCommit(paths?: string[]): void {
    this.branch = { diff: this.diff(), tree: this.tree(), ...(paths ? { paths } : {}) };
  }
  agentFinding(run: string, fid: string, blocking = true, title = "a finding"): void {
    this.add("finding.raised", `agent:${run}`, { fid, blocking, title, diff: this.branch?.diff ?? "" });
  }
  agentResolve(run: string, fid: string): void {
    this.add("finding.resolved", `agent:${run}`, { fid, diff: this.branch?.diff ?? "" });
  }
  agentAsk(run: string, question: string): void {
    this.add("question.asked", `agent:${run}`, { question });
  }
  /** `flaiwheel check <name>` from a run: evidence at the committed head's tree, envelope `run` (asked by). */
  agentCheck(run: string, goal = "tests"): void {
    const tree = this.branch!.tree;
    this.add(
      "evidence",
      "runtime",
      { goal, ok: this.checkOk(tree), versions: { code: tree }, version: {}, detail: { log: `${run}-${goal}.log` } },
      { run },
    );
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
    switch (a.kind) {
      case "close":
        this.add("issue.closed", "runtime", { reason: a.reason });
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
        this.add("evidence", "runtime", { goal: a.goal, ok: this.checkOk(tree), versions: a.versions, version: {}, detail: { log: `${a.goal}.log` } });
        return;
      }
      case "plan_run": {
        const data: Record<string, unknown> = { run: a.run, goal: a.goal, reason: a.reason, rework: a.rework };
        if (a.from !== undefined) data.from = a.from;
        this.add("run.planned", "runtime", data, a.cause !== undefined ? { cause: a.cause } : {});
        return;
      }
      case "record_evidence": {
        const version = { ...a.version };
        // the runtime's part for several files: the combined hash over out/ (here: a new hash)
        if (a.needsTextHash) version.text = this.text();
        this.add(
          "evidence",
          "runtime",
          { goal: a.goal, ok: a.ok, versions: a.versions, version, detail: a.detail, run: a.run },
          { cause: a.cause },
        );
        return;
      }
      case "cross_door":
        this.crossDoor(a);
        return;
    }
  }

  private crossDoor(a: Extract<Action, { kind: "cross_door" }>): void {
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
        const { tree } = this.branch!;
        if (!this.pr) this.pr = { number: 1, state: "open", ready: false, comments: [], tree };
        this.pr.tree = tree;
        return void finish(true, { pr: 1, tree });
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
        return void finish(true, { summary: `merged ${this.base}` }, { base: this.base, tree });
      }
      case "mark-ready":
        // an undo (SPEC §7.4) returns the PR to draft
        this.pr!.ready = !a.undo;
        return void finish(true, a.undo ? { pr: 1, summary: "PR #1 back to draft" } : { pr: 1 });
      case "comment":
        this.comments.push(a.versions.answer ?? "?");
        return void finish(true, { summary: "ok · 1 comment" });
    }
    throw new Error(`unknown door ${a.door}`);
  }

  /** A coder resolving the conflict: merges the base with a new diff (and a new tree, unless `tree` names the one it comes back to). */
  agentMergeBase(tree?: string): void {
    this.branch = { diff: this.diff(), tree: tree ?? this.tree() };
    this.branchBase = this.base;
    this.conflict = null;
  }

  /** One short line per entry: `<kind> <summary>`, text hashes as `H<n>`. */
  summary(e: Entry): string {
    const vs = (v: Versions) => JSON.stringify(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.name(x)])));
    switch (e.kind) {
      case "observed": {
        // a branch's head is a commit id the goldens don't print
        const v =
          e.data.name === "branch" && e.data.value !== null && typeof e.data.value === "object" && !Array.isArray(e.data.value)
            ? Object.fromEntries(Object.entries(e.data.value).filter(([k]) => k !== "head"))
            : e.data.value;
        return `observed ${e.data.name} ${typeof v === "string" ? v : JSON.stringify(v)}`;
      }
      case "issue.started":
        return `issue.started ${e.data.policy}`;
      case "issue.closed":
        return `issue.closed ${e.data.reason}`;
      case "policy.migrated":
        return "policy.migrated";
      case "run.planned":
        return `run.planned ${e.data.run} ${e.data.goal}${e.data.from !== undefined ? ` from ${e.data.from}` : ""}: ${e.data.reason}`;
      case "run.started":
        return `run.started ${e.data.run}`;
      case "run.crashed":
        return `run.crashed ${e.data.run}`;
      case "run.stopped":
        return `run.stopped ${e.data.run}`;
      case "run.ended":
        return `run.ended ${e.data.status}`;
      case "evidence": {
        const version = Object.keys(e.data.version).length > 0 ? ` ${vs(e.data.version)}` : "";
        return `evidence ${e.data.goal} ${e.data.ok ? "ok" : "failed"} ${vs(e.data.versions)}${version}`;
      }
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
      case "question.asked":
        return "question.asked";
      case "answered":
        return "answered";
      case "run.cost":
        return "run.cost";
    }
  }
}

/** What a goal's run does when no script is left: by what the goal makes (SPEC §5). */
function defaultAgent(g: FlatGoal): Agent {
  switch (rulesOf(g).makes) {
    case "code":
      return ({ sim, run }) => {
        sim.agentCommit();
        sim.agentCheck(run);
        sim.agentEnd(run);
      };
    default:
      return ({ sim, run }) => sim.agentEnd(run);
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
