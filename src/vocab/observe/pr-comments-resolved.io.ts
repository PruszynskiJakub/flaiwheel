/** pr-comments-resolved, IO half: the issue's PR comments not resolved, `{ open: [ids] }`, keyed by PR number. */
import type { WorldReader } from "../context.io.ts";
import { prCommentsResolved } from "./pr-comments-resolved.ts";

export const readPrComments: WorldReader = (ctx) => {
  const pr = ctx.forge.forIssue(ctx.issue);
  if (!pr) return undefined;
  return { name: prCommentsResolved.watch, key: String(pr.number), value: { open: pr.comments.filter((c) => !c.resolved).map((c) => c.id) } };
};
