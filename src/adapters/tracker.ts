/**
 * The tracker as the runtime and the vocabulary's IO halves use it (SPEC §3 `tracker:`): issues by number, read
 * and listed (a malformed issue is an error value, never fatal; SPEC §12), labels and comments added by the
 * `label` door. Built from repo.yaml `tracker.kind` (src/adapters/registry.ts); v1 has `local` only.
 */
import { z } from "zod";

export const TrackerIssueFile = z.strictObject({
  title: z.string().min(1),
  body: z.string().default(""),
  labels: z.array(z.string().min(1)).default([]),
  assignee: z.string().min(1).nullable().default(null),
  comments: z.array(z.string()).default([]),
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
  /** One issue; undefined when there is none. */
  read(n: number): TrackerRead | undefined;
  /** One issue, throwing when it is missing or malformed. */
  get(n: number): TrackerIssue;
  /** Add a label unless it is there. */
  addLabel(n: number, label: string): TrackerIssue;
  addComment(n: number, text: string): TrackerIssue;
}
