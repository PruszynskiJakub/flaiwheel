/**
 * The `issue` starts entry, IO half: what the tracker holds. `listIssues` feeds intake (SPEC §12 observe: a
 * malformed issue is skipped and listed, never fatal); `readIssue` reads the issue the kernel's `if:` conditions
 * read (value `{ labels, assignee }`, key the issue number), written as `observed issue`.
 */
import { issueNumberOf, type RepoContext, type WorldReader } from "../context.io.ts";
import type { StartsIssue } from "../types.ts";

export type IssueListing = { ok: true; issue: StartsIssue & { body: string } } | { ok: false; number: number; file: string; error: string };

export function listIssues(ctx: RepoContext): IssueListing[] {
  return ctx.tracker
    .list()
    .map((r) =>
      r.ok
        ? { ok: true as const, issue: { number: r.issue.number, title: r.issue.title, body: r.issue.body, labels: r.issue.labels, assignee: r.issue.assignee } }
        : r,
    );
}

export const readIssue: WorldReader = (ctx) => {
  const n = issueNumberOf(ctx);
  const r = ctx.tracker.read(n);
  if (!r?.ok) return undefined;
  return { name: "issue", key: String(n), value: { labels: r.issue.labels, assignee: r.issue.assignee } };
};
