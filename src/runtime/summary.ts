/**
 * One line per journal entry, as `flaiwheel tick` prints it and `flaiwheel journal` lists it (GOLDENS.md):
 * `<issue>:<seq> <author> <kind> <summary>`. Ids are raw here; the golden runner normalises them.
 */
import type { Entry, EntryOf, FlatGraph, Versions } from "../schema/index.ts";
import { isUnlisted, openEscalation, readHistory } from "../kernel/index.ts";
import { deliveredOf, makesFindings } from "../vocab/index.ts";

export interface SummaryContext {
  /** The tree of a commit (immutable), for `worktree at <tree>` before the branch was ever observed. */
  treeOfCommit?: (sha: string) => string | undefined;
  /** The tree the base ref names now, for a copy whose issue never observed `base` nor its branch (a triage run). */
  baseTree?: () => string | undefined;
}

/** The graph in force at an entry: the latest `policy.migrated`, `policy.swapped` or `issue.started` before it. */
function graphAt(entries: readonly Entry[], seq: number): FlatGraph | undefined {
  for (let i = Math.min(seq, entries.length) - 1; i >= 0; i--) {
    const e = entries[i]!;
    if (e.kind === "policy.migrated" || e.kind === "policy.swapped" || e.kind === "issue.started") return e.data.graph;
  }
  return undefined;
}

function latestObservedBefore(entries: readonly Entry[], name: string, seq: number): EntryOf<"observed"> | undefined {
  for (let i = Math.min(seq, entries.length + 1) - 2; i >= 0; i--) {
    const e = entries[i]!;
    if (e.kind === "observed" && e.data.name === name) return e;
  }
  return undefined;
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
 * A `pr-ci` value in words (ruling C2): the failed runs' names, else `no CI yet`, else the pending ones', else how many
 * passed, then `at <head>`; undefined when it is not `{ head, runs }`.
 */
function ciText(value: unknown): string | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return undefined;
  const { head, runs } = value as { head?: unknown; runs?: unknown };
  if (typeof head !== "string" || !Array.isArray(runs)) return undefined;
  const named = (state: string) =>
    runs.filter((r) => (r as { state?: unknown })?.state === state).map((r) => String((r as { name?: unknown }).name));
  const failed = named("failed");
  const pending = named("pending");
  const what =
    failed.length > 0 ? `${failed.join(", ")} failed` : runs.length === 0 ? "no CI yet" : pending.length > 0 ? `${pending.join(", ")} pending` : `${runs.length} passed`;
  return `${what} at ${head}`;
}

/** How a `redo-when:` word's version reads: the code's `diff` and `tree`, the `base` sha, the branch `head`. */
const VERSION_WORDS: Readonly<Record<string, string>> = { $change: "diff", $files: "tree", $main: "base", $branch: "head" };

/**
 * Versions in words: a `redo-when:` word by what it is (`diff D1`, `tree T1`), another goal by its name (`spec H1`),
 * an observation by what it means (`PR #1`, `c1 open`).
 */
export function versionsText(entries: readonly Entry[], graph: FlatGraph | undefined, goal: string, versions: Versions): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(versions)) {
    const word = VERSION_WORDS[k];
    if (word !== undefined) {
      parts.push(`${word} ${v}`);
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
    if (k === "pr-ci") {
      let ci: string | undefined;
      try {
        ci = ciText(JSON.parse(v));
      } catch {
        ci = undefined;
      }
      parts.push(ci ?? `${k} ${v}`);
      continue;
    }
    parts.push(`${k} ${v}`);
  }
  return parts.join(", ");
}

function observedText(e: EntryOf<"observed">): string {
  const { name, key, value } = e.data;
  switch (name) {
    case "issue": {
      if (isUnlisted(value)) return `issue #${key} (left the list)`;
      const v = value as { labels?: string[]; assignee?: string | null };
      const labels = v.labels && v.labels.length > 0 ? `labels ${v.labels.join(", ")}` : "no labels";
      return `issue #${key} (${labels}, ${v.assignee ? `assignee ${v.assignee}` : "no assignee"})`;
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
    case "pr-ci": {
      const ci = ciText(value);
      if (!ci) break;
      return `pr-ci #${key} · ${ci}`;
    }
  }
  return `${name} ${key} · ${typeof value === "string" ? value : JSON.stringify(value)}`;
}

function evidenceText(entries: readonly Entry[], e: EntryOf<"evidence">): string {
  const d = e.data;
  const head = `${d.goal} ${d.ok ? "ok" : "failed"}`;
  const graph = graphAt(entries, e.seq);
  const goal = graph?.goals.find((g) => g.name === d.goal);
  // an AI goal's evidence names the run that vouched; a check's, the run that asked for it (envelope `run`)
  if (goal?.kind !== "ai") {
    const v = versionsText(entries, graph, d.goal, d.versions);
    const summary = typeof d.detail.summary === "string" && !d.ok ? `, ${d.detail.summary}` : "";
    return `${head} · ${v}${summary}${e.run ? ` (asked by ${e.run})` : ""}`;
  }
  const mod = deliveredOf(goal)[0];
  const tail = d.run ? ` (${d.run})` : "";
  const failed = typeof d.detail.summary === "string" ? d.detail.summary : "failed";
  const body = mod ? mod.evidenceText(d) : d.ok ? "ok" : failed;
  return `${head} · ${makesFindings(goal) ? withOpenNotes(body, openNotesAt(entries, e.seq)) : body}${tail}`;
}

/** The fids of the notes (non-blocking findings) open on the issue before entry `seq`, in the order raised. */
export function openNotesAt(entries: readonly Entry[], seq: number): string[] {
  const open = new Map<string, boolean>();
  for (const e of entries) {
    if (e.seq >= seq) break;
    if (e.kind === "finding.raised") open.set(e.data.fid, e.data.blocking);
    else if (e.kind === "finding.resolved") open.delete(e.data.fid);
  }
  return [...open].filter(([, blocking]) => !blocking).map(([fid]) => fid);
}

/**
 * A findings evidence's `0 open findings` when notes are open: `0 open blocking findings, 2 notes` (a note never
 * fails the goal, but `0 open findings` would say there is none). Any other text is left as it is.
 */
export function withOpenNotes(text: string, notes: readonly string[]): string {
  if (notes.length === 0 || !text.endsWith("0 open findings")) return text;
  return `${text.slice(0, -"0 open findings".length)}0 open blocking findings, ${notes.length} note${notes.length === 1 ? "" : "s"}`;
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
    if (sha) return ctx.treeOfCommit?.(sha) ?? sha;
    return ctx.baseTree?.() ?? "?";
  };
  return `${d.run} ${d.goal} by ${d.executor} (${who}, ${d.workspace} at ${tree()})`;
}

/** The summary part of an entry's line. */
export function summaryOf(entries: readonly Entry[], e: Entry, ctx: SummaryContext = {}): string {
  switch (e.kind) {
    case "observed":
      return observedText(e);
    case "issue.started":
      return `${e.data.policy} ${quote(e.data.title)} (issue #${e.data.number}, ${e.data.graph.goals.length} goals pinned)`;
    case "issue.closed":
      return e.data.reason;
    case "policy.migrated":
      return `${e.data.graph.policy} (${e.data.graph.goals.length} goals pinned)`;
    case "policy.swapped": {
      const answers = openEscalation(readHistory(entries.slice(0, e.seq - 1))) ? " · answers the escalation" : "";
      return `${e.data.from} to ${e.data.to} (${e.data.graph.goals.length} goals pinned)${answers}`;
    }
    case "run.planned":
      return `${e.data.run} ${e.data.goal}${e.data.from !== undefined ? ` from ${e.data.from}` : ""}: ${e.data.reason}`;
    case "run.started":
      return runStartedText(entries, e, ctx);
    case "run.crashed":
      return e.data.run;
    case "run.stopped":
      return `${e.data.run} ${e.data.reason}`;
    case "run.cost":
      return `${e.data.run} ${e.data.tokens} tokens`;
    case "action.requested":
      return `${e.data.action} ${e.data.key}`;
    case "action.finished": {
      const r = (e.data.result ?? {}) as { summary?: unknown; error?: unknown };
      const text = e.data.ok ? r.summary : (r.error ?? r.summary);
      return `${e.data.action} ${e.data.key} ${e.data.ok ? "ok" : "failed"}${typeof text === "string" ? ` · ${text}` : ""}${e.data.replayed ? " (replayed)" : ""}`;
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
      return `${e.data.fid} ${e.data.blocking ? "blocking" : "note"} ${quote(e.data.title)} at ${e.data.diff}`;
    case "finding.resolved":
      return `${e.data.fid} at ${e.data.diff}`;
    case "question.asked":
      return quote(e.data.question);
    case "run.ended":
      // its status only (SPEC §12): no file hashes, no note (the note is history.md's)
      return e.data.status;
    case "decided": {
      const v = versionsText(entries, graphAt(entries, e.seq), e.data.goal, e.data.versions);
      return `${e.data.verdict} ${e.data.goal}${v ? ` · ${v}` : ""}${e.note !== undefined ? ` ${quote(e.note)}` : ""}`;
    }
    case "answered":
      return quote(e.data.text);
  }
}

/** `<issue>:<seq> <author> <kind> <summary>` */
export function entryLine(entries: readonly Entry[], e: Entry, ctx: SummaryContext = {}): string {
  return `${e.id} ${e.author} ${e.kind} ${summaryOf(entries, e, ctx)}`;
}
