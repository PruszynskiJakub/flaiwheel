/**
 * `policy check` (SPEC §11): the load checks of §4.2 as a report. Pure. `extra` carries the warnings the IO side
 * computes (a home copy whose built-in changed since, with its diff).
 */
import { STARTS } from "../vocab/starts/index.ts";
import type { LoadResult, Warning } from "./types.ts";

export function renderCheck(result: LoadResult, extra: readonly Warning[] = []): string {
  const warnings = [...result.warnings, ...extra];
  const out: string[] = [];
  const n = result.policies.length;
  out.push(
    `policy check: ${n} polic${n === 1 ? "y" : "ies"}, ${result.refusals.length} refusal${result.refusals.length === 1 ? "" : "s"}, ${warnings.length} warning${warnings.length === 1 ? "" : "s"}`,
  );
  out.push("");
  const w = Math.max(0, ...result.policies.map((p) => p.name.length)) + 2;
  for (const p of result.policies) {
    const parts: string[] = [];
    if (p.refused) parts.push("refused");
    if (p.graph) {
      parts.push(`${p.graph.goals.length} goals`);
      const [t, params] = Object.entries(p.graph.starts)[0]! as [string, Record<string, unknown>];
      parts.push(`starts ${t} (${STARTS[t]?.describe(params) ?? "?"})`);
    }
    out.push(`  ${p.name.padEnd(w)}${parts.join(" · ")}  (${p.source})`);
  }
  if (result.refusals.length > 0) {
    out.push("", "refused:");
    for (const r of result.refusals) out.push(`  [${r.code}] ${r.message}`);
  }
  if (warnings.length > 0) {
    out.push("", "warnings:");
    for (const r of warnings) {
      out.push(`  [${r.code}] ${r.message}`);
      for (const d of r.detail ?? []) out.push(`    ${d}`.trimEnd());
    }
  }
  out.push("", result.ok ? "ok" : "refused: fix the files above");
  return out.join("\n");
}
