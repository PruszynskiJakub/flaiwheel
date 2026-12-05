/**
 * One line per journal entry, as `flaiwheel tick` prints it and `flaiwheel journal` lists it (GOLDENS.md):
 * `<subject>:<seq> <author> <kind> <summary>`. Ids are raw here; the golden runner normalises them.
 */
import { capabilityOf, type Entry, type EntryOf, type FlatGraph, type Versions } from "../schema/index.ts";
import { consumerView, rulesOf } from "../kernel/products.ts";
import { OBSERVATIONS } from "../vocab/index.ts";

export interface SummaryContext {
  /** The tree of a commit (immutable), for `worktree at <tree>` before the branch was ever observed. */
  treeOfCommit?: (sha: string) => string | undefined;
}

/** The graph in force at an entry: the latest `policy.migrated` or `subject.started` before it. */
function graphAt(entries: readonly Entry[], seq: number): FlatGraph | undefined {
  for (let i = Math.min(seq, entries.length) - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.kind === "policy.migrated" || e.kind === "subject.started") return e.data.graph;
  }
  return undefined;
}

function latestObservedBefore(entries: readonly Entry[], sensor: string, seq: number): EntryOf<"observed"> | undefined {
  for (let i = Math.min(seq, entries.length + 1) - 2; i >= 0; i--) {
    const e = entries[i]!;
    if (e.kind === "observed" && e.data.sensor === sensor) return e;
  }
  return undefined;
}

function runCapability(entries: readonly Entry[], run: string): string | undefined {
  const p = entries.find((e) => e.kind === "run.planned" && e.data.run === run) as EntryOf<"run.planned"> | undefined;
  return p?.data.capability;
}

function quote(s: string): string {
  return JSON.stringify(s);
}

function openList(value: unknown): string[] | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const open = (value as { open?: unknown }).open;
  return Array.isArray(open) && open.every((x) => typeof x === "string") ? (open as string[]) : undefined;
}

/**
 * Versions in words: a code target through the consumer's view (`diff D1`, `tree T1`), another goal by its name
 * (`spec H1`), an observation by what it means (`PR #1`, `c1 open`).
 */
export function versionsText(entries: readonly Entry[], graph: FlatGraph | undefined, goal: string, versions: Versions): string {
  const consumer = graph?.goals.find((g) => g.name === goal);
  const parts: string[] = [];
  for (const [k, v] of Object.entries(versions)) {
    const target = graph?.goals.find((g) => g.name === k);
    if (target && consumer && rulesOf(target).product === "code") {
      const view = consumerView(consumer, "code");
      parts.push(`${view === "tree" || view === "diff" ? view : k} ${v}`);
      continue;
    }
    if (k === "pr-merged") {
      const obs = latestObservedBefore(entries, "pr-merged", entries.length + 1);
      parts.push(`PR #${obs?.data.key ?? "?"}`);
      continue;
    }
    if (k === "pr-comments") {
      let open: string[] | undefined;
      try {
        open = openList(JSON.parse(v));
      } catch {
        open = undefined;
      }
      parts.push(open ? (open.length > 0 ? `${open.join(", ")} open` : "0 open") : `${k} ${v}`);
      continue;
    }
    parts.push(`${k} ${v}`);
  }
  return parts.join(", ");
}

function observedText(e: EntryOf<"observed">): string {
  const { sensor, key, value } = e.data;
  switch (sensor) {
    case "issue": {
      const v = value as { labels?: string[]; assignee?: string | null };
      const labels = v.labels && v.labels.length > 0 ? `labels ${v.labels.join(", ")}` : "no labels";
      return `issue #${key} (${labels}${v.assignee ? `, assignee ${v.assignee}` : ""})`;
    }
    case "base":
      return `base ${key} ${String(value)}`;
    case "branch": {
      const v = value as { diff?: string | null; tree?: string };
      return `branch ${key} · ${v.diff ?? "no diff"} ${v.tree ?? "?"}`;
    }
    case "pr-comments": {
      const open = openList(value);
      if (!open) break;
      return `pr-comments #${key} · ${open.length} open${open.length > 0 ? ` (${open.join(", ")})` : ""}`;
    }
    case "pr-merged":
      return `pr-merged #${key} · ${String(value)}`;
    case "child-of": {
      // fan-out experiment: a split's child, its relation (the table it was split from is in the journal)
      const v = value as { slice?: { id?: string; title?: string; depends_on?: string[]; replaces?: string } };
      if (!v.slice?.id) break;
      const deps = v.slice.depends_on && v.slice.depends_on.length > 0 ? `, depends on ${v.slice.depends_on.join(", ")}` : "";
      return `child-of ${key} · slice ${v.slice.id} ${quote(v.slice.title ?? "")}${deps}${v.slice.replaces ? `, replaces ${v.slice.replaces}` : ""}`;
    }
  }
  return `${sensor} ${key} · ${typeof value === "string" ? value : JSON.stringify(value)}`;
}

function evidenceText(entries: readonly Entry[], e: EntryOf<"evidence">): string {
  const d = e.data;
  const head = `${d.goal} ${d.ok ? "ok" : "failed"}`;
  const graph = graphAt(entries, e.seq);
  if (d.class === "computed") {
    const v = versionsText(entries, graph, d.goal, d.versions);
    const summary = typeof d.detail.summary === "string" && !d.ok ? `, ${d.detail.summary}` : "";
    return `${head} · ${v}${summary}${d.run ? ` (asked by ${d.run})` : ""}`;
  }
  const cap = d.run ? runCapability(entries, d.run) : undefined;
  const tail = d.run ? ` (${d.run})` : "";
  const failed = typeof d.detail.summary === "string" ? d.detail.summary : "failed";
  let body: string;
  switch (cap ? capabilityOf(cap) : undefined) {
    case "writer":
      body = d.ok ? `text ${d.product.text ?? "?"}` : failed;
      break;
    case "builder":
      body = d.ok ? `${d.product.diff ?? "?"} ${d.product.tree ?? "?"}` : failed;
      break;
    case "judge": {
      const open = Array.isArray(d.detail.open) ? (d.detail.open as string[]) : [];
      const diff = typeof d.detail.diff === "string" ? `diff ${d.detail.diff}, ` : "";
      body =
        open.length === 0
          ? `${diff}0 open findings`
          : `${diff}${open.length} open blocking finding${open.length === 1 ? "" : "s"}: ${open.join(", ")}`;
      break;
    }
    case "decider":
      body = d.ok ? (d.product.outcome ?? "?") : failed;
      break;
    default:
      body = d.ok ? "ok" : failed;
  }
  return `${head} · ${body}${tail}`;
}

function runStartedText(entries: readonly Entry[], e: EntryOf<"run.started">, ctx: SummaryContext): string {
  const d = e.data;
  const who = d.model ? `${d.harness} ${d.model}` : d.harness;
  const tree = (): string => {
    const b = latestObservedBefore(entries, "branch", e.seq);
    const t = (b?.data.value as { tree?: unknown } | undefined)?.tree;
    if (typeof t === "string") return t;
    const base = latestObservedBefore(entries, "base", e.seq);
    const sha = typeof base?.data.value === "string" ? base.data.value : undefined;
    return (sha && ctx.treeOfCommit?.(sha)) ?? sha ?? "?";
  };
  let where: string;
  switch (d.runner) {
    case "worktree":
      where = `worktree at ${tree()}`;
      break;
    case "snapshot":
      where = `snapshot at ${tree()}`;
      break;
    case "subject-folder":
      where = "subject folder";
      break;
    default:
      where = d.runner;
  }
  return `${d.run} ${d.capability} (${who}, ${where})`;
}

/** The summary part of an entry's line. */
export function summaryOf(entries: readonly Entry[], e: Entry, ctx: SummaryContext = {}): string {
  switch (e.kind) {
    case "observed":
      return observedText(e);
    case "subject.started":
      return `${e.data.policy} ${quote(e.data.title)} (issue #${e.data.issue}, ${e.data.graph.goals.length} goals pinned)`;
    case "subject.closed":
      return e.data.reason;
    case "policy.migrated":
      return `${e.data.graph.policy} (${e.data.graph.goals.length} goals pinned)`;
    case "run.planned":
      return `${e.data.run} ${e.data.capability} for ${e.data.goal}: ${e.data.reason}`;
    case "run.started":
      return runStartedText(entries, e, ctx);
    case "run.crashed":
      return e.data.run;
    case "run.stopped":
      return `${e.data.run} ${e.data.reason}`;
    case "run.cost":
      return `${e.data.run} ${e.data.tokens} tokens`;
    case "door.requested":
      return `${e.data.door} ${e.data.key}`;
    case "door.finished": {
      const r = (e.data.result ?? {}) as { summary?: unknown; error?: unknown };
      const text = e.data.ok ? r.summary : (r.error ?? r.summary);
      return `${e.data.door} ${e.data.key} ${e.data.ok ? "ok" : "failed"}${typeof text === "string" ? ` · ${text}` : ""}${e.data.replayed ? " (replayed)" : ""}`;
    }
    case "evidence":
      return evidenceText(entries, e);
    case "waiting": {
      const v = versionsText(entries, graphAt(entries, e.seq), e.data.goal, e.data.versions);
      return `${e.data.goal} for ${e.data.who}${v ? ` · ${v}` : ""}`;
    }
    case "escalated":
      return e.data.reason;
    case "finding.raised":
      return `${e.data.fid} ${e.data.blocking ? "blocking" : "non-blocking"} ${quote(e.data.title)} at ${e.data.diff}`;
    case "finding.resolved":
      return `${e.data.fid} at ${e.data.diff}`;
    case "outcome.recorded":
      return e.data.outcome;
    case "question.asked":
      return quote(e.data.question);
    case "run.ended":
      return `${e.data.status}${e.note !== undefined ? ` ${quote(e.note)}` : ""}`;
    case "decided": {
      const v = versionsText(entries, graphAt(entries, e.seq), e.data.goal, e.data.versions);
      return `${e.data.verdict} ${e.data.goal}${v ? ` · ${v}` : ""}${e.note !== undefined ? ` ${quote(e.note)}` : ""}`;
    }
    case "answered":
      return quote(e.data.text);
  }
}

/** `<subject>:<seq> <author> <kind> <summary>` */
export function entryLine(entries: readonly Entry[], e: Entry, ctx: SummaryContext = {}): string {
  return `${e.id} ${e.author} ${e.kind} ${summaryOf(entries, e, ctx)}`;
}
