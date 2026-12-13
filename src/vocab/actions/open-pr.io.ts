/**
 * open-pr, IO half (SPEC §8, §8.1): forbid scan; push the branch head commit to `story/<issue>` (never forced); open a
 * draft PR if none, else push and set its body. The body is the first file of the file goal its `redo-when:`
 * names (`pr.md`), then `---`, `Closes #<n>.` and a line naming the issue; without that text, the footer alone. Its versions
 * record the head commit it pushed; its receipt names that commit's tree. Replay finds a PR for the issue with the
 * body it would set, and the remote branch at the head commit.
 */
import type { Json } from "../../schema/index.ts";
import { git, gitRaw, GitError, revParse, treeOf } from "../../util/git.ts";
import { branchExists } from "../../util/worktree.ts";
import {
  baseRef,
  deliveredTextOn,
  issueNumberOf,
  storyBranch,
  type ActionEffect,
  type ActionRequest,
  type ActionResult,
  type IssueContext,
} from "../context.io.ts";
import { describeForbidden, diffSources, forbidTerms, scanForbidden, withPaths, type ForbidSource } from "./forbid.ts";

/**
 * The PR's title and body: the issue's title (from `issue.started`); the text the goal is on, if any, then a line
 * closing the issue and one naming it, which flaiwheel adds whatever the text says.
 */
export function prText(ctx: IssueContext, req: Pick<ActionRequest, "goal" | "versions">): { title: string; body: string } {
  const started = ctx.journal.entries.find((e) => e.kind === "issue.started");
  const title = started?.kind === "issue.started" && started.data.title !== "" ? started.data.title : ctx.issue;
  const footer = `Closes #${issueNumberOf(ctx)}.\n\nOpened by flaiwheel for ${ctx.issue}.\n`;
  const text = deliveredTextOn(ctx, req.goal, req.versions)?.text.trim() ?? "";
  return { title, body: text === "" ? footer : `${text}\n\n---\n\n${footer}` };
}

/** The diff `<base>...<head>` as scan sources: each changed file's path and added lines. `head`: a commit. */
export function branchForbidSources(repo: string, base: string, head: string): ForbidSource[] {
  const range = `${base}...${head}`;
  const diff = git(["-c", "core.quotePath=false", "diff", "--no-color", "--no-ext-diff", "--no-renames", "-U0", "--src-prefix=a/", "--dst-prefix=b/", range], { cwd: repo });
  const args = ["-c", "core.quotePath=false", "diff", "--name-only", "-z", "--no-renames", "--diff-filter=d", range];
  const r = gitRaw(args, { cwd: repo });
  if (r.code !== 0) throw new GitError(args, r);
  return withPaths(diffSources(diff), r.stdout.split("\0").filter((p) => p !== ""));
}

/** The forbidden words' hits for one exact commit (SPEC §8.1): its diff from the base, the PR title and body. */
function forbidHits(ctx: IssueContext, req: ActionRequest, head: string) {
  const { title, body } = prText(ctx, req);
  return scanForbidden(forbidTerms(req.params), [
    ...branchForbidSources(ctx.repo, baseRef(ctx), head),
    { file: "PR title", text: title },
    { file: "PR body", text: body },
  ]);
}

function done(req: ActionRequest, head: string, tree: string, pr: number, summary: string, extra: Record<string, Json> = {}): ActionResult {
  return { ok: true, result: { summary, pr, tree, ...extra }, versions: { ...req.versions, $branch: head } };
}

/**
 * The effect at one resolved commit: scan it, push it (by sha, never the branch by name) and record it (its tree in
 * the receipt). A commit a live run makes meanwhile is neither pushed nor recorded; the next time it is taken scans it.
 */
export function openPrAt(ctx: IssueContext, req: ActionRequest, head: string): ActionResult {
  const branch = storyBranch(ctx.issue);
  const tree = treeOf(ctx.repo, head);
  const hits = forbidHits(ctx, req, head);
  if (hits.length > 0) {
    return { ok: false, result: { error: describeForbidden(hits), hits: hits.map((h) => ({ term: h.term, file: h.file })) }, versions: req.versions };
  }
  const r = ctx.remote;
  const f = ctx.forge;
  const pr = f.forIssue(ctx.issue);
  const { title, body } = prText(ctx, req);
  if (pr && pr.state === "open") {
    // the key goes on the PR before the push, so a replay after a crash can tell its own push
    f.addKey(pr.number, req.key);
    r.pushCommit(head, branch);
    // the body follows the branch: a rewritten text replaces it (a crash before this: the replay misses, the retry sets it)
    f.setBody(pr.number, body);
    return done(req, head, tree, pr.number, `pushed ${tree} to PR #${pr.number}`);
  }
  // push first: a crash before the PR exists leaves only a pushed branch, and the retry opens the PR
  r.pushCommit(head, branch);
  const made = f.open({ issue: ctx.issue, branch, base: ctx.config.base, title, body, key: req.key });
  return done(req, head, tree, made.number, `PR #${made.number} (draft) at ${tree}`, { opened: true });
}

export const openPrEffect: ActionEffect = {
  async lookup(ctx, req) {
    const branch = storyBranch(ctx.issue);
    if (!branchExists(ctx.repo, branch)) return undefined;
    const pr = ctx.forge.forIssue(ctx.issue);
    if (!pr || pr.state !== "open") return undefined;
    const head = revParse(ctx.repo, `refs/heads/${branch}`);
    // commits, not trees: a new merge commit at an earlier tree is not on the remote yet (SPEC §5)
    if (ctx.remote.head(branch) !== head) return undefined;
    // a body not yet set (a crash between the push and setBody, or a text rewritten at the same head): not done
    if (pr.body !== prText(ctx, req).body) return undefined;
    const tree = treeOf(ctx.repo, head);
    // what is on the remote passes the scan, whoever pushed it; else the effect runs and fails on it
    ctx.remote.fetchBase(ctx.config.base);
    if (forbidHits(ctx, req, head).length > 0) return undefined;
    const draft = pr.draft ? "draft" : "ready";
    if (pr.keys[0] === req.key) return done(req, head, tree, pr.number, `PR #${pr.number} (${draft}) at ${tree}`, { opened: true });
    if (pr.keys.includes(req.key)) return done(req, head, tree, pr.number, `pushed ${tree} to PR #${pr.number}`);
    return done(req, head, tree, pr.number, `PR #${pr.number} already at ${tree}`);
  },

  async effect(ctx, req) {
    const branch = storyBranch(ctx.issue);
    if (!branchExists(ctx.repo, branch)) return { ok: false, result: { error: `no branch ${branch}` }, versions: req.versions };
    ctx.remote.fetchBase(ctx.config.base);
    // resolve the head once: what is scanned is what is pushed and recorded
    return openPrAt(ctx, req, revParse(ctx.repo, `refs/heads/${branch}`));
  },
};
