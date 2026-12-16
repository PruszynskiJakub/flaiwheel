/**
 * The local tracker (SPEC §3 `tracker: { kind: local, dir: issues }`): one JSON file per issue,
 * `<repo>/<dir>/<n>.json`, holding `{ title, body, labels, assignee, comments, closed? }`, each comment
 * `{ author, text }`. The number is the file name. Written only by the `comment` action and by the world (`world
 * merge` closes the issue a PR body names, as GitHub does; tests).
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { formatZodError, VISIBLE_LABEL } from "../schema/index.ts";
import { writeFileAtomic } from "../util/fs.ts";
import { TrackerIssueFile, type IssueComment, type Tracker, type TrackerIssue, type TrackerRead } from "./tracker.ts";

export { TrackerIssueFile, type IssueComment, type TrackerIssue, type TrackerRead };

const FILE_RE = /^([1-9][0-9]*)\.json$/;

function isVisible(issue: TrackerIssue): boolean {
  return issue.closed !== true && issue.labels.includes(VISIBLE_LABEL);
}

export class LocalTracker implements Tracker {
  constructor(readonly dir: string) {}

  /** The tracker of a repo, from its repo.yaml `tracker.dir`. */
  static of(repo: string, tracker: { dir: string }): LocalTracker {
    return new LocalTracker(join(repo, tracker.dir));
  }

  path(n: number): string {
    return join(this.dir, `${n}.json`);
  }

  private listedWhole = false;

  /**
   * Every visible issue's file, by number, and every malformed file as an error (its labels can't be read: it is
   * there, not gone). No folder lists nothing and is not a whole list: a folder gone or misnamed withdraws nothing.
   */
  list(): TrackerRead[] {
    this.listedWhole = false;
    if (!existsSync(this.dir)) return [];
    const out = readdirSync(this.dir)
      .map((f) => FILE_RE.exec(f))
      .filter((m): m is RegExpExecArray => m !== null)
      .map((m) => Number(m[1]))
      .sort((a, b) => a - b)
      .map((n) => this.read(n)!)
      .filter((r) => !r.ok || isVisible(r.issue));
    this.listedWhole = true;
    return out;
  }

  /** Whether the latest `list()` read the folder: an issue whose file is not in it is gone (SPEC §12 step 1). */
  whole(): boolean {
    return this.listedWhole;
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

  /** Add a label unless it is there (the world's side: tests). */
  addLabel(n: number, label: string): TrackerIssue {
    const { number: _, ...i } = this.get(n);
    return i.labels.includes(label) ? { number: n, ...i } : this.write(n, { ...i, labels: [...i.labels, label] });
  }

  /** Close the issue (the world's side): it leaves the list. */
  close(n: number): TrackerIssue {
    const { number: _, ...i } = this.get(n);
    return this.write(n, { ...i, closed: true });
  }

  /** Post one comment as `author`. */
  comment(n: number, text: string, author: string): IssueComment {
    const { number: _, ...i } = this.get(n);
    const made: IssueComment = { author, text };
    this.write(n, { ...i, comments: [...i.comments, made] });
    return made;
  }
}
