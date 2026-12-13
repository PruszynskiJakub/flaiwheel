/**
 * The tracker as the runtime and the vocabulary's IO halves use it (SPEC §3 `tracker:`): issues by number, read and
 * listed (a malformed issue is an error value, never fatal; SPEC §12), and comments, each with its author, posted by
 * the `comment` action (SPEC §8). Built from repo.yaml `tracker.kind` (src/adapters/registry.ts): `local` (one JSON file
 * per issue in the home) or `github` (through `gh`, ruling R10). The github tracker lists only open issues assigned
 * to the owner (repo.yaml `owner`, their GitHub login), never PRs (ruling R11); `read` and `get` read any issue by
 * number; `assignee` is the owner's login when the owner is among the assignees, else the first assignee. A known
 * issue missing from a whole list (`whole()`) has left the list and closes `withdrawn` (rebuild-rulings R18).
 */
import { z } from "zod";

/** One comment on an issue: who wrote it and its text. */
export const IssueComment = z.strictObject({
  author: z.string().min(1),
  text: z.string(),
});
export type IssueComment = z.infer<typeof IssueComment>;

export const TrackerIssueFile = z.strictObject({
  title: z.string().min(1),
  body: z.string().default(""),
  labels: z.array(z.string().min(1)).default([]),
  assignee: z.string().min(1).nullable().default(null),
  comments: z.array(IssueComment).default([]),
});
export type TrackerIssueFile = z.infer<typeof TrackerIssueFile>;

export interface TrackerIssue extends TrackerIssueFile {
  number: number;
}

/** One issue as read: the issue, or why it is malformed (a malformed issue is skipped, never fatal; SPEC §12). */
export type TrackerRead = { ok: true; issue: TrackerIssue } | { ok: false; number: number; file: string; error: string };

export interface Tracker {
  /** Every issue, by number, malformed ones included as errors. */
  list(): TrackerRead[];
  /**
   * Whether the latest `list()` was the tracker's whole list, so that a known issue missing from it has left the list
   * (SPEC §12 step 1, rebuild-rulings R18). False before any list, after one that failed, and for one that may be cut
   * short or holds an entry with no number: then nothing is taken as gone.
   */
  whole(): boolean;
  /** One issue; undefined when there is none. */
  read(n: number): TrackerRead | undefined;
  /** One issue, throwing when it is missing or malformed. */
  get(n: number): TrackerIssue;
  /** Post one comment on the issue as `author`; returns it. */
  comment(n: number, text: string, author: string): IssueComment;
}
