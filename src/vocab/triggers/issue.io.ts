/**
 * The issue trigger, IO half: what the tracker holds. `listIssues` feeds intake (SPEC §12 observe: a malformed
 * issue is skipped and listed, never fatal); `issueSensor` is the `issue` sensor the kernel reads
 * (value `{ labels, assignee }`, key the issue number).
 */
import { tracker, issueNumber, type RepoContext } from "../../runtime/context.ts";
import type { Sensor } from "../../runtime/effects.ts";
import type { TriggerIssue } from "../types.ts";

export type IssueListing = { ok: true; issue: TriggerIssue & { body: string } } | { ok: false; number: number; file: string; error: string };

export function listIssues(ctx: RepoContext): IssueListing[] {
  return tracker(ctx)
    .list()
    .map((r) =>
      r.ok
        ? { ok: true as const, issue: { number: r.issue.number, title: r.issue.title, body: r.issue.body, labels: r.issue.labels, assignee: r.issue.assignee } }
        : r,
    );
}

export const issueSensor: Sensor = (ctx) => {
  const n = issueNumber(ctx.subject);
  const r = tracker(ctx).read(n);
  if (!r?.ok) return undefined;
  return { sensor: "issue", key: String(n), value: { labels: r.issue.labels, assignee: r.issue.assignee } };
};
