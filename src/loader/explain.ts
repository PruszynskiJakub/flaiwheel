/** `policy explain` (SPEC §11): the flattened graph in graph order, as in GOLDENS scenario 15. Pure. */
import type { FlatGoal } from "../schema/index.ts";
import { OBSERVATIONS } from "../vocab/observations/index.ts";
import { STARTS } from "../vocab/starts/index.ts";
import type { PredicateInputs } from "../vocab/types.ts";
import { condText, evalCond, parsePinnedIf } from "./expr.ts";
import { impliedOf, makesOf, recordedAt } from "./keywords.ts";
import { getPolicy } from "./load.ts";
import type { LoadResult } from "./types.ts";

export interface ExplainOptions {
  /** Changed paths to decide `paths`/`only-paths`; absent: unknown. */
  paths?: string[];
  /** Issue labels to decide `labels`; absent: unknown. */
  labels?: string[];
  /** The home's base branch, for wakes. Default `main`. */
  base?: string;
}

export type ExplainResult = { ok: true; text: string } | { ok: false; error: string };

/** Column starts: #, goal, made by, on / needs, makes, source, notes (GOLDENS 15). */
const COLS = [0, 4, 24, 54, 94, 104, 135] as const;
/** on / needs wraps so that one space is left before the makes column. */
const ON_WIDTH = COLS[4] - COLS[3] - 1;

function mark(v: boolean | undefined): string {
  return v === true ? "✓" : v === false ? "✗" : "?";
}

/** Place cells at their columns; a cell that runs into the next column pushes it two spaces on. */
function layout(cells: readonly string[]): string {
  let out = "";
  cells.forEach((cell, i) => {
    if (cell === "") return;
    const start = COLS[i]!;
    if (out.length < start) out = out.padEnd(start);
    else if (out.length > 0) out += "  ";
    out += cell;
  });
  return out.trimEnd();
}

function wrap(text: string, width: number): string[] {
  const lines: string[] = [];
  let cur = "";
  for (const word of text.split(" ").filter((w) => w !== "")) {
    if (cur === "") cur = word;
    else if (cur.length + 1 + word.length <= width) cur += ` ${word}`;
    else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur !== "" || lines.length === 0) lines.push(cur);
  return lines;
}

/** `by coder: commits`, `by reviewer: findings`, `by writer: spec.md`, `door open-pr`. */
function madeBy(g: FlatGoal): string {
  if (g.keyword !== "by") return `${g.keyword} ${g.target}`;
  const what = [g.delivers?.commits ? "commits" : "", g.delivers?.findings ? "findings" : "", ...(g.delivers?.files ?? [])].filter((x) => x !== "");
  return `by ${g.target}: ${what.join(", ")}`;
}

function onNeedsText(g: FlatGoal, goals: readonly FlatGoal[], off: ReadonlySet<string>): string {
  const byName = new Map(goals.map((x) => [x.name, x]));
  const on = g.on.map((t) => {
    if (t === "base") return "base";
    const target = byName.get(t);
    const at = target ? recordedAt(g, target) : null;
    return at === "diff" || at === "tree" || at === "hash" ? `${t} (${at})` : t;
  });
  const needs = g.needs.filter((n) => !off.has(n));
  const parts: string[] = [];
  if (on.length > 0) parts.push(`on ${on.join(", ")}`);
  if (needs.length > 0) parts.push(`needs ${needs.join(", ")}`);
  let text = parts.join(", ");
  const implied = impliedOf(g);
  if (implied.length > 0) {
    const code = goals.find((x) => makesOf(x) === "code")?.name ?? "code";
    text += `${text ? "; " : ""}implied: ${implied.map((v) => `${code} (${v})`).join(", ")}`;
  }
  return text;
}

export function explainPolicy(result: LoadResult, name: string, opts: ExplainOptions = {}): ExplainResult {
  const p = getPolicy(result, name);
  if (!p) return { ok: false, error: `unknown policy ${name}` };
  if (p.refused || !p.graph) {
    const why = result.refusals.filter((r) => r.policy === name).map((r) => `  ${r.message}`);
    return { ok: false, error: [`${name} is refused:`, ...why].join("\n") };
  }
  const g = p.graph;
  const inputs: PredicateInputs = { policy: g.policy, extends: g.extends };
  if (opts.paths) inputs.paths = opts.paths;
  if (opts.labels) inputs.labels = opts.labels;

  const ifState = new Map<string, { conds: ReturnType<typeof parsePinnedIf>; values: (boolean | undefined)[] }>();
  const off = new Set<string>();
  for (const goal of g.goals) {
    if (!goal.if) continue;
    const conds = parsePinnedIf(goal.if);
    const values = conds.map((c) => evalCond(c, inputs));
    ifState.set(goal.name, { conds, values });
    if (values.includes(false)) off.add(goal.name);
  }

  const out: string[] = [];
  const sources = [...g.sources].reverse();
  out.push(`${g.policy} (${g.goals.length} goals) from ${sources.join(", extends ")}`);
  out.push("");
  out.push(layout([" #", "goal", "made by", "on / needs", "makes", "source", "notes"]));

  g.goals.forEach((goal, i) => {
    const notes: string[] = [];
    const st = ifState.get(goal.name);
    if (st) {
      const shown = st.conds.map((c, k) => `${condText(c)} ${mark(st.values[k])}`).join(", ");
      notes.push(off.has(goal.name) ? `off (${shown})` : `if ${shown}`);
    }
    if (goal.rework) notes.push(`rework ${goal.rework}`);
    if (goal.peopleLast) notes.push(`people last: after ${goal.peopleLast.join(", ")}`);
    if (!goal.rework && goal.keyword === "observe" && p.limitsText.wait) notes.push(`wait ${p.limitsText.wait}`);
    if (goal.skills && goal.skills.length > 0) notes.push(`skills: ${goal.skills.join(", ")}`);

    const lines = wrap(onNeedsText(goal, g.goals, off), ON_WIDTH);
    out.push(layout([String(i + 1).padStart(2), goal.name, madeBy(goal), lines[0]!, makesOf(goal) ?? "?", goal.source, notes.join("; ")]));
    for (const more of lines.slice(1)) out.push(layout(["", "", "", more]));
  });

  out.push("");
  const lim = p.limitsText;
  const limits = [
    lim.rework !== undefined ? `rework ${lim.rework}` : "",
    lim.time ? `time ${lim.time}` : "",
    lim.wait ? `wait ${lim.wait}` : "",
  ].filter((x) => x !== "");
  out.push(`done: ${g.done.join(", ")} · limits: ${limits.join(", ") || "none"}`);

  const wakes: string[] = [];
  if (g.starts) for (const s of Object.keys(g.starts)) wakes.push(STARTS[s]?.wake ?? s);
  if (g.goals.some((x) => x.on.includes("base"))) wakes.push(`base ${opts.base ?? "main"}`);
  if (g.goals.some((x) => makesOf(x) === "code")) wakes.push("branch story/<issue>");
  for (const x of g.goals) {
    const w = x.keyword === "observe" ? OBSERVATIONS[x.target]?.wake : undefined;
    if (w && !wakes.includes(w)) wakes.push(w);
  }
  out.push(`wakes: ${wakes.join(", ") || "none"}`);
  return { ok: true, text: out.join("\n") };
}
