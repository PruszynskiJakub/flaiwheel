/** mark-ready, IO half (SPEC §8): mark the issue's PR ready. Replay finds the PR ready. */
import type { DoorEffect } from "../context.io.ts";

export const markReadyEffect: DoorEffect = {
  async lookup(ctx, req) {
    const pr = ctx.forge.forIssue(ctx.issue);
    if (!pr || pr.state !== "open" || pr.draft) return undefined;
    return { ok: true, result: { summary: `PR #${pr.number} ready`, pr: pr.number }, versions: req.versions };
  },
  async effect(ctx, req) {
    const f = ctx.forge;
    const pr = f.forIssue(ctx.issue);
    if (!pr || pr.state !== "open") {
      return { ok: false, result: { error: pr ? `PR #${pr.number} is ${pr.state}` : `no PR for ${ctx.issue}` }, versions: req.versions };
    }
    f.markReady(pr.number, req.key);
    return { ok: true, result: { summary: `PR #${pr.number} ready`, pr: pr.number }, versions: req.versions };
  },
};
