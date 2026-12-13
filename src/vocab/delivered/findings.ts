/**
 * `make: $findings` (SPEC §5, §7.4, §10.1): the run delivers `findings.json`, what it raised and resolved at its diff:
 * `{ "raised": [{ "title", "blocking" }], "resolved": ["<fid>"] }`. `end ok` checks that each resolved id is open and
 * each title is one line, then turns the file into `finding.raised` (numbered `F<n>` by flaiwheel) and
 * `finding.resolved`, both at the run's diff. Evidence: a decision, ok iff no blocking finding is open after it. Pure.
 */
import { z } from "zod";
import type { DeliveredModule, DeliveredProblem, EvidenceRule } from "../types.ts";
import { failedSummary } from "./code.ts";

export const FINDINGS_FILE = "findings.json";

/** The shape as SPEC §5's table writes it: what a refusal names. */
export const FINDINGS_SHAPE = '{ "raised": [{ "title", "blocking" }], "resolved": ["<fid>"] }';

/** The shape as the brief's Outputs line shows it (SPEC §10.2's example). */
export const FINDINGS_EXAMPLE = '{"raised": [{"title": "<one line>", "blocking": true}], "resolved": ["F1"]}';

/** `findings.json`. Titles are checked for being one line apart from the shape, so the refusal can say so. */
export const FindingsJson = z.strictObject({
  raised: z.array(z.strictObject({ title: z.string().min(1), blocking: z.boolean() })),
  resolved: z.array(z.string().min(1)),
});
export type FindingsJson = z.infer<typeof FindingsJson>;

/** The finding entries `end ok` writes from a valid file, before `run.ended` (SPEC §6). */
export type FindingEntry =
  | { kind: "finding.raised"; data: { fid: string; blocking: boolean; title: string; diff: string } }
  | { kind: "finding.resolved"; data: { fid: string; diff: string } };

const problem = (p: string): DeliveredProblem => ({ file: FINDINGS_FILE, problem: p, expected: FINDINGS_SHAPE });

/** The file read and checked: its value, or every problem `end ok` refuses (SPEC §10.1). */
export function parseFindings(
  bytes: Uint8Array | undefined,
  openFids: ReadonlySet<string>,
): { ok: true; value: FindingsJson } | { ok: false; problems: DeliveredProblem[] } {
  if (bytes === undefined) return { ok: false, problems: [problem("is missing")] };
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return { ok: false, problems: [problem("is not valid JSON")] };
  }
  const r = FindingsJson.safeParse(raw);
  if (!r.success) return { ok: false, problems: [problem("does not match the shape")] };
  const problems: DeliveredProblem[] = [];
  if (r.data.raised.some((f) => /[\r\n]/.test(f.title))) problems.push(problem("has a title on more than one line"));
  for (const fid of new Set(r.data.resolved)) if (!openFids.has(fid)) problems.push(problem(`resolves ${fid}, which is not open`));
  return problems.length > 0 ? { ok: false, problems } : { ok: true, value: r.data };
}

/** The number after the highest `F<n>` among `fids` (the issue's raised findings): the next one flaiwheel gives. */
export function nextFid(fids: Iterable<string>): number {
  let max = 0;
  for (const f of fids) {
    const m = /^F([1-9][0-9]*)$/.exec(f);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max + 1;
}

/**
 * The entries a valid file becomes, raised first (numbered from `nextFid` in file order), then resolved (each id
 * once), all at `diff`, the run's diff (`run.started.versions` of its code). `open`: the issue's open findings; a
 * resolved id not among them was refused by the check already, and is left out here.
 */
export function findingsEntries(parsed: FindingsJson, ctx: { nextFid: number; diff: string; open: ReadonlySet<string> }): FindingEntry[] {
  const out: FindingEntry[] = [];
  parsed.raised.forEach((f, i) => {
    out.push({ kind: "finding.raised", data: { fid: `F${ctx.nextFid + i}`, blocking: f.blocking, title: f.title, diff: ctx.diff } });
  });
  for (const fid of new Set(parsed.resolved)) if (ctx.open.has(fid)) out.push({ kind: "finding.resolved", data: { fid, diff: ctx.diff } });
  return out;
}

/** SPEC §7.4: ok iff no blocking finding is open after the run; the detail lists them, at the diff it read. */
export function findingsEvidence(openBlocking: readonly string[], diff?: string): EvidenceRule {
  return { ok: openBlocking.length === 0, version: {}, detail: { open: [...openBlocking], ...(diff !== undefined ? { diff } : {}) } };
}

/** The open blocking findings a findings goal's evidence lists; none if it lists none. */
export function openOf(detail: Readonly<Record<string, unknown>> | undefined): string[] {
  return Array.isArray(detail?.open) ? (detail.open as string[]) : [];
}

export const findings: DeliveredModule = {
  key: "$findings",
  makes: "decision",
  // SPEC §5: a findings goal is redone on the change: exactly $change
  redoWhen: { tokens: ["$change"], goals: [], exact: true, default: ["$change"], allowed: "$change" },
  files: () => [FINDINGS_FILE],
  outputLines: () => [
    `- ${FINDINGS_FILE}: what you raised and resolved at this diff: ${FINDINGS_EXAMPLE}; lists may be empty. You pass if no blocking finding is open after it.`,
  ],
  howToEnd: () => `When ${FINDINGS_FILE} is written: \`flaiwheel end ok --note '<what you checked>'\`.`,
  check: (_goal, bytes, ctx) => {
    const r = parseFindings(bytes[FINDINGS_FILE], ctx.openFids);
    return r.ok ? [] : r.problems;
  },
  evidenceText(ev) {
    const open = openOf(ev.detail);
    const diff = typeof ev.detail.diff === "string" ? `diff ${ev.detail.diff}, ` : "";
    if (open.length === 0) return ev.ok ? `${diff}0 open findings` : failedSummary(ev);
    return `${diff}${open.length} open blocking finding${open.length === 1 ? "" : "s"}: ${open.join(", ")}`;
  },
  yourPart: () => `write ${FINDINGS_FILE} (what you raised and resolved) to $FLAIWHEEL_OUT, then \`flaiwheel end ok\``,
};
