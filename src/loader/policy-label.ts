/**
 * Which policy a visible issue runs: its one policy label, when it is assigned to the owner and the label names a
 * policy; else it is idle, with why. `policy match` prints it. Pure.
 */
import { POLICY_LABEL_PREFIX, VISIBLE_LABEL } from "../schema/index.ts";
import type { LoadResult } from "./types.ts";

/** What the policy label lookup reads of a tracker issue. */
export interface ListedIssue {
  number: number;
  title: string;
  labels: string[];
  assignee: string | null;
}

/** `fix`: a policy label mistake the owner puts right, as the waiting list names it. */
export type PolicyOrIdle = { runs: string } | { idle: string; fix?: string };

/** The issue's policy labels, in the order the tracker gives its labels. */
export function policyLabels(labels: readonly string[]): string[] {
  return labels.filter((l) => l.startsWith(POLICY_LABEL_PREFIX));
}

/** `policies`: the names of the policies loaded with a graph. */
export function policyFromLabels(issue: Pick<ListedIssue, "labels" | "assignee">, owner: string, policies: readonly string[]): PolicyOrIdle {
  if (issue.assignee !== owner) return { idle: `not assigned to ${owner}` };
  const labels = policyLabels(issue.labels);
  if (labels.length === 0) return { idle: "no policy label" };
  if (labels.length > 1) return { idle: `two policy labels: ${labels.join(", ")}`, fix: "two policy labels: keep one" };
  const name = labels[0]!.slice(POLICY_LABEL_PREFIX.length);
  if (!policies.includes(name)) return { idle: `${labels[0]}: no such policy`, fix: `${labels[0]} is no policy: ${[...policies].sort().join(", ")}` };
  return { runs: name };
}

/** The policies a policy label may name: those loaded with a graph. */
export function runnablePolicies(result: LoadResult): string[] {
  return result.policies.filter((p) => !p.refused && p.graph).map((p) => p.name);
}

export function policyOf(result: LoadResult, issue: ListedIssue, owner: string): PolicyOrIdle {
  return policyFromLabels(issue, owner, runnablePolicies(result));
}

export function renderPolicyOf(r: PolicyOrIdle, issue: ListedIssue): string {
  const labels = issue.labels.length > 0 ? `labels ${issue.labels.join(", ")}` : "no labels";
  const head = `issue #${issue.number} "${issue.title}" (${labels}, assignee ${issue.assignee ?? "nobody"})`;
  const verdict = !issue.labels.includes(VISIBLE_LABEL)
    ? `not visible: no ${VISIBLE_LABEL} label`
    : "runs" in r
      ? `-> ${r.runs}`
      : `idle (${r.idle})`;
  return [head, "", verdict].join("\n");
}
