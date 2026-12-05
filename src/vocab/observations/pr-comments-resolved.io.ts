/** pr-comments-resolved, IO half: the subject's PR comments not resolved, `{ open: [ids] }`, keyed by PR number. */

import type { Sensor } from "../context.io.ts";
import { prCommentsResolved } from "./pr-comments-resolved.ts";

export const prCommentsSensor: Sensor = (ctx) => {
  const pr = ctx.forge.forSubject(ctx.subject);
  if (!pr) return undefined;
  return { sensor: prCommentsResolved.sensor, key: String(pr.number), value: { open: pr.comments.filter((c) => !c.resolved).map((c) => c.id) } };
};
