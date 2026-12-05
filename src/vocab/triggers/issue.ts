import { z } from "zod";
import type { TriggerIssue, MatchReason, TriggerModule } from "../types.ts";

/**
 * `starts: { issue: { labels, assignee, unlabelled } }` (SPEC §4.3). `assignee: owner` means the repo owner.
 * `except: [<label>…]` (fan-out experiment): an issue carrying one of them doesn't match, so two starts whose labels
 * can meet on one issue stop overlapping (epic leaves a hotfix-labelled issue to hotfix).
 */
const Params = z
  .strictObject({
    labels: z.array(z.string().min(1)).min(1).optional(),
    except: z.array(z.string().min(1)).min(1).optional(),
    assignee: z.string().min(1).optional(),
    unlabelled: z.literal(true).optional(),
  })
  .refine((p) => !(p.unlabelled && p.labels), { message: "unlabelled and labels can't both be set" });
type Params = z.infer<typeof Params>;

function assigneeOf(p: Params, owner: string): string | undefined {
  return p.assignee === "owner" ? owner : p.assignee;
}

export const issue: TriggerModule = {
  name: "issue",
  params: Params as z.ZodType<Record<string, unknown>>,
  wake: "tracker issue",
  subjectId: (i: TriggerIssue) => `issue-${i.number}`,
  base: (_params, _relation, config) => config.base,
  matches(params, i, owner): MatchReason {
    const p = params as Params;
    if (p.unlabelled && i.labels.length > 0) return { matched: false, reason: `has labels (${i.labels.join(", ")})` };
    const excluded = (p.except ?? []).filter((l) => i.labels.includes(l));
    if (excluded.length > 0) return { matched: false, reason: `has label ${excluded.join(", ")}` };
    const missing = (p.labels ?? []).filter((l) => !i.labels.includes(l));
    if (missing.length > 0) return { matched: false, reason: `missing label ${missing.join(", ")}` };
    const expected = assigneeOf(p, owner);
    if (expected !== undefined && i.assignee !== expected) {
      return { matched: false, reason: `assignee is ${i.assignee ?? "nobody"}, not ${expected}` };
    }
    return { matched: true, reason: issue.describe(params) };
  },
  specificity: (params) => ((params as Params).labels ?? []).length,
  overlaps(a, b) {
    const pa = a as Params;
    const pb = b as Params;
    if ((pa.unlabelled && pb.labels) || (pb.unlabelled && pa.labels)) return false;
    // one requires a label the other excludes: no issue matches both
    if ((pa.except ?? []).some((l) => (pb.labels ?? []).includes(l)) || (pb.except ?? []).some((l) => (pa.labels ?? []).includes(l))) return false;
    if (pa.assignee !== undefined && pb.assignee !== undefined && pa.assignee !== pb.assignee) {
      // `owner` is one login at match time; two different literals never meet
      if (pa.assignee !== "owner" && pb.assignee !== "owner") return false;
    }
    return true;
  },
  describe(params) {
    const p = params as Params;
    const parts: string[] = [];
    if (p.unlabelled) parts.push("unlabelled");
    if (p.labels) parts.push(`labels ${p.labels.join(", ")}`);
    if (p.except) parts.push(`except ${p.except.join(", ")}`);
    if (p.assignee) parts.push(`assignee ${p.assignee}`);
    return parts.length > 0 ? parts.join(", ") : "any issue";
  },
};
