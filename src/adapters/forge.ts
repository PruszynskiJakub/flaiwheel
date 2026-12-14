/**
 * The forge as the runtime and the vocabulary's IO halves use it (SPEC §8, §13): PRs by number and by issue, opened as
 * drafts, marked ready and returned to draft by actions, with the action keys that acted on them (for replay, SPEC §8);
 * merged, commented and resolved by the world. Built from repo.yaml `forge.kind` (src/adapters/registry.ts): `local`
 * (the state's `forge/prs/`) or `github` (through `gh`, ruling R10).
 *
 * On the github forge (SPEC §8, rulings R10, R12): `issue` and `keys` live in a hidden marker at the end of the PR
 * body (`<!-- flaiwheel: issue=issue-12 keys=a,b -->`), which `setBody` keeps; `body` is the text without it.
 * `comments` are the PR's review threads (id: the thread's node id, `PRRT_…`; text and author: its first comment;
 * resolved: GitHub's Resolve; path, line, outdated and replies: the thread's position and its later comments, ruling
 * R15); conversation comments are not read. `merge`, `comment` and `resolve` are the world's
 * side, which on GitHub is GitHub itself: the github forge throws on them, and `flaiwheel world` refuses first.
 */
import { z } from "zod";

/**
 * A PR comment: one that must be resolved (`pr-comments-resolved`). Its id is opaque, unique within its PR, and
 * forge-made: `c<n>` on the local forge, a review thread's node id (`PRRT_…`) on GitHub. Ids flow only through
 * `observed` values (`{ open: [ids] }`), briefs and `world resolve`, never through a journal schema's pattern.
 */
export const ForgeComment = z.strictObject({
  id: z.string().regex(/^[A-Za-z0-9_-]+$/, "must be a forge comment id (letters, digits, _ -)"),
  /** Who wrote it; the world's comments are `someone`'s. */
  author: z.string().min(1).default("someone"),
  text: z.string().min(1),
  resolved: z.boolean(),
  /** Where in the diff it was made (ruling R15): a review thread's file, and its line (else its original line). None on the local forge. */
  path: z.string().min(1).optional(),
  line: z.number().int().positive().optional(),
  /** The thread's position is outdated: the code it was made on has changed since. Still open until resolved (R12). */
  outdated: z.boolean().optional(),
  /** The thread's later comments, in order. */
  replies: z.array(z.strictObject({ author: z.string().min(1), text: z.string().min(1) })).optional(),
});
export type ForgeComment = z.infer<typeof ForgeComment>;

/**
 * A CI result the forge knows for a PR (`pr-ci-passed`, ruling C1–C8), tagged with the commit it ran on. On GitHub: a
 * check run or a commit status of the PR head's `statusCheckRollup`; on the local forge: one `world ci` recorded.
 */
export const ForgeCiRun = z.strictObject({
  /** The commit sha it ran on. */
  head: z.string().min(1),
  name: z.string().min(1),
  state: z.enum(["pending", "passed", "failed"]),
  url: z.string().min(1).optional(),
  /** A GitHub Actions job id, for its failed log (`ciLog`). */
  job: z.string().min(1).optional(),
});
export type ForgeCiRun = z.infer<typeof ForgeCiRun>;

export const ForgePr = z.strictObject({
  number: z.number().int().positive(),
  issue: z.string().min(1),
  branch: z.string().min(1),
  base: z.string().min(1),
  title: z.string().min(1),
  body: z.string(),
  state: z.enum(["open", "merged", "closed"]),
  draft: z.boolean(),
  labels: z.array(z.string().min(1)),
  comments: z.array(ForgeComment),
  keys: z.array(z.string().min(1)),
  /** The local forge's CI results by head commit (`world ci`); absent on a PR that has none, and on GitHub. */
  ci: z.array(ForgeCiRun).optional(),
});
export type ForgePr = z.infer<typeof ForgePr>;

export interface NewPr {
  issue: string;
  branch: string;
  base: string;
  title: string;
  body: string;
  /** The action key that opens it. */
  key: string;
}

export interface Forge {
  read(n: number): ForgePr | undefined;
  /** The issue's PR: the latest one not closed, else the latest. */
  forIssue(issue: string): ForgePr | undefined;
  /** Open a draft PR under the next free number. */
  open(input: NewPr): ForgePr;
  /** Record that an action key acted on the PR. */
  addKey(n: number, key: string): ForgePr;
  /** Replace the PR's body (open-pr, each time it pushes: the body follows the branch). */
  setBody(n: number, body: string): ForgePr;
  markReady(n: number, key?: string): ForgePr;
  /** Return the PR to draft (mark-ready's undo, SPEC §8). */
  markDraft(n: number, key?: string): ForgePr;
  /** Mark the PR merged (the world's side). */
  merge(n: number): ForgePr;
  /** Add a comment (the world's side); returns it with its id. */
  comment(n: number, text: string, author?: string): ForgeComment;
  resolve(n: number, id: string): ForgePr;
  /** The CI results the forge knows for PR n, each tagged with the commit it ran on (`pr-ci-passed`); none for no PR. */
  ci(n: number): ForgeCiRun[];
  /**
   * PR n's head commit when the forge reads it with the PR's CI (GitHub); undefined when it keeps none (the local
   * forge, whose PR head is its branch on the remote) or for no PR.
   */
  ciHead(n: number): string | undefined;
  /** The failed log text of a run (a GitHub Actions job's `--log-failed`); undefined when there is none. */
  ciLog(n: number, run: ForgeCiRun): string | undefined;
}
