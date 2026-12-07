/**
 * The forge as the runtime and the vocabulary's IO halves use it (SPEC §13): PRs by number and by subject, opened
 * as drafts and marked ready by doors, with the door keys that acted on them (for replay, SPEC §8); merged,
 * commented and resolved by the world (and merged by the merge-into-parent door). Built from repo.yaml
 * `forge.kind` (src/adapters/registry.ts); v1 has `local` only.
 */
import { z } from "zod";

export const ForgeComment = z.strictObject({
  id: z.string().regex(/^c[1-9][0-9]*$/),
  text: z.string().min(1),
  resolved: z.boolean(),
});
export type ForgeComment = z.infer<typeof ForgeComment>;

export const ForgePr = z.strictObject({
  number: z.number().int().positive(),
  subject: z.string().min(1),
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
  subject: string;
  branch: string;
  base: string;
  title: string;
  body: string;
  /** The door key that opens it. */
  key: string;
}

export interface Forge {
  read(n: number): ForgePr | undefined;
  /** The subject's PR: the latest one not closed, else the latest. */
  forSubject(subject: string): ForgePr | undefined;
  /** Open a draft PR under the next free number. */
  open(input: NewPr): ForgePr;
  /** Record that a door key acted on the PR. */
  addKey(n: number, key: string): ForgePr;
  /** Replace the PR's body (open-pr, each time it pushes: the body follows the branch). */
  setBody(n: number, body: string): ForgePr;
  markReady(n: number, key?: string): ForgePr;
  /** Mark the PR merged; a door passes its key. */
  merge(n: number, key?: string): ForgePr;
  /** Add a comment; returns it with its id. */
  comment(n: number, text: string): ForgeComment;
  resolve(n: number, id: string): ForgePr;
}
