/** pr-comments-resolved, IO half: the subject's PR comments not resolved, `{ open: [ids] }`, keyed by PR number. */
import { forge } from "../../runtime/context.ts";
import type { Sensor } from "../../runtime/effects.ts";
import { prCommentsResolved } from "./pr-comments-resolved.ts";

export const prCommentsSensor: Sensor = (ctx) => {
  const pr = forge(ctx).forSubject(ctx.subject);
  if (!pr) return undefined;
  return { sensor: prCommentsResolved.sensor, key: String(pr.number), value: { open: pr.comments.filter((c) => !c.resolved).map((c) => c.id) } };
};
