/**
 * mark-ready, IO half (SPEC §8): mark the issue's PR ready; a PR already ready is ok with no forge write (ruling R14).
 * Replay finds the PR ready. Its undo (SPEC §5, §7.4)
 * returns the PR to draft; its replay finds the PR a draft.
 */
import type { ActionEffect } from "../context.io.ts";

export const markReadyEffect: ActionEffect = {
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
    // already ready (taken again after a clean base move, or the world marked it): ok with no forge write (SPEC §8)
    if (!pr.draft) return { ok: true, result: { summary: `PR #${pr.number} already ready`, pr: pr.number }, versions: req.versions };
    f.markReady(pr.number, req.key);
    return { ok: true, result: { summary: `PR #${pr.number} ready`, pr: pr.number }, versions: req.versions };
  },
  undo: {
    async lookup(ctx, req) {
      const pr = ctx.forge.forIssue(ctx.issue);
      if (!pr || pr.state !== "open" || !pr.draft) return undefined;
      return { ok: true, result: { summary: `PR #${pr.number} back to draft`, pr: pr.number }, versions: req.versions };
    },
    async effect(ctx, req) {
      const f = ctx.forge;
      const pr = f.forIssue(ctx.issue);
      if (!pr || pr.state !== "open") {
        return { ok: false, result: { error: pr ? `PR #${pr.number} is ${pr.state}` : `no PR for ${ctx.issue}` }, versions: req.versions };
      }
      f.markDraft(pr.number, req.key);
      return { ok: true, result: { summary: `PR #${pr.number} back to draft`, pr: pr.number }, versions: req.versions };
    },
  },
};
