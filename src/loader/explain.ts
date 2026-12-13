/**
 * `policy explain` (SPEC §11): the flat graph in graph order, with each goal's verb, what it requires, its effective
 * `redo-when:` (the verb's default printed where the policy left it out), its notes and its description. Pure.
 */
import { MAKE_CODE } from "../schema/index.ts";
import { WAITS as WAITS } from "../vocab/waits/index.ts";
import { STARTS } from "../vocab/starts/index.ts";
import { getPolicy } from "./load.ts";
import { verbText } from "./redo-when.ts";
import type { LoadResult } from "./types.ts";

export interface ExplainOptions {
  /** The home's base branch, for wakes. Default `main`. */
  base?: string;
}

export type ExplainResult = { ok: true; text: string } | { ok: false; error: string };

/**
 * The table's lines: each column as wide as its longest cell, the header's included, plus two spaces; trailing
 * spaces trimmed. A description row starts at the `does` column.
 */
function table(rows: readonly (readonly string[])[], descriptions: readonly (string | undefined)[]): string[] {
  const widths = rows[0]!.map((_, c) => Math.max(...rows.map((r) => r[c]!.length)) + 2);
  const at = (c: number) => widths.slice(0, c).reduce((a, b) => a + b, 0);
  const out: string[] = [];
  rows.forEach((r, i) => {
    out.push(r.map((cell, c) => (c === r.length - 1 ? cell : cell.padEnd(widths[c]!))).join("").trimEnd());
    const d = descriptions[i];
    if (d) out.push(`${" ".repeat(at(2))}${d}`);
  });
  return out;
}

/** The header line: `story (12 goals), built-in`; a home file names itself, and a copy its built-in. */
function headerLine(name: string, goals: number, source: string, copyOf: string | undefined): string {
  if (source.startsWith("built-in ")) return `${name} (${goals} goals), built-in`;
  return `${name} (${goals} goals) from ${source}${copyOf !== undefined ? `, a copy of built-in ${copyOf}` : ""}`;
}

export function explainPolicy(result: LoadResult, name: string, opts: ExplainOptions = {}): ExplainResult {
  const p = getPolicy(result, name);
  if (!p) return { ok: false, error: `unknown policy ${name}` };
  if (p.refused || !p.graph) {
    const why = result.refusals.filter((r) => r.policy === name).map((r) => `  ${r.message}`);
    return { ok: false, error: [`${name} is refused:`, ...why].join("\n") };
  }
  const g = p.graph;

  const out: string[] = [];
  out.push(headerLine(g.policy, g.goals.length, p.source, p.copyOf));
  out.push("");

  const rows: string[][] = [[" #", "goal", "does", "requires", "redo-when", "notes"]];
  const descriptions: (string | undefined)[] = [undefined];
  g.goals.forEach((goal, i) => {
    const notes: string[] = [];
    if (goal.ifFails) notes.push(`if-fails ${goal.ifFails}`);
    if (goal.peopleLast) notes.push(`people last: after ${goal.peopleLast.join(", ")}`);
    if (!goal.ifFails && goal.kind === "wait" && p.limitsText.wait) notes.push(`wait ${p.limitsText.wait}`);
    if (goal.skills && goal.skills.length > 0) notes.push(`skills: ${goal.skills.join(", ")}`);
    rows.push([String(i + 1).padStart(2), goal.name, verbText(goal), goal.requires.join(", "), goal.redoWhen.join(", "), notes.join("; ")]);
    descriptions.push(goal.description);
  });
  out.push(...table(rows, descriptions));

  out.push("");
  const lim = p.limitsText;
  const limits = [
    lim.rework !== undefined ? `rework ${lim.rework}` : "",
    lim.time ? `time ${lim.time}` : "",
    lim.wait ? `wait ${lim.wait}` : "",
  ].filter((x) => x !== "");
  out.push(`done: ${g.done.join(", ")} · limits: ${limits.join(", ") || "none"}`);

  const wakes: string[] = [];
  for (const s of Object.keys(g.starts)) wakes.push(STARTS[s]?.wake ?? s);
  if (g.goals.some((x) => x.redoWhen.includes("$main"))) wakes.push(`base ${opts.base ?? "main"}`);
  if (g.goals.some((x) => x.make?.includes(MAKE_CODE))) wakes.push("branch story/<issue>");
  for (const x of g.goals) {
    const w = x.kind === "wait" ? WAITS[x.target]?.wake : undefined;
    if (w && !wakes.includes(w)) wakes.push(w);
  }
  out.push(`wakes: ${wakes.join(", ") || "none"}`);
  return { ok: true, text: out.join("\n") };
}
