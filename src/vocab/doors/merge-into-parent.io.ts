/**
 * merge-into-parent, IO half (fan-out experiment, fanout-goals §2): in the parent's worktree (`story/<parent>`
 * checked out there), `git merge --no-ff` the subject's pushed head with a message naming the slice; push
 * `story/<parent>` by sha (never forced) and mark the subject's PR merged. A conflict aborts the merge and fails
 * naming the files. The local parent ref moves with the merge, inside the parent's worktree.
 * Replay: the parent branch, locally and on the remote, contains the subject's head and the PR is merged.
 */
import { forge, remote, storyBranch, type SubjectContext } from "../../runtime/context.ts";
import type { DoorEffect, DoorOutcome, DoorRequest } from "../../runtime/effects.ts";
import { git, gitRaw, revParse, treeOf } from "../../util/git.ts";
import { branchExists, ensureWorktree } from "../../util/worktree.ts";
import { childRelation, parentEntries } from "../triggers/child-of.io.ts";
import { latestSplitTable, standsFor, type ChildRelation } from "../triggers/child-of.ts";

interface Parts {
  rel: ChildRelation;
  parentBranch: string;
  branch: string;
}

function fail(req: DoorRequest, error: string, extra: Record<string, string[]> = {}): DoorOutcome {
  return { ok: false, result: { error, ...extra }, versions: req.versions };
}

function partsOf(ctx: SubjectContext): Parts | string {
  const rel = childRelation(ctx);
  if (!rel) return `${ctx.subject} is not a child subject`;
  return { rel, parentBranch: storyBranch(rel.parent), branch: storyBranch(ctx.subject) };
}

/** The merge commit on `ref` that brought `head` in (a merge whose later parent is `head`). */
function mergeCommitOf(repo: string, ref: string, head: string): string | undefined {
  const out = git(["log", "--merges", "--format=%H %P", ref], { cwd: repo });
  for (const line of out.split("\n")) {
    const [sha, , ...later] = line.split(" ");
    if (sha && later.includes(head)) return sha;
  }
  return undefined;
}

function contains(repo: string, ref: string, sha: string): boolean {
  return gitRaw(["merge-base", "--is-ancestor", sha, ref], { cwd: repo }).code === 0;
}

function done(ctx: SubjectContext, req: DoorRequest, p: Parts, merge: string, pr: number, summary: string): DoorOutcome {
  const table = latestSplitTable(parentEntries(ctx, p.rel)) ?? p.rel.table;
  const slice = p.rel.slice.id;
  return {
    ok: true,
    result: { summary, slice, standsFor: standsFor(table, slice), merge, pr, parent: p.rel.parent, tree: treeOf(ctx.repo, merge) },
    versions: req.versions,
  };
}

export const mergeIntoParentEffect: DoorEffect = {
  lookup(ctx, req) {
    const p = partsOf(ctx);
    if (typeof p === "string" || !branchExists(ctx.repo, p.branch) || !branchExists(ctx.repo, p.parentBranch)) return undefined;
    const pr = forge(ctx).forSubject(ctx.subject);
    if (!pr || pr.state !== "merged") return undefined;
    const head = revParse(ctx.repo, `refs/heads/${p.branch}`);
    const local = revParse(ctx.repo, `refs/heads/${p.parentBranch}`);
    if (!contains(ctx.repo, local, head)) return undefined;
    const r = remote(ctx);
    const remoteHead = r.fetch(p.parentBranch);
    if (remoteHead === undefined || !contains(ctx.repo, remoteHead, head)) return undefined;
    const merge = mergeCommitOf(ctx.repo, remoteHead, head) ?? remoteHead;
    return done(ctx, req, p, merge, pr.number, `already merged into ${p.parentBranch} (${merge.slice(0, 7)}), PR #${pr.number} merged`);
  },

  effect(ctx, req) {
    const p = partsOf(ctx);
    if (typeof p === "string") return fail(req, p);
    if (!branchExists(ctx.repo, p.branch)) return fail(req, `no branch ${p.branch}`);
    const f = forge(ctx);
    const pr = f.forSubject(ctx.subject);
    if (!pr || pr.state === "closed") return fail(req, `no PR for ${ctx.subject}`);
    const r = remote(ctx);
    // what merges is what open-pr pushed through the wall: a local commit the remote lacks would reach the parent unscanned
    const head = revParse(ctx.repo, `refs/heads/${p.branch}`);
    if (r.head(p.branch) !== head) return fail(req, `${p.branch} has commits open-pr has not pushed`);
    const remoteParent = r.fetch(p.parentBranch);
    if (remoteParent === undefined) return fail(req, `the remote has no ${p.parentBranch}`);
    const wt = ensureWorktree(ctx.repo, ctx.paths.worktree(p.rel.parent), p.parentBranch, r.trackingRef(p.parentBranch));
    // the parent's local branch catches up with the remote (a sibling's merge from another checkout); never the other way
    const local = revParse(wt, "HEAD");
    if (local !== remoteParent) {
      if (!contains(ctx.repo, remoteParent, local)) return fail(req, `${p.parentBranch} has local commits the remote lacks`);
      git(["merge", "-q", "--ff-only", remoteParent], { cwd: wt });
    }
    let merge: string;
    if (contains(ctx.repo, remoteParent, head)) {
      // merged and pushed before (a crash before the PR was marked): find that merge, never merge again
      merge = mergeCommitOf(ctx.repo, remoteParent, head) ?? remoteParent;
    } else {
      const message = `Merge slice ${p.rel.slice.id} (${p.rel.slice.title}) into ${p.parentBranch}`;
      const m = gitRaw(["merge", "--no-ff", "--no-edit", "-m", message, head], { cwd: wt });
      if (m.code !== 0) {
        const conflicts = git(["diff", "--name-only", "--diff-filter=U"], { cwd: wt })
          .split("\n")
          .filter((x) => x !== "")
          .sort();
        gitRaw(["merge", "--abort"], { cwd: wt });
        if (conflicts.length > 0) return fail(req, `merge conflict: ${conflicts.join(", ")}`, { conflicts });
        return fail(req, `merge failed: ${(m.stderr.trim() || m.stdout.trim()).split("\n")[0]}`);
      }
      merge = revParse(wt, "HEAD");
      r.pushCommit(merge, p.parentBranch);
      r.fetch(p.parentBranch);
    }
    if (pr.state === "open") f.merge(pr.number, req.key);
    return done(ctx, req, p, merge, pr.number, `merged slice ${p.rel.slice.id} into ${p.parentBranch} (${merge.slice(0, 7)}), PR #${pr.number} merged`);
  },
};
