/**
 * update-branch, IO half (SPEC §8): fetch the base, merge it into the branch in the subject's worktree, push.
 * Already contains the base: ok, no change (nothing pushed). A conflict aborts the merge and fails with the conflicted paths.
 * The branch tree after the merge goes into `door.finished.versions` (NOTES.md, chunk 3).
 */
import type { Versions } from "../../schema/index.ts";
import { baseRef, remote, storyBranch, type SubjectContext } from "../../runtime/context.ts";
import type { DoorEffect, DoorOutcome, DoorRequest } from "../../runtime/effects.ts";
import { git, gitRaw, revParse, treeOf } from "../../util/git.ts";
import { branchExists, ensureWorktree } from "../../util/worktree.ts";

/** Versions with the tree-based ones (the implied `tree`, and `code` read as a tree) moved to the new tree. */
export function withTree(versions: Versions, newTree: string): Versions {
  const old = versions.tree;
  const out: Versions = {};
  for (const [k, v] of Object.entries(versions)) out[k] = k === "tree" || (old !== undefined && v === old) ? newTree : v;
  out.tree = newTree;
  return out;
}

/** The base sha to merge: the one the kernel saw (`versions.base`), fetched so it is present locally. */
function baseSha(ctx: SubjectContext, req: DoorRequest): string {
  const fetched = remote(ctx).fetchBase(ctx.config.base);
  return req.versions.base ?? fetched;
}

function fail(req: DoorRequest, error: string, extra: Record<string, string[]> = {}): DoorOutcome {
  return { ok: false, result: { error, ...extra }, versions: req.versions };
}

function done(req: DoorRequest, tree: string, base: string, summary: string, merged: boolean): DoorOutcome {
  return { ok: true, result: { summary, base, tree, merged }, versions: { ...withTree(req.versions, tree), base } };
}

export const updateBranchEffect: DoorEffect = {
  lookup(ctx, req) {
    const branch = storyBranch(ctx.subject);
    if (!branchExists(ctx.repo, branch)) return undefined;
    const base = baseSha(ctx, req);
    const r = remote(ctx);
    if (!r.contains(`refs/heads/${branch}`, base)) return undefined;
    if (r.head(branch) !== revParse(ctx.repo, `refs/heads/${branch}`)) return undefined;
    return done(req, treeOf(ctx.repo, `refs/heads/${branch}`), base, `already contains ${base}`, false);
  },

  effect(ctx, req) {
    const branch = storyBranch(ctx.subject);
    if (!branchExists(ctx.repo, branch)) return fail(req, `no branch ${branch}`);
    const base = baseSha(ctx, req);
    const r = remote(ctx);
    const head = revParse(ctx.repo, `refs/heads/${branch}`);
    if (r.contains(head, base)) {
      // no change and no push: commits the remote lacks are open-pr's to scan and push (SPEC §8.1), never this door's
      return done(req, treeOf(ctx.repo, head), base, `already contains ${base}`, false);
    }
    // the merge is pushed, so everything under it must be on the remote already (pushed by open-pr through the
    // wall); a local commit the remote lacks would reach it unscanned
    if (r.head(branch) !== head) return fail(req, `${branch} has commits open-pr has not pushed`);
    const wt = ensureWorktree(ctx.repo, ctx.paths.worktree(ctx.subject), branch, baseRef(ctx));
    const m = gitRaw(["merge", "--no-edit", "--no-ff", "-m", `Merge ${ctx.config.base} into ${branch}`, base], { cwd: wt });
    if (m.code !== 0) {
      const conflicts = git(["diff", "--name-only", "--diff-filter=U"], { cwd: wt })
        .split("\n")
        .filter((p) => p !== "")
        .sort();
      gitRaw(["merge", "--abort"], { cwd: wt });
      if (conflicts.length > 0) return fail(req, `merge conflict: ${conflicts.join(", ")}`, { conflicts });
      return fail(req, `merge failed: ${(m.stderr.trim() || m.stdout.trim()).split("\n")[0]}`);
    }
    const merged = revParse(wt, "HEAD");
    r.pushCommit(merged, branch);
    const tree = treeOf(ctx.repo, merged);
    return done(req, tree, base, `merged ${base}, branch at ${tree}`, true);
  },
};
