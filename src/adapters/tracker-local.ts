/**
 * The local tracker (SPEC §3 `tracker: { kind: local, dir: issues }`): one JSON file per issue,
 * `<repo>/<dir>/<n>.json`, holding `{ title, body, labels, assignee, comments }`. The number is the file name.
 * Written only by the `label` door and by tests (the world).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { formatZodError } from "../schema/index.ts";
import { writeFileAtomic } from "../util/fs.ts";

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

/** One issue file as read: the issue, or why it is malformed (a malformed issue is skipped, never fatal; SPEC §12). */
export type TrackerRead = { ok: true; issue: TrackerIssue } | { ok: false; number: number; file: string; error: string };

const FILE_RE = /^([1-9][0-9]*)\.json$/;

export class LocalTracker {
  constructor(readonly dir: string) {}

  /** The tracker of a repo, from its repo.yaml `tracker.dir`. */
  static of(repo: string, tracker: { dir: string }): LocalTracker {
    return new LocalTracker(join(repo, tracker.dir));
  }

  path(n: number): string {
    return join(this.dir, `${n}.json`);
  }

  /** Every issue file, by number, malformed ones included as errors. */
  list(): TrackerRead[] {
    if (!existsSync(this.dir)) return [];
    return readdirSync(this.dir)
      .map((f) => FILE_RE.exec(f))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b)
      .map((n) => this.read(n)!);
  }

  /** One issue; undefined when there is no file. */
  read(n: number): TrackerRead | undefined {
    const file = this.path(n);
    if (!existsSync(file)) return undefined;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      return { ok: false, number: n, file, error: "not JSON" };
    }
    const r = TrackerIssueFile.safeParse(raw);
    if (!r.success) return { ok: false, number: n, file, error: formatZodError(r.error) };
    return { ok: true, issue: { number: n, ...r.data } };
  }

  /** One issue, throwing when it is missing or malformed. */
  get(n: number): TrackerIssue {
    const r = this.read(n);
    if (!r) throw new Error(`no issue #${n} in ${this.dir}`);
    if (!r.ok) throw new Error(`issue #${n} is malformed: ${r.error}`);
    return r.issue;
  }

  write(n: number, issue: z.input<typeof TrackerIssueFile>): TrackerIssue {
    const parsed = TrackerIssueFile.parse(issue);
    writeFileAtomic(this.path(n), `${JSON.stringify(parsed, null, 2)}\n`);
    return { number: n, ...parsed };
  }

  /** Add a label unless it is there. */
  addLabel(n: number, label: string): TrackerIssue {
    const { number: _, ...i } = this.get(n);
    return i.labels.includes(label) ? { number: n, ...i } : this.write(n, { ...i, labels: [...i.labels, label] });
  }

  addComment(n: number, text: string): TrackerIssue {
    const { number: _, ...i } = this.get(n);
    return this.write(n, { ...i, comments: [...i.comments, text] });
  }
}
