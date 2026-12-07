/**
 * The github forge (SPEC §8.2, rulings R10, R12): the PRs of one GitHub repository, through `gh` as the user's own
 * login. Nothing is kept in the state: the issue and the door keys that acted on a PR live in a hidden marker at the
 * end of its body (`<!-- flaiwheel: issue=issue-12 keys=a,b -->`), and every body flaiwheel sets keeps it. `body` is
 * the text without the marker. An issue's PR is found by its head branch, `story/<issue>`.
 *
 * PR comments are the PR's review threads (id: the thread's node id; text and author: its first comment; resolved:
 * GitHub's Resolve); conversation comments are not read. Merging, commenting and resolving are the world's side,
 * which on GitHub is a person on GitHub: those methods throw (and `flaiwheel world` refuses before reaching them).
 *
 * Reads are cached per instance (the runtime builds the adapters afresh each tick, src/runtime/repo.ts), and the
 * forge's own writes update or drop what they change, so a tick never reads its own writes stale.
 */
import { ForgeComment, ForgePr, type Forge, type NewPr } from "./forge.ts";
import { GhError, type Gh } from "./gh.ts";

/** The fields `gh pr view`/`gh pr list` are asked for. */
const PR_FIELDS = "number,title,body,state,isDraft,headRefName,baseRefName,labels";

/** How many PRs of one head branch are read (an issue has one, or a few after closed ones). */
const LIST_LIMIT = 100;

const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { id isResolved comments(first: 1) { nodes { author { login } body } } }
      }
    }
  }
}`;

/** A PR as gh's `--json` gives the fields above. */
interface GhPr {
  number: number;
  title: string;
  body: string;
  state: string;
  isDraft: boolean;
  headRefName: string;
  baseRefName: string;
  labels: { name: string }[];
}

interface GhThreads {
  repository: {
    pullRequest: {
      reviewThreads: {
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
        nodes: { id: string; isResolved: boolean; comments: { nodes: { author: { login: string } | null; body: string }[] } }[];
      };
    } | null;
  } | null;
}

/** The marker, last in the body (with the newline before it, when there is text). */
const MARKER_RE = /(?:^|\n)<!-- flaiwheel: issue=(\S+) keys=(\S*) -->\s*$/;

export interface Marked {
  /** The body without the marker. */
  body: string;
  issue?: string;
  keys: string[];
}

/** Split a PR body into its visible text and the marker's issue and keys (none: no marker). */
export function parseMarker(text: string): Marked {
  const body = text.replace(/\r\n/g, "\n");
  const m = MARKER_RE.exec(body);
  if (!m) return { body, keys: [] };
  return { body: body.slice(0, m.index), issue: m[1]!, keys: m[2]!.split(",").filter(Boolean) };
}

/** The body flaiwheel sets: the visible text, then the marker on its own last line. */
export function withMarker(body: string, issue: string, keys: readonly string[]): string {
  for (const v of [issue, ...keys]) {
    if (!/^[^\s,]+$/.test(v) || v.includes("--")) throw new Error(`github forge: ${JSON.stringify(v)} can't go in the PR marker`);
  }
  const marker = `<!-- flaiwheel: issue=${issue} keys=${keys.join(",")} -->`;
  return body === "" ? marker : `${body}\n${marker}`;
}

function stateOf(s: string): ForgePr["state"] {
  switch (s.toUpperCase()) {
    case "OPEN":
      return "open";
    case "MERGED":
      return "merged";
    case "CLOSED":
      return "closed";
    default:
      throw new Error(`github forge: unknown PR state ${JSON.stringify(s)}`);
  }
}

const STORY_PREFIX = "story/";

/** gh's words for a PR number that doesn't exist (`gh pr view`). */
const NO_PR_RE = /Could not resolve to a PullRequest|no pull requests found/i;

export class GithubForge implements Forge {
  private readonly owner: string;
  private readonly name: string;
  /** Full PRs by number (with review threads). */
  private readonly prs = new Map<number, ForgePr>();
  /** The PRs of a head branch, newest first, as `gh pr list` gave them (without threads). */
  private readonly byBranch = new Map<string, GhPr[]>();

  /** `repo`: `<owner>/<name>`; `state`: the state folder (SPEC §13): unused, the github forge keeps nothing there. */
  constructor(
    readonly repo: string,
    readonly gh: Gh,
    readonly state?: string,
  ) {
    const [owner = "", name = ""] = repo.split("/");
    this.owner = owner;
    this.name = name;
  }

  read(n: number): ForgePr | undefined {
    const cached = this.prs.get(n);
    if (cached) return cached;
    let raw: GhPr;
    try {
      raw = this.gh.json<GhPr>(["pr", "view", String(n), "--repo", this.repo, "--json", PR_FIELDS]);
    } catch (err) {
      if (err instanceof GhError && NO_PR_RE.test(err.stderr)) return undefined;
      throw err;
    }
    return this.complete(raw);
  }

  /** The issue's PR: among those whose head branch is `story/<issue>`, the newest not closed, else the newest. */
  forIssue(issue: string): ForgePr | undefined {
    const rows = this.branchPrs(`${STORY_PREFIX}${issue}`);
    const row = rows.find((p) => stateOf(p.state) !== "closed") ?? rows[0];
    if (!row) return undefined;
    return this.prs.get(row.number) ?? this.complete(row);
  }

  /** Open a draft PR, its body carrying the marker with the opening key. */
  open(input: NewPr): ForgePr {
    const { key, ...rest } = input;
    const out = this.gh.run(
      ["pr", "create", "--repo", this.repo, "--draft", "--head", input.branch, "--base", input.base, "--title", input.title, "--body-file", "-"],
      { input: withMarker(input.body, input.issue, [key]) },
    );
    const m = /\/pull\/([1-9][0-9]*)\s*$/.exec(out.trim());
    if (!m) throw new Error(`github forge: gh pr create gave no PR URL: ${out.trim().slice(0, 200)}`);
    const pr = ForgePr.parse({ number: Number(m[1]), ...rest, state: "open", draft: true, labels: [], comments: [], keys: [key] });
    this.prs.set(pr.number, pr);
    // the new PR heads the branch's listing: a list asked right after a create may not show it yet
    const row: GhPr = { number: pr.number, title: pr.title, body: "", state: "OPEN", isDraft: true, headRefName: pr.branch, baseRefName: pr.base, labels: [] };
    this.byBranch.set(input.branch, [row, ...(this.byBranch.get(input.branch) ?? []).filter((p) => p.number !== pr.number)]);
    return pr;
  }

  addKey(n: number, key: string): ForgePr {
    const pr = this.get(n);
    return pr.keys.includes(key) ? pr : this.edit(pr, pr.body, [...pr.keys, key]);
  }

  setBody(n: number, body: string): ForgePr {
    const pr = this.get(n);
    return pr.body === body ? pr : this.edit(pr, body, pr.keys);
  }

  /** The key first (a replay can then tell its own work), then the PR ready. */
  markReady(n: number, key?: string): ForgePr {
    return this.setDraft(n, false, key);
  }

  markDraft(n: number, key?: string): ForgePr {
    return this.setDraft(n, true, key);
  }

  merge(n: number): ForgePr {
    throw new Error(`github forge: merging is the world's on GitHub (flaiwheel never merges PR #${n})`);
  }

  comment(n: number, _text: string, _author?: string): ForgeComment {
    throw new Error(`github forge: PR comments are the world's on GitHub (review PR #${n} there)`);
  }

  resolve(n: number, id: string): ForgePr {
    throw new Error(`github forge: resolving is the world's on GitHub (resolve ${id} on PR #${n} there)`);
  }

  // --- inside ---------------------------------------------------------------------------------------------

  private get(n: number): ForgePr {
    const pr = this.read(n);
    if (!pr) throw new Error(`no PR #${n} in ${this.repo}`);
    return pr;
  }

  private branchPrs(branch: string): GhPr[] {
    let rows = this.byBranch.get(branch);
    if (!rows) {
      rows = this.gh
        .json<GhPr[]>(["pr", "list", "--repo", this.repo, "--head", branch, "--state", "all", "--json", PR_FIELDS, "--limit", String(LIST_LIMIT)])
        .filter((p) => p.headRefName === branch)
        .sort((a, b) => b.number - a.number);
      this.byBranch.set(branch, rows);
    }
    return rows;
  }

  /** A PR from gh's fields and its review threads; cached. */
  private complete(raw: GhPr): ForgePr {
    const marked = parseMarker(raw.body ?? "");
    const head = raw.headRefName;
    const pr = ForgePr.parse({
      number: raw.number,
      issue: marked.issue ?? (head.startsWith(STORY_PREFIX) && head.length > STORY_PREFIX.length ? head.slice(STORY_PREFIX.length) : head),
      branch: head,
      base: raw.baseRefName,
      title: raw.title,
      body: marked.body,
      state: stateOf(raw.state),
      draft: raw.isDraft,
      labels: raw.labels.map((l) => l.name),
      comments: this.threads(raw.number),
      keys: marked.keys,
    });
    this.prs.set(pr.number, pr);
    return pr;
  }

  /** The PR's review threads as PR comments, every page. */
  private threads(n: number): ForgeComment[] {
    const out: ForgeComment[] = [];
    let after: string | null = null;
    for (;;) {
      const vars: Record<string, string | number> = { owner: this.owner, name: this.name, number: n };
      if (after !== null) vars.after = after;
      const data: GhThreads = this.gh.graphql<GhThreads>(THREADS_QUERY, vars);
      const page = data.repository?.pullRequest?.reviewThreads;
      if (!page) throw new Error(`github forge: no review threads for PR #${n} in ${this.repo}`);
      for (const t of page.nodes) {
        const first = t.comments.nodes[0];
        out.push(
          ForgeComment.parse({
            id: t.id,
            author: first?.author?.login || "ghost",
            text: first?.body?.trim() ? first.body : "(no text)",
            resolved: t.isResolved,
          }),
        );
      }
      if (!page.pageInfo.hasNextPage || !page.pageInfo.endCursor) return out;
      after = page.pageInfo.endCursor;
    }
  }

  /** Set the PR's body (visible text and keys) with one `gh pr edit`; the cache gets what was written. */
  private edit(pr: ForgePr, body: string, keys: string[]): ForgePr {
    this.gh.run(["pr", "edit", String(pr.number), "--repo", this.repo, "--body-file", "-"], { input: withMarker(body, pr.issue, keys) });
    return this.remember({ ...pr, body, keys });
  }

  private setDraft(n: number, draft: boolean, key?: string): ForgePr {
    const pr = key ? this.addKey(n, key) : this.get(n);
    if (pr.draft === draft) return pr;
    this.gh.run(["pr", "ready", String(n), "--repo", this.repo, ...(draft ? ["--undo"] : [])]);
    return this.remember({ ...pr, draft });
  }

  /**
   * Cache a PR after the forge's own write. The branch listing may keep its old fields: `forIssue` only picks the
   * number from it (by state, which no write here changes) and serves the PR from this cache.
   */
  private remember(pr: ForgePr): ForgePr {
    const next = ForgePr.parse(pr);
    this.prs.set(next.number, next);
    return next;
  }
}
