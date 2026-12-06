/**
 * open-pr, IO half (SPEC §8): wall scan; push the branch head commit to `story/<subject>` (never forced); open a draft PR
 * if none, else push and set its body. Its versions record the head commit it pushed (R1); its receipt names that
 * commit's tree. Replay finds a PR for the subject with the body it would set, and the remote branch at the head commit.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readHistory } from "../../kernel/index.ts";
import { capabilityOf, type Json } from "../../schema/index.ts";
import { CAPABILITY_MODULES } from "../capabilities/index.ts";
import { textFiles } from "../capabilities/ends/index.ts";
import { baseRef, storyBranch, subjectIssue, type DoorEffect, type DoorOutcome, type DoorRequest, type SubjectContext } from "../context.io.ts";
import { gitRaw, git, GitError, revParse, treeOf } from "../../util/git.ts";
import { branchExists } from "../../util/worktree.ts";
import { describeWall, diffSources, scanWall, withPaths, type WallSource } from "./wall.ts";

/**
 * The file a door goal's body comes from: the last text file of the text goal it is `on:` (pr-delivery's description
 * writes pr.md), in the subject folder; undefined when it is on none.
 */
export function bodyFile(ctx: SubjectContext, goal: string): string | undefined {
  const graph = readHistory(ctx.journal.entries).pinned;
  const g = graph?.goals.find((x) => x.name === goal);
  for (const t of g?.on ?? []) {
    const p = graph!.goals.find((x) => x.name === t)?.producer;
    if (p?.kind !== "by" || CAPABILITY_MODULES[capabilityOf(p.name)]?.product !== "text") continue;
    return join(ctx.paths.subjectDir(ctx.subject), textFiles(p.name).at(-1)!);
  }
  return undefined;
}

/**
 * The PR's title and body: the issue's title (from `subject.started`); the text the goal is on, if any, then a line
 * closing the issue and one naming the subject, which flaiwheel adds whatever the text says.
 */
export function prText(ctx: SubjectContext, goal: string): { title: string; body: string } {
  const started = ctx.journal.entries.find((e) => e.kind === "subject.started");
  const title = started?.kind === "subject.started" && started.data.title !== "" ? started.data.title : ctx.subject;
  const footer = `Closes #${subjectIssue(ctx)}.\n\nOpened by flaiwheel for ${ctx.subject}.\n`;
  const file = bodyFile(ctx, goal);
  const text = file && existsSync(file) ? readFileSync(file, "utf8").trim() : "";
  return { title, body: text === "" ? footer : `${text}\n\n---\n\n${footer}` };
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
  const { title, body } = prText(ctx, req.goal);
  return scanWall(wallTerms(req.params), [
    ...branchWallSources(ctx.repo, baseRef(ctx), head),
    { file: "PR title", text: title },
    { file: "PR body", text: body },
  ]);
}

function outcome(req: DoorRequest, head: string, tree: string, pr: number, summary: string, extra: Record<string, Json> = {}): DoorOutcome {
  return { ok: true, result: { summary, pr, tree, ...extra }, versions: { ...req.versions, head } };
}

/**
 * The effect at one resolved commit: scan it, push it (by sha, never the branch by name) and record it (its tree in the receipt).
 * A commit a live builder makes meanwhile is neither pushed nor recorded; the next crossing scans it.
 */
export function openPrAt(ctx: SubjectContext, req: DoorRequest, head: string): DoorOutcome {
  const branch = storyBranch(ctx.subject);
  const tree = treeOf(ctx.repo, head);
  const hits = wallHits(ctx, req, head);
  if (hits.length > 0) {
    return { ok: false, result: { error: describeWall(hits), hits: hits.map((h) => ({ term: h.term, file: h.file })) }, versions: req.versions };
  }
  const r = ctx.remote;
  const f = ctx.forge;
  const pr = f.forSubject(ctx.subject);
  const { title, body } = prText(ctx, req.goal);
  if (pr && pr.state === "open") {
    // the key goes on the PR before the push, so a replay after a crash can tell its own push
    f.addKey(pr.number, req.key);
    r.pushCommit(head, branch);
    // the body follows the branch: a rewritten text replaces it (a crash before this: the replay misses, the retry sets it)
    f.setBody(pr.number, body);
    return outcome(req, head, tree, pr.number, `pushed ${tree} to PR #${pr.number}`);
  }
  // push first: a crash before the PR exists leaves only a pushed branch, and the retry opens the PR
  r.pushCommit(head, branch);
  const made = f.open({ subject: ctx.subject, branch, base: ctx.config.base, title, body, key: req.key });
  return outcome(req, head, tree, made.number, `PR #${made.number} (draft) at ${tree}`, { opened: true });
}

export const openPrEffect: DoorEffect = {
  lookup(ctx, req) {
    const branch = storyBranch(ctx.subject);
    if (!branchExists(ctx.repo, branch)) return undefined;
    const pr = ctx.forge.forSubject(ctx.subject);
    if (!pr || pr.state !== "open") return undefined;
    const head = revParse(ctx.repo, `refs/heads/${branch}`);
    // commits, not trees: a new merge commit at an earlier tree is not on the remote yet (R1)
    if (ctx.remote.head(branch) !== head) return undefined;
    // a body not yet set (a crash between the push and setBody, or a text rewritten at the same head): not done
    if (pr.body !== prText(ctx, req.goal).body) return undefined;
    const tree = treeOf(ctx.repo, head);
    // what is on the remote passes the wall, whoever pushed it; else the effect runs and fails on the wall
    ctx.remote.fetchBase(ctx.config.base);
    if (wallHits(ctx, req, head).length > 0) return undefined;
    const draft = pr.draft ? "draft" : "ready";
    if (pr.keys[0] === req.key) return outcome(req, head, tree, pr.number, `PR #${pr.number} (${draft}) at ${tree}`, { opened: true });
    if (pr.keys.includes(req.key)) return outcome(req, head, tree, pr.number, `pushed ${tree} to PR #${pr.number}`);
    return outcome(req, head, tree, pr.number, `PR #${pr.number} already at ${tree}`);
  },

  effect(ctx, req) {
    const branch = storyBranch(ctx.subject);
    if (!branchExists(ctx.repo, branch)) return { ok: false, result: { error: `no branch ${branch}` }, versions: req.versions };
    ctx.remote.fetchBase(ctx.config.base);
    // resolve the head once: what is scanned is what is pushed and recorded
    return openPrAt(ctx, req, revParse(ctx.repo, `refs/heads/${branch}`));
  },
};
