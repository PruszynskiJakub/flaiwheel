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
}
