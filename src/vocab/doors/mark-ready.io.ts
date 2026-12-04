/** mark-ready, IO half (SPEC §8): mark the subject's PR ready. Replay finds the PR ready. */
import { forge } from "../../runtime/context.ts";
import type { DoorEffect } from "../../runtime/effects.ts";

export const markReadyEffect: DoorEffect = {
  lookup(ctx, req) {
    const pr = forge(ctx).forSubject(ctx.subject);
    if (!pr || pr.state !== "open" || pr.draft) return undefined;
    return { ok: true, result: { summary: `PR #${pr.number} ready`, pr: pr.number }, versions: req.versions };
  },
  effect(ctx, req) {
    const f = forge(ctx);
    const pr = f.forSubject(ctx.subject);
    if (!pr || pr.state !== "open") {
      return { ok: false, result: { error: pr ? `PR #${pr.number} is ${pr.state}` : `no PR for ${ctx.subject}` }, versions: req.versions };
    }
    f.markReady(pr.number, req.key);
    return { ok: true, result: { summary: `PR #${pr.number} ready`, pr: pr.number }, versions: req.versions };
  },
};
