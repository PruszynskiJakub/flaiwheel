/**
 * Cleanup on close (SPEC §13, §12; rebuild-rulings R17). Once an issue's journal has `issue.closed` by a done goal
 * that waits for `pr-merged` (`story`'s and `hotfix`'s `merged`) and no run of the issue is there any more, the tick removes
 * `worktrees/<issue>/` and deletes the local `story/<issue>` branch, when the branch's head is in the base or in the
 * remote's copy of the branch (its remote-tracking ref, as last fetched).
 *
 * - Kept, with a note: uncommitted files in the worktree, a branch with commits nowhere else, a branch checked out
 *   somewhere else, or an issue closed without merging (a triage comment, abandoned, withdrawn). A refusal of git's (a
 *   locked worktree) or any other failure is a note too, and the next tick tries again.
 * - A note is said once: the last one printed is kept in `journals/<issue>.kept` and printed again only when it
 *   changes. Cleanup prints nothing when it removes something or has nothing to do (SPEC §12 prints entries).
 * - Not journaled: done is derived (no worktree and no branch left). So it is idempotent, costs one `git for-each-ref`
 *   a tick once everything is gone, and never blocks a journal transition: it appends nothing, and a failure never
 *   leaves this function.
 * - A run still there waits (no note): a live run, or an ended run whose process tree is still there.
 */
import { existsSync, readdirSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { runAlive } from "../adapters/harness-claude.ts";
import { issuePhase, pinnedGraph, readHistory, runPhase } from "../kernel/index.ts";
import { isIssueId } from "../schema/index.ts";
import { writeFileAtomic } from "../util/fs.ts";
import { gitRaw, isAncestor } from "../util/git.ts";
import { branchesUnder, deleteBranch, removeWorktree, uncommittedFiles, worktreesOn } from "../util/worktree.ts";
import { baseRef, storyBranch, type IssueContext, type RepoContext } from "./context.ts";
import { knownIssues } from "./repo.ts";

/** What cleanup did for one issue. */
export type CleanupOutcome =
  /** Nothing of the issue left (or nothing ever was): done. */
  | "clean"
  /** Its worktree or branch removed now. */
  | "removed"
  /** Open, or a run of it still there: not looked at. */
  | "waits"
  /** Kept, with the note. */
  | { kept: string };

/** `journals/<issue>.kept`: the last cleanup note printed for the issue. Never in the journal. */
export function keptPath(ctx: Pick<IssueContext, "paths" | "issue">): string {
  return join(ctx.paths.journals, `${ctx.issue}.kept`);
}

/**
 * Clean up every closed issue that has something left (SPEC §13). `issueOf` gives an issue's context under its issue
 * lock (undefined while another tick holds it: skipped); `note` gets each note, said once across ticks. Never throws.
 */
export function cleanupClosed(
  rt: RepoContext,
  issueOf: (issue: string) => IssueContext | undefined,
  note: (line: string) => void,
): void {
  let candidates: string[];
  try {
    candidates = leftovers(rt);
  } catch (err) {
    note(`cleanup failed: ${message(err)}; left for the next tick`);
    return;
  }
  for (const issue of candidates) {
    try {
      const ctx = issueOf(issue);
      if (ctx) cleanupIssue(ctx, note);
    } catch (err) {
      note(`${issue}: cleanup failed: ${message(err)}; left for the next tick`);
    }
  }
}

/** Known issues with a worktree, a story branch or a kept note: the only ones whose journal is read. */
function leftovers(rt: RepoContext): string[] {
  const left = new Set<string>();
  const worktrees = join(rt.paths.root, "worktrees");
  if (existsSync(worktrees)) for (const d of readdirSync(worktrees)) left.add(d);
  for (const b of branchesUnder(rt.repo, "story/")) left.add(b.slice("story/".length));
  if (existsSync(rt.paths.journals)) {
    for (const f of readdirSync(rt.paths.journals)) if (f.endsWith(".kept")) left.add(f.slice(0, -".kept".length));
  }
  const known = new Set(knownIssues(rt.paths));
  return [...left].filter((i) => isIssueId(i) && known.has(i)).sort();
}

/** Clean up one issue (its context under the issue lock); the note, when kept, goes to `note` once. Never throws. */
export function cleanupIssue(ctx: IssueContext, note: (line: string) => void): CleanupOutcome {
  let outcome: CleanupOutcome;
  try {
    outcome = decide(ctx);
  } catch (err) {
    outcome = { kept: `${ctx.issue}: cleanup failed: ${message(err)}; left for the next tick` };
  }
  try {
    say(ctx, outcome, note);
  } catch (err) {
    note(`${ctx.issue}: cleanup failed: ${message(err)}; left for the next tick`);
  }
  return outcome;
}

/** Print a kept note when it is not the one printed last; forget it once nothing is kept. */
function say(ctx: IssueContext, outcome: CleanupOutcome, note: (line: string) => void): void {
  const path = keptPath(ctx);
  if (outcome === "waits") return;
  if (typeof outcome === "string") {
    rmSync(path, { force: true });
    return;
  }
  const last = existsSync(path) ? readFileSync(path, "utf8").replace(/\n$/, "") : undefined;
  if (last === outcome.kept) return;
  note(outcome.kept);
  writeFileAtomic(path, `${outcome.kept}\n`);
}

function decide(ctx: IssueContext): CleanupOutcome {
  ctx.journal.reload();
  const h = readHistory(ctx.journal.entries);
  if (issuePhase(h) !== "closed") return "waits";
  // a live run, or an ended one whose process tree is still there (its tree may still write to the worktree)
  if (h.runs.some((r) => runPhase(r) !== "planned" && runAlive(ctx.paths.root, r.run))) return "waits";

  const branch = storyBranch(ctx.issue);
  const dir = ctx.paths.worktree(ctx.issue);
  const hasDir = existsSync(dir);
  const head = branchHeadOf(ctx.repo, branch);
  if (!hasDir && head === undefined) return "clean";

  const left = [hasDir ? `worktrees/${ctx.issue}` : undefined, head !== undefined ? branch : undefined].filter((s): s is string => s !== undefined).join(" and ");
  const kept = (why: string): CleanupOutcome => ({ kept: `${ctx.issue}: ${why}; ${left} kept` });

  const reason = h.closed?.data.reason ?? "";
  if (!closedMerged(ctx, reason)) return kept(`closed ${reason}, not merged`);
  if (hasDir) {
    const files = uncommittedFiles(dir);
    if (files.length > 0) return kept(`uncommitted files in worktrees/${ctx.issue} (${shortList(files)})`);
  }
  if (head !== undefined) {
    const tracking = ctx.remote.trackingRef(branch);
    const homes = [baseRef(ctx), ...(branchHeadOf(ctx.repo, tracking) !== undefined ? [tracking] : [])];
    if (!homes.some((ref) => isAncestor(ctx.repo, head, ref))) {
      return kept(`${branch} has commits nowhere else (${head.slice(0, 7)} is not in ${homes.map(shortRef).join(" or ")})`);
    }
    const elsewhere = worktreesOn(ctx.repo, branch).filter((p) => p !== dir && !samePath(p, dir));
    if (elsewhere.length > 0) return kept(`${branch} is checked out in ${elsewhere[0]}`);
  }
  if (hasDir) removeWorktree(ctx.repo, dir);
  if (head !== undefined) deleteBranch(ctx.repo, branch, head);
  return "removed";
}

/** Closed by a done goal that waits for `pr-merged` (`story`'s and `hotfix`'s `merged`). */
function closedMerged(ctx: IssueContext, reason: string): boolean {
  const graph = pinnedGraph(ctx.journal.entries);
  const goal = graph?.goals.find((g) => g.name === reason);
  return goal !== undefined && graph!.done.includes(reason) && goal.kind === "wait" && goal.target === "pr-merged";
}

function branchHeadOf(repo: string, ref: string): string | undefined {
  const full = ref.startsWith("refs/") ? ref : `refs/heads/${ref}`;
  const r = gitRaw(["rev-parse", "--verify", "-q", `${full}^{commit}`], { cwd: repo });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

/** `refs/remotes/origin/main` → `origin/main`, `refs/heads/main` → `main`. */
function shortRef(ref: string): string {
  return ref.replace(/^refs\/(remotes|heads)\//, "");
}

function shortList(files: string[]): string {
  return files.length <= 3 ? files.join(", ") : `${files.slice(0, 3).join(", ")} and ${files.length - 3} more`;
}

/** Whether two paths name the same folder (macOS's /var → /private/var). */
function samePath(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return false;
  }
}

function message(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).split("\n")[0]!;
}
