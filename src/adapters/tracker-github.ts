/**
 * The github tracker (SPEC §3, §8.2, rulings R10, R11): the issues of one GitHub repository, through `gh` as the
 * user's own login.
 *
 * - `list` is the open issues assigned to the owner (repo.yaml `owner`, their GitHub login), never a PR: an issue
 *   nobody gave flaiwheel is never observed. A malformed entry is a `TrackerRead` error, never fatal. `whole` says
 *   whether that list can be trusted to show an issue gone (closed or unassigned): a failed call, a list at the limit
 *   or an entry with no number can't.
 * - `read` and `get` read any issue by number, closed or assigned elsewhere too, as it is now (so a known issue that
 *   was unassigned is observed with its new assignee); a number that is no issue, or is a PR, reads as none.
 * - `assignee` is the owner's login when the owner is among the assignees, else the first assignee, else null.
 * - `comment` posts through `gh issue comment --body-file -`; GitHub records the comment as the gh login, so the
 *   comment returned names that login, not the `author` asked for.
 *
 * Reads are cached per instance (the runtime builds its adapters per command and per tick, src/runtime/repo.ts), and
 * the instance's own comment drops them. A failed gh call throws its `GhError`.
 */
import { z } from "zod";
import { formatZodError } from "../schema/index.ts";
import { GhError, type Gh } from "./gh.ts";
import { TrackerIssueFile, type IssueComment, type Tracker, type TrackerIssue, type TrackerRead } from "./tracker.ts";

/** The fields asked of gh, for `issue list` and `issue view` alike. */
const FIELDS = "number,title,body,labels,assignees,comments,url";

/** Open issues assigned to the owner a list asks for at most (gh's default is 30). */
const LIST_LIMIT = 1000;

/** An issue as gh's `--json` gives it; fields beyond these are ignored. */
const GhIssue = z.object({
  number: z.number().int().positive(),
  title: z.string(),
  body: z.string().nullable().optional(),
  labels: z.array(z.object({ name: z.string() })).default([]),
  assignees: z.array(z.object({ login: z.string() })).default([]),
  comments: z
    .array(
      z.object({
        // a deleted account's comment has no author: GitHub shows it as `ghost`
        author: z.object({ login: z.string() }).nullable().optional(),
        body: z.string().nullable().optional(),
      }),
    )
    .default([]),
  url: z.string().optional(),
});
type GhIssue = z.infer<typeof GhIssue>;

/** gh's message for a number the repository has no issue or PR for. */
const NOT_FOUND_RE = /Could not resolve to an issue or pull request/i;

/** A PR's URL; the issue endpoints may hand one back (a PR shares the issues' numbers). */
const isPullUrl = (url: string | undefined) => url !== undefined && /\/pull\/[0-9]+$/.test(url);

export class GithubTracker implements Tracker {
  private listed: TrackerRead[] | undefined;
  private listedWhole = false;
  private readonly reads = new Map<number, TrackerRead | undefined>();
  private login: string | undefined;

  /** `repo`: `<owner>/<name>`; `owner`: the owner's GitHub login (repo.yaml `owner`). */
  constructor(
    readonly repo: string,
    readonly gh: Gh,
    readonly owner: string,
  ) {}

  /** Where an issue lives, as `waiting.md` names a malformed one. */
  private where(n: number): string {
    return `${this.repo}#${n}`;
  }

  /** One gh issue as read, or why it is malformed. */
  private toRead(raw: unknown, fallback: number): TrackerRead {
    const num = typeof raw === "object" && raw !== null && "number" in raw && typeof raw.number === "number" ? raw.number : fallback;
    const g = GhIssue.safeParse(raw);
    if (!g.success) return { ok: false, number: num, file: this.where(num), error: formatZodError(g.error) };
    const f = TrackerIssueFile.safeParse(this.fileOf(g.data));
    if (!f.success) return { ok: false, number: num, file: this.where(num), error: formatZodError(f.error) };
    return { ok: true, issue: { number: g.data.number, ...f.data } };
  }

  private fileOf(g: GhIssue): z.input<typeof TrackerIssueFile> {
    const logins = g.assignees.map((a) => a.login);
    return {
      title: g.title,
      body: lf(g.body ?? ""),
      labels: g.labels.map((l) => l.name),
      assignee: logins.includes(this.owner) ? this.owner : (logins[0] ?? null),
      comments: g.comments.map((c) => ({ author: c.author?.login || "ghost", text: lf(c.body ?? "") })),
    };
  }

  /** The open issues assigned to the owner, by number, malformed ones included as errors; PRs left out. */
  list(): TrackerRead[] {
    if (this.listed) return this.listed;
    this.listedWhole = false;
    const raw = this.gh.json<unknown>([
      "issue", "list", "--repo", this.repo, "--assignee", this.owner, "--state", "open", "--limit", String(LIST_LIMIT), "--json", FIELDS,
    ]);
    if (!Array.isArray(raw)) throw new Error(`gh issue list gave no list for ${this.repo}`);
    const out = raw
      .filter((e) => !(typeof e === "object" && e !== null && isPullUrl((e as { url?: unknown }).url as string | undefined)))
      .map((e) => this.toRead(e, 0))
      .sort((a, b) => numberOf(a) - numberOf(b));
    for (const r of out) if (numberOf(r) > 0) this.reads.set(numberOf(r), r);
    this.listed = out;
    // at the limit the list may be cut short; an entry with no number can't say which issue it is
    this.listedWhole = raw.length < LIST_LIMIT && out.every((r) => numberOf(r) > 0);
    return out;
  }

  /**
   * Whether the latest `list()` is the whole list of open issues assigned to the owner: it succeeded, stayed under
   * the limit and every entry has a number. A known issue missing from it was closed or unassigned (rebuild-rulings R18).
   */
  whole(): boolean {
    return this.listed !== undefined && this.listedWhole;
  }

  /** One issue, open or closed, whoever it is assigned to; undefined when there is none (or it is a PR). */
  read(n: number): TrackerRead | undefined {
    if (this.reads.has(n)) return this.reads.get(n);
    let raw: unknown;
    try {
      raw = this.gh.json<unknown>(["issue", "view", String(n), "--repo", this.repo, "--json", FIELDS]);
    } catch (err) {
      if (err instanceof GhError && NOT_FOUND_RE.test(err.stderr)) {
        this.reads.set(n, undefined);
        return undefined;
      }
      throw err;
    }
    const pull = typeof raw === "object" && raw !== null && isPullUrl((raw as { url?: unknown }).url as string | undefined);
    const r = pull ? undefined : this.toRead(raw, n);
    this.reads.set(n, r);
    return r;
  }

  /** One issue, throwing when it is missing or malformed. */
  get(n: number): TrackerIssue {
    const r = this.read(n);
    if (!r) throw new Error(`no issue #${n} in ${this.repo}`);
    if (!r.ok) throw new Error(`issue #${n} is malformed: ${r.error}`);
    return r.issue;
  }

  /** Post one comment; GitHub records it as the gh login, which the returned comment names. */
  comment(n: number, text: string, _author: string): IssueComment {
    this.gh.run(["issue", "comment", String(n), "--repo", this.repo, "--body-file", "-"], { input: text });
    this.reads.delete(n);
    this.listed = undefined;
    return { author: this.ghLogin(), text };
  }

  /** The login gh is logged in as, asked once. */
  private ghLogin(): string {
    if (this.login === undefined) {
      // the comment is posted already: a failure here must not fail it, so the owner stands in
      try {
        const u = this.gh.json<{ login?: unknown }>(["api", "user"]);
        this.login = typeof u?.login === "string" && u.login !== "" ? u.login : this.owner;
      } catch {
        return this.owner;
      }
    }
    return this.login;
  }
}

/** GitHub keeps text typed on the web with CRLF line ends; flaiwheel reads LF (the comment action's replay compares text). */
const lf = (s: string) => s.replace(/\r\n/g, "\n");

const numberOf = (r: TrackerRead) => (r.ok ? r.issue.number : r.number);
