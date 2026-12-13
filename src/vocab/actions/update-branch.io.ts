/**
 * update-branch, IO half (SPEC §8): fetch the base, merge it (`--no-ff`) into the branch in the issue's worktree, push
 * the merge commit by sha. Already contains the base: ok, no change (nothing pushed). A conflict aborts the merge and
 * fails with the conflicting paths. The branch tree after the merge goes into `action.finished.versions` (NOTES.md).
 */
import type { Versions } from "../../schema/index.ts";
import { baseRef, storyBranch, type ActionEffect, type ActionResult, type ActionRequest, type IssueContext } from "../context.io.ts";
import { git, gitRaw, revParse, treeOf, userIdentity } from "../../util/git.ts";
import { branchExists, ensureWorktree } from "../../util/worktree.ts";

/** Its versions after the effect (SPEC §5): `$files` the tree it left, `$main` the base it merged. */
export function afterEffect(versions: Versions, tree: string, base: string): Versions {
  return { ...versions, $main: base, $files: tree };
}

/** The base sha to merge: the one the kernel saw (`versions.$main`), fetched so it is present locally. */
function baseSha(ctx: IssueContext, req: ActionRequest): string {
  const fetched = ctx.remote.fetchBase(ctx.config.base);
  return req.versions.$main ?? fetched;
}

function fail(req: ActionRequest, error: string, extra: Record<string, string[]> = {}): ActionResult {
  return { ok: false, result: { error, ...extra }, versions: req.versions };
}

function done(req: ActionRequest, tree: string, base: string, summary: string, merged: boolean): ActionResult {
  return { ok: true, result: { summary, base, tree, merged }, versions: afterEffect(req.versions, tree, base) };
}

export const updateBranchEffect: ActionEffect = {
  async lookup(ctx, req) {
    const branch = storyBranch(ctx.issue);
    if (!branchExists(ctx.repo, branch)) return undefined;
    const base = baseSha(ctx, req);
    const r = ctx.remote;
    if (!r.contains(`refs/heads/${branch}`, base)) return undefined;
    if (r.head(branch) !== revParse(ctx.repo, `refs/heads/${branch}`)) return undefined;
    return done(req, treeOf(ctx.repo, `refs/heads/${branch}`), base, `already contains ${base}`, false);
  },

  async effect(ctx, req) {
    const branch = storyBranch(ctx.issue);
    if (!branchExists(ctx.repo, branch)) return fail(req, `no branch ${branch}`);
    const base = baseSha(ctx, req);
    const r = ctx.remote;
    const head = revParse(ctx.repo, `refs/heads/${branch}`);
    if (r.contains(head, base)) {
      // no change and no push: commits the remote lacks are open-pr's to scan and push (SPEC §8.1), never this action's
      return done(req, treeOf(ctx.repo, head), base, `already contains ${base}`, false);
    }
    // the merge is pushed, so everything under it must be on the remote already (pushed by open-pr through the
    // forbid scan); a local commit the remote lacks would reach it unscanned
    if (r.head(branch) !== head) return fail(req, `${branch} has commits open-pr has not pushed`);
    const wt = ensureWorktree(ctx.repo, ctx.paths.worktree(ctx.issue), branch, baseRef(ctx));
    // the merge commit is pushed to the world: it is the owner's, as the runs' commits are (live run 7, finding 7)
    const m = gitRaw(["merge", "--no-edit", "--no-ff", "-m", `Merge ${ctx.config.base} into ${branch}`, base], { cwd: wt, env: userIdentity(wt) });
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
