/**
 * The handoff (SPEC §10.7): `runs/<run>/handoff.md`, a run's structured notes for the next run of its goal, at most
 * 8 KB, six sections in a fixed order. The launcher seeds it (a copy of the latest handoff an earlier run of the same
 * produced goal left, else the headings with Goal filled in); the run rewrites one section at a time with
 * `flaiwheel handoff <section> <text>`, judges and deciders too (they have no tool that writes files).
 */
import { existsSync, readFileSync } from "node:fs";
import { producedGoalOf, type History, type RunInfo } from "../kernel/index.ts";
import type { FlatGraph } from "../schema/index.ts";

export const HANDOFF_CAP = 8 * 1024;

/** Section slugs (the command's argument) and headings, in file order. */
export const HANDOFF_SECTIONS = [
  ["goal", "Goal"],
  ["proof", "Proof"],
  ["easy-to-miss", "Easy to miss"],
  ["not-proven-yet", "Not proven yet"],
  ["notes", "Notes"],
  ["resume", "Resume"],
] as const;
export type HandoffSection = (typeof HANDOFF_SECTIONS)[number][0];

export function isHandoffSection(s: string): s is HandoffSection {
  return HANDOFF_SECTIONS.some(([slug]) => slug === s);
}

interface Parsed {
  title: string;
  bodies: Map<string, string>;
}

function parse(text: string): Parsed {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const bodies = new Map<string, string>();
  let title = "";
  let current: string | undefined;
  let buf: string[] = [];
  const flush = () => {
    if (current !== undefined) bodies.set(current, buf.join("\n").trim());
    buf = [];
  };
  for (const line of lines) {
    const h = /^## (.+?)\s*$/.exec(line);
    const known = h ? HANDOFF_SECTIONS.find(([, heading]) => heading === h[1]) : undefined;
    if (known) {
      flush();
      current = known[0];
    } else if (current === undefined) {
      if (line.startsWith("# ") && title === "") title = line;
    } else buf.push(line);
  }
  flush();
  return { title, bodies };
}

function render(p: Parsed): string {
  const out: string[] = [p.title || "# Handoff", ""];
  for (const [slug, heading] of HANDOFF_SECTIONS) {
    out.push(`## ${heading}`);
    const body = p.bodies.get(slug) ?? "";
    if (body) out.push(body);
    out.push("");
  }
  return out.join("\n");
}

/** The handoff with one section's body replaced (the others, and their order, kept). */
export function setHandoffSection(text: string, section: HandoffSection, body: string): string {
  const p = parse(text);
  // a body line that reads as one of the six headings would split the section when parsed again: escape it
  const escaped = body
    .trim()
    .split("\n")
    .map((l) => (HANDOFF_SECTIONS.some(([, h]) => new RegExp(`^## ${h}\\s*$`).test(l)) ? `\\${l}` : l))
    .join("\n");
  p.bodies.set(section, escaped);
  return render(p);
}

/** One section's body. */
export function handoffSection(text: string, section: HandoffSection): string {
  return parse(text).bodies.get(section) ?? "";
}

/** The goal a run produces (a rework planned for `tests` produces `code`). */
function producedName(r: Pick<RunInfo, "goal" | "capability">, graph: FlatGraph | undefined): string {
  return graph ? (producedGoalOf(r, graph)?.name ?? r.goal) : r.goal;
}

type RunRef = Pick<RunInfo, "run" | "goal" | "capability">;
export type HandoffPath = (run: string) => string;
export interface LeftHandoff {
  run: string;
  path: string;
  text: string;
}

/** The six headings with Goal filled in from the goal and its `do:` text: the seed when no earlier run left a handoff. */
function headingsSeed(h: History, run: RunRef): string {
  const graph = h.pinned;
  const goal = graph ? producedGoalOf(run, graph) : undefined;
  const name = goal?.name ?? run.goal;
  const title = h.started?.data.title;
  const doText = typeof goal?.with?.do === "string" ? goal.with.do : undefined;
  const line = `\`${name}\` of ${h.subject}${title ? ` (${JSON.stringify(title)})` : ""}, made true by the ${run.capability}.`;
  return render({ title: `# Handoff: ${name}`, bodies: new Map([["goal", doText ? `${line}\n\n${doText}` : line]]) });
}

/**
 * The latest handoff an earlier run of the same produced goal left: one that ended with `run.ended.handoff`, or one
 * stopped or crashed mid-way whose file differs from its own seed ("leaves what it had written", §10.7). Walked
 * oldest first, so each earlier run's seed is known when it is compared.
 */
export function latestHandoff(h: History, run: RunRef, pathOf: HandoffPath): LeftHandoff | undefined {
  const goal = producedName(run, h.pinned);
  const at = h.runs.findIndex((r) => r.run === run.run);
  let last: LeftHandoff | undefined;
  for (const r of h.runs.slice(0, at < 0 ? h.runs.length : at)) {
    if (producedName(r, h.pinned) !== goal || !r.end) continue;
    if (r.end.kind === "ended") {
      const e = h.entries[r.end.seq - 1];
      const path = e?.kind === "run.ended" ? e.data.handoff : undefined;
      if (path && existsSync(path)) last = { run: r.run, path, text: readFileSync(path, "utf8") };
      continue;
    }
    if (!r.started) continue;
    const path = pathOf(r.run);
    if (!existsSync(path)) continue;
    const text = readFileSync(path, "utf8");
    if (text !== (last?.text ?? headingsSeed(h, r))) last = { run: r.run, path, text };
  }
  return last;
}

/** What the launcher writes before the run starts: the latest handoff of the goal, else the headings and the Goal. */
export function seedHandoff(h: History, run: RunRef, pathOf: HandoffPath): string {
  return latestHandoff(h, run, pathOf)?.text ?? headingsSeed(h, run);
}
