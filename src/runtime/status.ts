/**
 * `flaiwheel status` (SPEC §11): every subject with its policy and state, or one subject's goal graph in graph
 * order with each goal's state and what it rests on, the reason for each run, and what waits for the owner.
 */
import { LocalForge } from "../adapters/forge-local.ts";
import {
  branchValue,
  goalStates,
  openEscalation,
  readHistory,
  reworkCount,
  type GoalState,
  type History,
} from "../kernel/index.ts";
import { readJournal } from "../journal/index.ts";
import { capabilityOf, type Entry, type EntryOf, type FlatGraph } from "../schema/index.ts";
import { OBSERVATIONS } from "../vocab/index.ts";
import { knownSubjects, type Runtime } from "./repo.ts";
import { versionsText } from "./summary.ts";
import { openQuestion } from "./waiting.ts";

export function renderSubjects(rt: Runtime): string {
  const rows = knownSubjects(rt.paths).map((s) => {
    const h = readHistory(readJournal(rt.paths, s));
    return [s, h.pinned?.policy ?? "?", h.closed ? `closed ${h.closed.data.reason}` : "open"];
  });
  if (rows.length === 0) return "no subjects";
  const w0 = Math.max(...rows.map((r) => r[0]!.length)) + 2;
  const w1 = Math.max(...rows.map((r) => r[1]!.length)) + 2;
  return rows.map((r) => `${r[0]!.padEnd(w0)}${r[1]!.padEnd(w1)}${r[2]}`).join("\n");
}

/**
 * What a blocked goal waits for, in words: the goals it `needs` that don't hold, else what it is `on:`
 * (`needs pr`, `on code`), else what has no id yet.
 */
export function blockedText(s: GoalState): string {
  const needs = s.blockedBy.filter((t) => s.goal.needs.includes(t));
  if (needs.length > 0) return `needs ${needs.join(", ")}`;
  const on = s.blockedBy.filter((t) => s.goal.on.includes(t));
  if (on.length > 0) return `on ${on.join(", ")}`;
  return `waits for ${s.blockedBy.join(", ")}`;
}

function entryAt(entries: readonly Entry[], seq: number): Entry | undefined {
  return entries[seq - 1];
}

function heldText(rt: Runtime, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState): string {
  const g = s.goal;
  const e = s.held ? entryAt(entries, s.held.seq) : undefined;
  switch (g.producer.kind) {
    case "by": {
      const ev = e?.kind === "evidence" ? (e as EntryOf<"evidence">) : undefined;
      const run = ev?.data.run ?? "?";
      const cap = capabilityOf(g.producer.name);
      if (cap === "writer") return `writer ${run} · text ${ev?.data.product.text ?? "?"}`;
      if (cap === "builder") {
        const b = branchValue(h);
        const moved = b && ev?.data.product.tree && b.tree !== ev.data.product.tree ? " (branch updated)" : "";
        return `builder ${run} · ${b?.diff ?? "?"} ${b?.tree ?? "?"}${moved}`;
      }
      if (cap === "judge") {
        const open = Array.isArray(ev?.data.detail.open) ? (ev!.data.detail.open as string[]) : [];
        const diff = typeof ev?.data.detail.diff === "string" ? ev.data.detail.diff : "?";
        return `judge ${run} · ${diff} · ${open.length === 0 ? "0 open findings" : `${open.join(", ")} open`}`;
      }
      return `${cap} ${run} · ${ev?.data.product.outcome ?? "?"}`;
    }
    case "run":
      return `${g.producer.name} at ${Object.values(s.versions)[0] ?? "?"}`;
    case "approve":
      return `owner${Object.keys(s.versions).length > 0 ? ` · ${versionsText(entries, graph, g.name, s.versions)}` : ""}`;
    case "door": {
      const fin = e?.kind === "door.finished" ? (e as EntryOf<"door.finished">) : undefined;
      const result = (fin?.data.result ?? {}) as { summary?: string; pr?: number };
      if (g.producer.name === "open-pr" && typeof result.pr === "number") {
        const pr = new LocalForge(rt.paths.home).read(result.pr);
        return `PR #${result.pr}${pr?.draft ? " (draft)" : ""} at ${fin?.data.versions.tree ?? "?"}`;
      }
      if (g.producer.name === "update-branch") return `contains ${rt.config.base} ${fin?.data.versions.base ?? "?"}`;
      return result.summary ?? "done";
    }
    case "observe": {
      const o = OBSERVATIONS[g.producer.name]!;
      const v = h.observed.get(o.sensor)?.at(-1);
      return v ? o.describe(v.data.key, v.data.value) : "observed";
    }
  }
}

function goalLine(rt: Runtime, subject: string, entries: readonly Entry[], h: History, graph: FlatGraph, s: GoalState): string {
  const name = s.goal.name;
  switch (s.state) {
    case "holds":
      return `✓ ${heldText(rt, entries, h, graph, s)}`;
    case "off":
      return "– off";
    case "blocked":
      return `○ ${blockedText(s)}`;
    case "due":
      return `○ due${s.dueReason ? `: ${s.dueReason}` : ""}`;
    case "failed": {
      const limit = graph.limits.rework;
      const rework = s.failure?.counted ? ` · rework ${reworkCount(h)}${limit !== undefined ? ` of ${limit}` : ""}` : "";
      return `✗ ${s.failure?.held.text ?? "failed"}${rework}`;
    }
    case "producing": {
      const p = s.producing!;
      switch (p.kind) {
        case "run":
          return `▶ ${p.run.capability} ${p.run.run} ${p.run.started ? "running" : "planned"}: ${p.run.reason}`;
        case "question":
          return `⏸ ${p.run.run} asked a question -> flaiwheel answer ${subject} <text>`;
        case "door":
          return `▶ door ${p.key} requested`;
        case "wait": {
          const w = h.waiting.get(name)?.at(-1);
          const v = w && Object.keys(w.data.versions).length > 0 ? ` · ${versionsText(entries, graph, name, w.data.versions)}` : "";
          return p.who === "owner" ? `⏸ waiting for you${v} -> flaiwheel approve ${subject} ${name}` : `⏸ waiting for the world${v}`;
        }
      }
    }
  }
}

export function renderStatus(rt: Runtime, subject: string): string {
  const entries = readJournal(rt.paths, subject);
  const h = readHistory(entries);
  const graph = h.pinned;
  if (!graph || !h.started) throw new Error(`no subject ${subject}`);
  const overlays = graph.overlays.length > 0 ? graph.overlays.join(", ") : "none";
  const out = [`${graph.policy} ${subject}  ${JSON.stringify(h.started.data.title)}  overlays: ${overlays}${h.closed ? `  closed ${h.closed.data.reason}` : ""}`, ""];
  const w = Math.max(16, ...graph.goals.map((g) => g.name.length + 2));
  for (const [name, s] of goalStates(entries, graph)) out.push(`  ${name.padEnd(w)}${goalLine(rt, subject, entries, h, graph, s)}`);
  const esc = openEscalation(h);
  if (esc) {
    const reason = esc.data.reason.split(": ")[0];
    out.push(`  ${"escalation".padEnd(w)}⏸ waiting for you: ${reason} -> flaiwheel approve|reject ${subject} escalation`);
  }
  const q = openQuestion(h);
  if (q) out.push(`  ${"question".padEnd(w)}⏸ ${q.run} asks ${JSON.stringify(q.question)} -> flaiwheel answer ${subject} <text>`);
  return out.join("\n");
}
