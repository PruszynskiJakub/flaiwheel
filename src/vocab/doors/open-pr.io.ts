/**
 * open-pr, IO half (SPEC §8): wall scan; push `story/<subject>` (never forced); open a draft PR if none, else only push.
 * Replay finds a PR for the subject and the remote branch at the branch's tree.
 */
import type { Json } from "../../schema/index.ts";
import { baseRef, forge, issueNumber, remote, storyBranch, type SubjectContext } from "../../runtime/context.ts";
import type { DoorEffect, DoorOutcome, DoorRequest } from "../../runtime/effects.ts";
import { gitRaw, git, GitError, revParse, treeOf } from "../../util/git.ts";
import { branchExists } from "../../util/worktree.ts";
import { describeWall, diffSources, scanWall, withPaths, type WallSource } from "./wall.ts";

/** The PR's title and body: the issue's title (from `subject.started`) and a line naming the issue. */
export function prText(ctx: SubjectContext): { title: string; body: string } {
  const started = ctx.journal.entries.find((e) => e.kind === "subject.started");
  const title = started?.kind === "subject.started" && started.data.title !== "" ? started.data.title : ctx.subject;
  return { title, body: `Closes #${issueNumber(ctx.subject)}.\n\nOpened by flaiwheel for ${ctx.subject}.\n` };
}

/** The diff `<base>...<head>` as wall sources: each changed file's path and added lines. `head`: a commit. */
export function branchWallSources(repo: string, base: string, head: string): WallSource[] {
  const range = `${base}...${head}`;
  const diff = git(["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-renames", "-U0", "--src-prefix=a/", "--dst-prefix=b/", range], { cwd: repo });
  const args = ["-c", "core.quotePath=false", "diff", "--name-only", "-z", "--no-renames", "--diff-filter=d", range];
  const r = gitRaw(args, { cwd: repo });
  if (r.code !== 0) throw new GitError(args, r);
  return withPaths(diffSources(diff), r.stdout.split("\0").filter((p) => p !== ""));
}

function wallTerms(params: Record<string, Json>): string[] {
  const w = params.wall;
  return Array.isArray(w) ? w.filter((t): t is string => typeof t === "string") : [];
}

/** The wall's hits for one exact commit (SPEC §8.1): its diff from the base, the PR title and body. */
function wallHits(ctx: SubjectContext, req: DoorRequest, head: string) {
  const { title, body } = prText(ctx);
  return scanWall(wallTerms(req.params), [
    ...branchWallSources(ctx.repo, baseRef(ctx), head),
    { file: "PR title", text: title },
    { file: "PR body", text: body },
  ]);
}

function outcome(req: DoorRequest, tree: string, pr: number, summary: string, extra: Record<string, Json> = {}): DoorOutcome {
  return { ok: true, result: { summary, pr, tree, ...extra }, versions: { ...req.versions, tree } };
}

/**
 * The effect at one resolved commit: scan it, push it (by sha, never the branch by name) and record its tree.
 * A commit a live builder makes meanwhile is neither pushed nor recorded; the next crossing scans it.
 */
export function openPrAt(ctx: SubjectContext, req: DoorRequest, head: string): DoorOutcome {
  const branch = storyBranch(ctx.subject);
  const tree = treeOf(ctx.repo, head);
  const hits = wallHits(ctx, req, head);
  if (hits.length > 0) {
    return { ok: false, result: { error: describeWall(hits), hits: hits.map((h) => ({ term: h.term, file: h.file })) }, versions: req.versions };
  }
  const r = remote(ctx);
  const f = forge(ctx);
  const pr = f.forSubject(ctx.subject);
  if (pr && pr.state === "open") {
    // the key goes on the PR before the push, so a replay after a crash can tell its own push
    f.addKey(pr.number, req.key);
    r.pushCommit(head, branch);
    return outcome(req, tree, pr.number, `pushed ${tree} to PR #${pr.number}`);
  }
  // push first: a crash before the PR exists leaves only a pushed branch, and the retry opens the PR
  r.pushCommit(head, branch);
  const { title, body } = prText(ctx);
  const made = f.open({ subject: ctx.subject, branch, base: ctx.config.base, title, body, key: req.key });
  return outcome(req, tree, made.number, `PR #${made.number} (draft) at ${tree}`, { opened: true });
}

export const openPrEffect: DoorEffect = {
  lookup(ctx, req) {
    const branch = storyBranch(ctx.subject);
    if (!branchExists(ctx.repo, branch)) return undefined;
    const pr = forge(ctx).forSubject(ctx.subject);
    if (!pr || pr.state !== "open") return undefined;
    const head = revParse(ctx.repo, `refs/heads/${branch}`);
    const tree = treeOf(ctx.repo, head);
    if (remote(ctx).tree(branch) !== tree) return undefined;
    // what is on the remote passes the wall, whoever pushed it; else the effect runs and fails on the wall
    remote(ctx).fetchBase(ctx.config.base);
    if (wallHits(ctx, req, head).length > 0) return undefined;
    const draft = pr.draft ? "draft" : "ready";
    if (pr.keys[0] === req.key) return outcome(req, tree, pr.number, `PR #${pr.number} (${draft}) at ${tree}`, { opened: true });
    if (pr.keys.includes(req.key)) return outcome(req, tree, pr.number, `pushed ${tree} to PR #${pr.number}`);
    return outcome(req, tree, pr.number, `PR #${pr.number} already at ${tree}`);
  },

  effect(ctx, req) {
    const branch = storyBranch(ctx.subject);
    if (!branchExists(ctx.repo, branch)) return { ok: false, result: { error: `no branch ${branch}` }, versions: req.versions };
    remote(ctx).fetchBase(ctx.config.base);
    // resolve the head once: what is scanned is what is pushed and recorded
    return openPrAt(ctx, req, revParse(ctx.repo, `refs/heads/${branch}`));
  },
};
