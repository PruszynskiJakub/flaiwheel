/** `policy explain` (SPEC §11): the flattened graph in graph order, as in GOLDENS scenario 15. Pure. */
import type { FlatGoal } from "../schema/index.ts";
import { OBSERVATIONS } from "../vocab/observations/index.ts";
import { TRIGGERS } from "../vocab/triggers/index.ts";
import type { PredicateInputs } from "../vocab/types.ts";
import { condText, evalCond, parsePinnedIf } from "./expr.ts";
import { getPolicy } from "./load.ts";
import { producerRules, producerText } from "./producers.ts";
import { skillsOf } from "./skills.ts";
import { defaultSkillOf } from "../vocab/capabilities/params.ts";
import type { LoadResult } from "./types.ts";

export interface ExplainOptions {
  /** Changed paths to decide `paths`/`only-paths`; absent: unknown. */
  paths?: string[];
  /** Issue labels to decide `labels`; absent: unknown. */
  labels?: string[];
  /** The repo's base branch, for wakes. Default `main`. */
  base?: string;
}

export type ExplainResult = { ok: true; text: string } | { ok: false; error: string };

/** Column starts: #, goal, producer, on / needs, makes, source, notes. */
const COLS = [0, 4, 24, 54, 87, 98, 113] as const;
const ON_WIDTH = COLS[4] - COLS[3];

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

function onNeedsText(g: FlatGoal, byName: ReadonlyMap<string, FlatGoal>, off: ReadonlySet<string>): string {
  const rules = producerRules(g.producer);
  const on = g.on.map((t) => {
    if (t === "base") return "base";
    const target = byName.get(t);
    const tr = target ? producerRules(target.producer) : null;
    const view = tr && rules ? rules.reads[tr.product] : undefined;
    return view === "diff" || view === "tree" || view === "hash" ? `${t} (${view})` : t;
  });
  const needs = g.needs.filter((n) => !off.has(n));
  const parts: string[] = [];
  if (on.length > 0) parts.push(`on ${on.join(", ")}`);
  if (needs.length > 0) parts.push(`needs ${needs.join(", ")}`);
  let text = parts.join(", ");
  if (rules?.implied && rules.implied.length > 0) text += `${text ? "; " : ""}implied: ${rules.implied.join(", ")}`;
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
  const inputs: PredicateInputs = { policy: g.policy, extends: g.extends ?? [] };
  if (opts.paths) inputs.paths = opts.paths;
  if (opts.labels) inputs.labels = opts.labels;

  const byName = new Map(g.goals.map((x) => [x.name, x]));
  const ifState = new Map<string, { conds: ReturnType<typeof parsePinnedIf>; values: (boolean | undefined)[] }>();
  const off = new Set<string>();
  for (const goal of g.goals) {
    if (!goal.if) continue;
    const conds = parsePinnedIf(goal.if);
    const values = conds.map((c) => evalCond(c, inputs));
    ifState.set(goal.name, { conds, values });
    if (values.includes(false)) off.add(goal.name);
  }

  const applied = p.overlays.filter((o) => o.state === "applied");
  const out: string[] = [];
  out.push(`${g.policy} (${g.goals.length} goals) from ${[...g.sources, ...applied.map((o) => o.header)].join(", ")}`);
  out.push("");
  out.push(layout([" #", "goal", "producer", "on / needs", "makes", "source", ""]));

  g.goals.forEach((goal, i) => {
    const rules = producerRules(goal.producer);
    const notes: string[] = [];
    const st = ifState.get(goal.name);
    if (st) {
      const shown = st.conds.map((c, k) => `${condText(c)} ${mark(st.values[k])}`).join(", ");
      if (off.has(goal.name)) notes.push(`off (${shown})`);
      else if (st.values.includes(undefined)) notes.push(`if ${shown}`);
    }
    const more: string[] = [];
    if (goal.rework) more.push(`rework ${goal.rework}`);
    if (goal.peopleLast) more.push(`people last: after ${goal.peopleLast.join(", ")}`);
    // an observation that waits on flaiwheel's own subjects has no wait limit (fanout-goals §4.6)
    const ownSubjects = goal.producer.kind === "observe" && OBSERVATIONS[goal.producer.name]?.waitsOnSubjects === true;
    if (!goal.rework && goal.producer.kind === "observe" && !ownSubjects && p.limitsText.wait) more.push(`wait ${p.limitsText.wait}`);
    if (more.length > 0) notes.push(more.join(", "));
    // a by: goal's skills, only where they differ from its capability's default (SPEC §11)
    if (goal.producer.kind === "by") {
      const skills = skillsOf(goal);
      if (skills.length !== 1 || skills[0] !== defaultSkillOf(goal.producer.name)) notes.push(`skills: ${skills.join(", ")}`);
    }

    const lines = wrap(onNeedsText(goal, byName, off), ON_WIDTH);
    out.push(
      layout([
        String(i + 1).padStart(2),
        goal.name,
        producerText(goal.producer),
        lines[0]!,
        rules?.product ?? "?",
        goal.source.join(" + "),
        notes.join("; "),
      ]),
    );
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
  if (g.starts) for (const t of Object.keys(g.starts)) wakes.push(TRIGGERS[t]?.wake ?? t);
  if (g.goals.some((x) => x.on.includes("base"))) wakes.push(`base ${opts.base ?? "main"}`);
  if (g.goals.some((x) => producerRules(x.producer)?.product === "code")) wakes.push("branch story/<subject>");
  for (const x of g.goals) {
    const w = x.producer.kind === "observe" ? OBSERVATIONS[x.producer.name]?.wake : undefined;
    if (w && !wakes.includes(w)) wakes.push(w);
  }
  out.push(`wakes: ${wakes.join(", ") || "none"}`);

  const ov = p.overlays.map((o) => {
    if (o.state === "skipped") return `${o.label} skipped (missing hook ${o.missing.join(", ")})`;
    if (o.state === "off") {
      const why = o.decided.filter((d) => !d.value).map((d) => `${d.text} ✗`);
      return `${o.label} off (${why.join(", ") || "its if doesn't parse"})`;
    }
    if (o.dynamicIf.length === 0) return `${o.label} applied`;
    const conds = parsePinnedIf(o.dynamicIf);
    return `${o.label} applied (${conds.map((c) => `${condText(c)} ${mark(evalCond(c, inputs))}`).join(", ")})`;
  });
  out.push(`overlays: ${ov.join("; ") || "none"}`);
  return { ok: true, text: out.join("\n") };
}
