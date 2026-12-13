/**
 * `starts: { issue: { labels, assignee, unlabelled } }` (SPEC §4.1, §4.3, §5): which tracker issues start a policy.
 * `assignee: $owner` means the repo owner; any other value is a login, except another `$` word or a bare `owner` (the old
 * syntax), both refused. `unlabelled: true` matches an issue with no labels. The issue id is
 * `issue-<n>`; it watches the tracker issue. Specificity is the number of labels (SPEC §4.2: more labels beats fewer).
 */
import { z } from "zod";
import { OWNER } from "../../schema/index.ts";
import type { MatchReason, StartsIssue, StartsModule } from "../types.ts";

const Params = z
  .strictObject({
    labels: z.array(z.string().min(1)).min(1).optional(),
    assignee: z
      .string()
      .min(1)
      .refine((a) => !a.startsWith("$") || a === OWNER, { message: "assignee takes $owner or a login; no other $ word" })
      .refine((a) => a !== "owner", { message: "assignee: owner is the old syntax; write $owner for the repo owner" })
      .optional(),
    unlabelled: z.literal(true).optional(),
  })
  .refine((p) => !(p.unlabelled && p.labels), { message: "unlabelled and labels can't both be set" });
type Params = z.infer<typeof Params>;

function assigneeOf(p: Params, owner: string): string | undefined {
  return p.assignee === OWNER ? owner : p.assignee;
}

function explainMatch(params: Record<string, unknown>, i: StartsIssue, owner: string): MatchReason {
  const p = params as Params;
  if (p.unlabelled && i.labels.length > 0) return { matched: false, reason: `has labels (${i.labels.join(", ")})` };
  const missing = (p.labels ?? []).filter((l) => !i.labels.includes(l));
  if (missing.length > 0) return { matched: false, reason: `missing label${missing.length > 1 ? "s" : ""} ${missing.join(", ")}` };
  const expected = assigneeOf(p, owner);
  if (expected !== undefined && i.assignee !== expected) {
    return { matched: false, reason: `assignee is ${i.assignee ?? "nobody"}, not ${expected}` };
  }
  return { matched: true, reason: describe(params) };
}

function describe(params: Record<string, unknown>): string {
  const p = params as Params;
  const parts: string[] = [];
  if (p.unlabelled) parts.push("unlabelled");
  if (p.labels) parts.push(`labels ${p.labels.join(", ")}`);
  if (p.assignee) parts.push(`assignee ${p.assignee}`);
  return parts.length > 0 ? parts.join(", ") : "any issue";
}

export const issue: StartsModule = {
  name: "issue",
  params: Params as z.ZodType<Record<string, unknown>>,
  wake: "tracker issue",
  issueId: (i) => `issue-${i.number}`,
  matches: (params, i, owner) => explainMatch(params, i, owner).matched,
  explainMatch,
  specificity: (params) => ((params as Params).labels ?? []).length,
  overlaps(a, b) {
    const pa = a as Params;
    const pb = b as Params;
    if ((pa.unlabelled && pb.labels) || (pb.unlabelled && pa.labels)) return false;
    if (pa.assignee !== undefined && pb.assignee !== undefined && pa.assignee !== pb.assignee) {
      // `$owner` is one login at match time; two different literals never meet
      if (pa.assignee !== OWNER && pb.assignee !== OWNER) return false;
    }
    return true;
  },
  overlapExample(a, b) {
    const pa = a as Params;
    const pb = b as Params;
    const labels = [...new Set([...(pa.labels ?? []), ...(pb.labels ?? [])])];
    // a literal login is the one both meet at; else `$owner`, or nobody named
    const assignee = [pa.assignee, pb.assignee].find((x) => x !== undefined && x !== OWNER) ?? pa.assignee ?? pb.assignee;
    const who = assignee ? ` assigned to ${assignee}` : "";
    if (labels.length > 0) return `an issue labelled ${labels.join(", ")}${who}`;
    return pa.unlabelled || pb.unlabelled ? `an unlabelled issue${who}` : `any issue${who}`;
  },
  describe,
};
