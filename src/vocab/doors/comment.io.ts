/**
 * comment, IO half (SPEC §8): post the text of the goal it is `on:` (`comment.md`, a delivered file) as one comment
 * on the issue, as flaiwheel. Replay finds a comment on the issue with that text. Receipt: `1 comment`.
 */
import { deliveredTextOn, issueNumberOf, type DoorEffect, type DoorRequest, type DoorResult, type IssueContext } from "../context.io.ts";
import { COMMENT_AUTHOR } from "./comment.ts";

function posted(req: DoorRequest, issue: number): DoorResult {
  return { ok: true, result: { summary: "1 comment", issue }, versions: req.versions };
}

/** The text to post, exactly as the delivered file holds it; undefined when there is none or it is blank. */
function textOf(ctx: IssueContext, req: DoorRequest): string | undefined {
  const t = deliveredTextOn(ctx, req.goal, req.versions)?.text;
  return t !== undefined && t.trim() !== "" ? t : undefined;
}

export const commentEffect: DoorEffect = {
  async lookup(ctx, req) {
    const text = textOf(ctx, req);
    if (text === undefined) return undefined;
    const n = issueNumberOf(ctx);
    const r = ctx.tracker.read(n);
    // trailing whitespace aside: a tracker may trim what it stores (GitHub)
    const want = text.trimEnd();
    if (!r?.ok || !r.issue.comments.some((c) => c.text.trimEnd() === want)) return undefined;
    return posted(req, n);
  },
  async effect(ctx, req) {
    const text = textOf(ctx, req);
    if (text === undefined) return { ok: false, result: { error: `no delivered text to post for ${req.goal}` }, versions: req.versions };
    const n = issueNumberOf(ctx);
    ctx.tracker.comment(n, text, COMMENT_AUTHOR);
    return posted(req, n);
  },
};
