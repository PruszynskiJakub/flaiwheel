/** `policy check` (SPEC §11): the load checks of §4.2 as a report. Pure. */
import { TRIGGERS } from "../vocab/triggers/index.ts";
import type { LoadResult } from "./types.ts";

export function renderCheck(result: LoadResult): string {
  const out: string[] = [];
  const n = result.policies.length;
  out.push(
    `policy check: ${n} polic${n === 1 ? "y" : "ies"}, ${result.refusals.length} refusal${result.refusals.length === 1 ? "" : "s"}, ${result.warnings.length} warning${result.warnings.length === 1 ? "" : "s"}`,
  );
  out.push("");
  const w = Math.max(0, ...result.policies.map((p) => p.name.length)) + 2;
  for (const p of result.policies) {
    const parts: string[] = [];
    if (p.refused) parts.push("refused");
    if (p.graph) parts.push(`${p.graph.goals.length} goals`);
    if (p.base) parts.push("base");
    else if (p.graph?.starts) {
      const [t, params] = Object.entries(p.graph.starts)[0]! as [string, Record<string, unknown>];
      parts.push(`starts ${t} (${TRIGGERS[t]?.describe(params) ?? "?"})`);
    }
    const applied = p.overlays.filter((o) => o.state === "applied").map((o) => o.label);
    parts.push(`overlays: ${applied.join(", ") || "none"}`);
    out.push(`  ${p.name.padEnd(w)}${parts.join(" · ")}  (${p.file})`);
  }
  if (result.refusals.length > 0) {
    out.push("", "refused:");
    for (const r of result.refusals) out.push(`  [${r.code}] ${r.message}`);
  }
  if (result.warnings.length > 0) {
    out.push("", "warnings:");
    for (const r of result.warnings) out.push(`  [${r.code}] ${r.message}`);
  }
  out.push("", result.ok ? "ok" : "refused: fix the files above");
  return out.join("\n");
}
