/** `policy match` (SPEC §4.2 precedence): which policy's `starts` wins for an issue, and why. Pure. */
import type { TriggerIssue } from "../vocab/types.ts";
import { TRIGGERS } from "../vocab/triggers/index.ts";
import type { LoadResult } from "./types.ts";

export interface MatchLine {
  policy: string;
  matched: boolean;
  reason: string;
  specificity: number;
}

export interface MatchResult {
  /** The winning policy, or null when none matches or the top ones tie. */
  winner: string | null;
  lines: MatchLine[];
  /** Set when two or more policies match with the same top specificity. */
  tie?: string[];
}

export function matchPolicy(result: LoadResult, issue: TriggerIssue, owner: string): MatchResult {
  const lines: MatchLine[] = [];
  for (const p of result.policies) {
    if (p.base || p.refused || !p.graph?.starts) continue;
    const [tname, params] = Object.entries(p.graph.starts)[0]! as [string, Record<string, unknown>];
    const t = TRIGGERS[tname];
    if (!t) continue;
    const m = t.matches(params, issue, owner);
    lines.push({ policy: p.name, matched: m.matched, reason: m.reason, specificity: t.specificity(params) });
  }
  const hits = lines.filter((l) => l.matched).sort((a, b) => b.specificity - a.specificity);
  if (hits.length === 0) return { winner: null, lines };
  const top = hits.filter((h) => h.specificity === hits[0]!.specificity);
  if (top.length > 1) return { winner: null, lines, tie: top.map((t) => t.policy) };
  return { winner: hits[0]!.policy, lines };
}

export function renderMatch(r: MatchResult, issue: TriggerIssue): string {
  const labels = issue.labels.length > 0 ? `labels ${issue.labels.join(", ")}` : "no labels";
  const out = [`issue #${issue.number} "${issue.title}" (${labels}, assignee ${issue.assignee ?? "nobody"})`, ""];
  const w = Math.max(0, ...r.lines.map((l) => l.policy.length)) + 2;
  for (const l of r.lines) {
    const spec = l.matched ? ` (specificity ${l.specificity})` : "";
    out.push(`  ${l.policy.padEnd(w)}${l.matched ? "✓" : "✗"} ${l.reason}${spec}`);
  }
  out.push("");
  if (r.tie) out.push(`no winner: ${r.tie.join(" and ")} tie (a load error)`);
  else if (r.winner === null) out.push("no policy matches: the issue is ignored");
  else {
    const others = r.lines.filter((l) => l.matched && l.policy !== r.winner);
    out.push(`-> ${r.winner}${others.length > 0 ? ` (most specific; beats ${others.map((o) => o.policy).join(", ")})` : ""}`);
  }
  return out.join("\n");
}
