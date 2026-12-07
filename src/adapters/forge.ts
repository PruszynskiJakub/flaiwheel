/**
 * The forge as the runtime and the vocabulary's IO halves use it (SPEC §13): PRs by number and by issue, opened as
 * drafts, marked ready and returned to draft by doors, with the door keys that acted on them (for replay, SPEC §8); merged, commented
 * and resolved by the world. Built from repo.yaml `forge.kind` (src/adapters/registry.ts); v1 has `local` only.
 */
import { z } from "zod";

export const ForgeComment = z.strictObject({
  id: z.string().regex(/^c[1-9][0-9]*$/),
  /** Who wrote it; the world's comments are `someone`'s. */
  author: z.string().min(1).default("someone"),
  text: z.string().min(1),
  resolved: z.boolean(),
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
  /** The door key that opens it. */
  key: string;
}

export interface Forge {
  read(n: number): ForgePr | undefined;
  /** The issue's PR: the latest one not closed, else the latest. */
  forIssue(issue: string): ForgePr | undefined;
  /** Open a draft PR under the next free number. */
  open(input: NewPr): ForgePr;
  /** Record that a door key acted on the PR. */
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
