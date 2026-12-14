/**
 * The github forge (SPEC §8.2, rulings R10, R12): the PRs of one GitHub repository, through `gh` as the user's own
 * login. Nothing is kept in the state: the issue and the action keys that acted on a PR live in a hidden marker at the
 * end of its body (`<!-- flaiwheel: issue=issue-12 keys=a,b -->`), and every body flaiwheel sets keeps it. `body` is
 * the text without the marker. An issue's PR is found by its head branch, `story/<issue>`.
 *
 * PR comments are the PR's review threads (id: the thread's node id; text and author: its first comment; resolved:
 * GitHub's Resolve; path, line (else the original line), outdated and the later comments as replies, ruling R15);
 * conversation comments are not read. Merging, commenting and resolving are the world's side,
 * which on GitHub is a person on GitHub: those methods throw (and `flaiwheel world` refuses before reaching them).
 *
 * CI (SPEC §8.2 "CI.", rulings C1–C8) is the head commit's `statusCheckRollup`, read in the same query: each check
 * run and each commit status, tagged with the commit it ran on, paged past 100, a re-run counted once. A GitHub Actions
 * job's failed log is `gh run view --job <id> --log-failed`, or its whole log while its workflow run is still in
 * progress, asked only for a failed run (the reader keeps it in the state).
 *
 * Reads are cached per instance (the runtime builds the adapters afresh each tick, src/runtime/repo.ts), and the
 * forge's own writes update or drop what they change, so a tick never reads its own writes stale. Reads are batched:
 * the first `forIssue` of an instance reads the PRs of every issue open in the state (a journal without
 * `issue.closed`) in one aliased GraphQL query (25 branches a query), review threads included, so a tick's PR reads
 * cost one `gh` call, not one or two per issue.
 */
import { readFileSync } from "node:fs";
import { statePaths } from "../util/fs.ts";
import { ForgeCiRun, ForgeComment, ForgePr, type Forge, type NewPr } from "./forge.ts";
import { GhError, type Gh } from "./gh.ts";
import { knownIssuesIn } from "./journals.ts";

/** The fields `gh pr list` is asked for (the fallback listing of one head branch, below). */
const PR_FIELDS = "number,title,body,state,isDraft,headRefName,baseRefName,labels";

/** How many PRs of one head branch the fallback listing reads (an issue has one, or a few after closed ones). */
const LIST_LIMIT = 100;

/** A review thread as read (ruling R15): its position, whether outdated, and its comments, the first and the replies. */
const THREAD_NODE = "id isResolved isOutdated path line originalLine comments(first: 30) { nodes { author { login } body } }";

/**
 * The head commit's CI (SPEC §8.2 "CI."): its sha and 100 results of its `statusCheckRollup` (null when the commit has
 * none), each a check run or a commit status, from `after` on (more are paged with `CI_PAGE_QUERY`). A check run's
 * `databaseId` is its GitHub Actions job id when its check suite belongs to a workflow run; a re-run gets a larger one.
 */
const ciNode = (after: string) =>
  `commits(last: 1) { nodes { commit { oid statusCheckRollup { contexts(first: 100${after}) { pageInfo { hasNextPage endCursor } nodes { __typename ` +
  "... on CheckRun { name status conclusion detailsUrl databaseId checkSuite { workflowRun { databaseId event workflow { name } } } } " +
  "... on StatusContext { context state targetUrl } } } } } } }";
const CI_NODE = ciNode("");

/** A PR as read, with its first 100 review threads (more are paged with `THREADS_QUERY`) and its head's CI. */
const PR_NODE = `number title body state isDraft headRefName baseRefName labels(first: 100) { nodes { name } } reviewThreads(first: 100) { pageInfo { hasNextPage endCursor } nodes { ${THREAD_NODE} } } ${CI_NODE}`;

/**
 * How many head branches one query asks about: one alias each. 25 aliases x 3 PRs x (100 labels + 100 threads x 30
 * comments + 1 head commit x 100 CI results) stays under GitHub's 500,000-node limit per query (about 240,000).
 */
export const BRANCHES_PER_QUERY = 25;
/** The newest PRs of a head branch the batched query reads; when all are closed and there are more, the fallback lists them all. */
const PRS_PER_BRANCH = 3;

/**
 * The PRs of several head branches in one query: one aliased `pullRequests(headRefName:)` per branch, newest first,
 * every state, each with its review threads. Branch names go in as JSON string literals, which GraphQL reads the
 * same way, so no branch name can break the query.
 */
export function branchesQuery(branches: readonly string[]): string {
  const fields = branches.map(
    (b, i) =>
      `b${i}: pullRequests(headRefName: ${JSON.stringify(b)}, first: ${PRS_PER_BRANCH}, orderBy: { field: CREATED_AT, direction: DESC }) { pageInfo { hasNextPage } nodes { ${PR_NODE} } }`,
  );
  return `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) { ${fields.join(" ")} } }`;
}

/** One PR by number, with its review threads. */
const PR_QUERY = `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${PR_NODE} } } }`;

/** One PR's head CI alone, for a PR this instance knows without it (opened here, or listed by `gh pr list`). */
const CI_QUERY = `query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${CI_NODE} } } }`;

/** A PR head's CI results from a cursor on (past the first 100 a PR query gives). */
const CI_PAGE_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { ${ciNode(", after: $after")} } } }`;

/** A PR's review threads from a cursor on (past the first 100 a PR query gives). */
const THREADS_QUERY = `query($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { ${THREAD_NODE} }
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

interface GhThread {
  id: string;
  isResolved: boolean;
  isOutdated?: boolean | null;
  path?: string | null;
  line?: number | null;
  originalLine?: number | null;
  comments: { nodes: { author: { login: string } | null; body: string }[] };
}

interface GhThreadPage {
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
  nodes: GhThread[];
}

/** One result of a commit's `statusCheckRollup`: a check run or a commit status. */
export type GqlCiContext =
  | {
      __typename: "CheckRun";
      name: string;
      status: string;
      conclusion?: string | null;
      detailsUrl?: string | null;
      databaseId?: number | null;
      checkSuite?: { workflowRun?: { databaseId?: number | null; event?: string | null; workflow?: { name?: string | null } | null } | null } | null;
    }
  | { __typename: "StatusContext"; context: string; state: string; targetUrl?: string | null };

interface GqlHeadCommit {
  commit: {
    oid: string;
    statusCheckRollup?: { contexts: { pageInfo?: { hasNextPage: boolean; endCursor?: string | null }; nodes: (GqlCiContext | null)[] } } | null;
  };
}

/** A PR as the GraphQL queries above give it. */
interface GqlPr {
  number: number;
  title: string;
  body: string;
  state: string;
  isDraft: boolean;
  headRefName: string;
  baseRefName: string;
  labels: { nodes: { name: string }[] };
  reviewThreads: GhThreadPage;
  commits?: { nodes: (GqlHeadCommit | null)[] } | null;
}

interface GhThreads {
  repository: { pullRequest: { reviewThreads: GhThreadPage } | null } | null;
}

interface GqlPrByNumber {
  repository: { pullRequest: GqlPr | null } | null;
}

interface GqlCiByNumber {
  repository: { pullRequest: Pick<GqlPr, "commits"> | null } | null;
}

interface GqlPrsByBranch {
  repository: Record<string, { pageInfo: { hasNextPage: boolean }; nodes: GqlPr[] } | undefined> | null;
}

/** A journal that closed its issue (SPEC §5 `issue.closed`): a closed issue's PR is not read ahead. */
const CLOSED_RE = /"kind":\s*"issue\.closed"/;

/** The issues with a journal in the state folder that are not closed. */
function openIssuesIn(state: string): string[] {
  const paths = statePaths(state);
  return knownIssuesIn(paths).filter((i) => {
    try {
      return !CLOSED_RE.test(readFileSync(paths.journal(i), "utf8"));
    } catch {
      return false;
    }
  });
}

/** A review thread as a PR comment (rulings R12, R15). */
export function threadComment(t: GhThread): ForgeComment {
  const [first, ...rest] = t.comments.nodes;
  const text = (c: { body: string } | undefined) => (c?.body?.trim() ? c.body : "(no text)");
  const line = t.line ?? t.originalLine ?? undefined;
  return ForgeComment.parse({
    id: t.id,
    author: first?.author?.login || "ghost",
    text: text(first),
    resolved: t.isResolved,
    ...(t.path ? { path: t.path } : {}),
    ...(line !== undefined && line > 0 ? { line } : {}),
    ...(t.isOutdated ? { outdated: true } : {}),
    ...(rest.length > 0 ? { replies: rest.map((c) => ({ author: c.author?.login || "ghost", text: text(c) })) } : {}),
  });
}

/** A check run concluded one of these passed (ruling C5); any other conclusion failed. */
const PASSED_CONCLUSIONS = new Set(["SUCCESS", "NEUTRAL", "SKIPPED"]);

/**
 * A rollup result as a CI run at `head` (SPEC §8.2 "CI.", ruling C5). A check run not `COMPLETED` is pending; one
 * concluded `SUCCESS`, `NEUTRAL` or `SKIPPED` passed; any other conclusion failed. A commit status `SUCCESS` passed,
 * `PENDING` or `EXPECTED` is pending, `FAILURE` or `ERROR` (or a state GitHub adds later) failed. A check run of a
 * workflow run (GitHub Actions) carries its job id, for its failed log. A node of a type not asked for is skipped.
 */
export function ciRun(head: string, node: GqlCiContext | null): ForgeCiRun | undefined {
  if (!node) return undefined;
  if (node.__typename === "CheckRun") {
    if (!node.name) return undefined;
    const completed = node.status?.toUpperCase() === "COMPLETED";
    const state = !completed ? "pending" : PASSED_CONCLUSIONS.has((node.conclusion ?? "").toUpperCase()) ? "passed" : "failed";
    const actions = node.checkSuite?.workflowRun != null && node.databaseId != null;
    return ForgeCiRun.parse({
      head,
      name: node.name,
      state,
      ...(node.detailsUrl ? { url: node.detailsUrl } : {}),
      ...(actions ? { job: String(node.databaseId) } : {}),
    });
  }
  if (node.__typename === "StatusContext") {
    if (!node.context) return undefined;
    const s = node.state?.toUpperCase();
    const state = s === "SUCCESS" ? "passed" : s === "PENDING" || s === "EXPECTED" ? "pending" : "failed";
    return ForgeCiRun.parse({ head, name: node.context, state, ...(node.targetUrl ? { url: node.targetUrl } : {}) });
  }
  return undefined;
}

/**
 * The CI runs at `head` from its rollup's results, every page (SPEC §8.2 "CI.": every run counts). A check run re-run
 * at the same commit stays in the rollup beside its new attempt: of the check runs with one name, workflow and event,
 * only the newest (the largest `databaseId`, else the last listed) counts, as `gh pr checks` does. A commit status is
 * listed once per context, its latest.
 */
export function ciRunsOf(head: string, nodes: readonly (GqlCiContext | null)[]): ForgeCiRun[] {
  const latest = new Map<string, { at: number; id: number; node: GqlCiContext }>();
  nodes.forEach((node, at) => {
    if (!node) return;
    const key =
      node.__typename === "CheckRun"
        ? `check\0${node.name}\0${node.checkSuite?.workflowRun?.workflow?.name ?? ""}\0${node.checkSuite?.workflowRun?.event ?? ""}`
        : node.__typename === "StatusContext"
          ? `status\0${node.context}`
          : undefined;
    if (key === undefined) return;
    const id = node.__typename === "CheckRun" ? (node.databaseId ?? -1) : -1;
    const had = latest.get(key);
    if (!had || id >= had.id) latest.set(key, { at: had?.at ?? at, id, node });
  });
  const out: ForgeCiRun[] = [];
  for (const { node } of [...latest.values()].sort((a, b) => a.at - b.at)) {
    const run = ciRun(head, node);
    if (run) out.push(run);
  }
  return out;
}

/** A PR node's head commit: its sha, and its rollup's first page of results with the cursor past it. */
function headCommitOf(node: Pick<GqlPr, "commits">): { oid: string; nodes: (GqlCiContext | null)[]; next?: string } | undefined {
  const last = node.commits?.nodes.at(-1)?.commit;
  if (!last?.oid) return undefined;
  const contexts = last.statusCheckRollup?.contexts;
  const next = contexts?.pageInfo?.hasNextPage && contexts.pageInfo.endCursor ? contexts.pageInfo.endCursor : undefined;
  return { oid: last.oid, nodes: [...(contexts?.nodes ?? [])], ...(next ? { next } : {}) };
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
  /** Whether this instance read ahead the PRs of the issues open in the state. */
  private readAheadDone = false;
  /** Full PRs by number (with review threads). */
  private readonly prs = new Map<number, ForgePr>();
  /** The head commit and its CI runs by PR number, from the same GraphQL read as the PR (none: the PR shows no commit). */
  private readonly ciByPr = new Map<number, { head: string; runs: ForgeCiRun[] } | undefined>();
  /** The PRs of a head branch, newest first, as `gh pr list` gave them (without threads). */
  private readonly byBranch = new Map<string, GhPr[]>();

  /**
   * `repo`: `<owner>/<name>`; `state`: the state folder (SPEC §13). The github forge keeps nothing there; it reads
   * which issues are open, to read their PRs in one query.
   */
  constructor(
    readonly repo: string,
    readonly gh: Gh,
    readonly state?: string,
  ) {
    const [owner = "", name = ""] = repo.split("/");
    this.owner = owner;
    this.name = name;
  }

  /** The PR numbered `n`. An instance's first read reads ahead the PRs of the issues open in the state; `n` is often one. */
  read(n: number): ForgePr | undefined {
    if (!this.prs.has(n) && !this.readAheadDone && this.state !== undefined) this.readAhead();
    const cached = this.prs.get(n);
    if (cached) return cached;
    let data: GqlPrByNumber;
    try {
      data = this.gh.graphql<GqlPrByNumber>(PR_QUERY, { owner: this.owner, name: this.name, number: n });
    } catch (err) {
      if (err instanceof GhError && NO_PR_RE.test(err.stderr)) return undefined;
      throw err;
    }
    if (!data.repository) throw new Error(`github forge: no repository ${this.repo}`);
    const node = data.repository.pullRequest;
    return node ? this.fromNode(node) : undefined;
  }

  /** The issue's PR: among those whose head branch is `story/<issue>`, the newest not closed, else the newest. */
  forIssue(issue: string): ForgePr | undefined {
    const branch = `${STORY_PREFIX}${issue}`;
    if (!this.byBranch.has(branch)) this.readAhead(branch);
    const rows = this.branchPrs(branch);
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

  /**
   * The CI runs of PR `n`'s head commit (SPEC §8.2 "CI."), from the read that gave the PR: no extra gh call when the
   * PR came from the batched query or a read by number. A PR known otherwise (opened by this instance, or listed by
   * `gh pr list`) has its head's CI read once, alone. None for a PR that does not exist.
   */
  ci(n: number): ForgeCiRun[] {
    return this.headCi(n)?.runs ?? [];
  }

  /** PR `n`'s head commit, from the read that gave its CI. */
  ciHead(n: number): string | undefined {
    return this.headCi(n)?.head;
  }

  /**
   * A failed GitHub Actions job's log (ruling C6): `gh run view --job <id> --log-failed`. That refuses while the job's
   * workflow run is still in progress, which under fail fast (C2) is the usual case when the first job fails, so then
   * the job's whole log is read instead (`gh api repos/<repo>/actions/jobs/<id>/logs`, served once the job completed).
   * None for a run without a job (a commit status, a check run of another app) or when both fail.
   */
  ciLog(_n: number, run: ForgeCiRun): string | undefined {
    if (run.job === undefined || !/^[0-9]+$/.test(run.job)) return undefined;
    try {
      return this.gh.run(["run", "view", "--repo", this.repo, "--job", run.job, "--log-failed"]);
    } catch {
      // the workflow run is still in progress, or gh failed: the job's own log
    }
    try {
      return this.gh.run(["api", `repos/${this.repo}/actions/jobs/${run.job}/logs`]);
    } catch {
      return undefined;
    }
  }

  /** PR `n`'s head commit and its CI, read once (see `ci`); undefined for a PR that does not exist or shows no commit. */
  private headCi(n: number): { head: string; runs: ForgeCiRun[] } | undefined {
    if (!this.ciByPr.has(n) && !this.prs.has(n)) this.read(n);
    if (!this.ciByPr.has(n)) {
      let data: GqlCiByNumber;
      try {
        data = this.gh.graphql<GqlCiByNumber>(CI_QUERY, { owner: this.owner, name: this.name, number: n });
      } catch (err) {
        if (err instanceof GhError && NO_PR_RE.test(err.stderr)) return undefined;
        throw err;
      }
      if (!data.repository) throw new Error(`github forge: no repository ${this.repo}`);
      const node = data.repository.pullRequest;
      this.ciByPr.set(n, node ? this.ciOf(n, node) : undefined);
    }
    return this.ciByPr.get(n);
  }

  /** A PR node's head commit and its CI runs, the rollup paged on past the first 100 results. */
  private ciOf(n: number, node: Pick<GqlPr, "commits">, fresh = 0): { head: string; runs: ForgeCiRun[] } | undefined {
    const first = headCommitOf(node);
    if (!first) return undefined;
    const nodes = first.nodes;
    let after = first.next;
    while (after !== undefined) {
      const data = this.gh.graphql<GqlCiByNumber>(CI_PAGE_QUERY, { owner: this.owner, name: this.name, number: n, after });
      const page = data.repository?.pullRequest ? headCommitOf(data.repository.pullRequest) : undefined;
      if (!page) throw new Error(`github forge: no CI page for PR #${n} in ${this.repo}`);
      // the head moved between the pages: what was read is of an older commit, so read the new head afresh
      if (page.oid !== first.oid) {
        if (fresh > 2) throw new Error(`github forge: PR #${n}'s head keeps moving while its CI is read`);
        const again = this.gh.graphql<GqlCiByNumber>(CI_QUERY, { owner: this.owner, name: this.name, number: n }).repository?.pullRequest;
        return again ? this.ciOf(n, again, fresh + 1) : undefined;
      }
      nodes.push(...page.nodes);
      after = page.next;
    }
    return { head: first.oid, runs: ciRunsOf(first.oid, nodes) };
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

  /**
   * Read `branch`'s PRs, and on an instance's first read those of every (other) issue open in the state, in one
   * aliased query per 25 branches. A branch whose newest PRs are all closed while it has more is listed in full.
   */
  private readAhead(branch?: string): void {
    const want = branch !== undefined ? [branch] : [];
    if (!this.readAheadDone && this.state !== undefined) {
      this.readAheadDone = true;
      for (const issue of openIssuesIn(this.state)) {
        const b = `${STORY_PREFIX}${issue}`;
        if (b !== branch && !this.byBranch.has(b)) want.push(b);
      }
    }
    for (let at = 0; at < want.length; at += BRANCHES_PER_QUERY) {
      const chunk = want.slice(at, at + BRANCHES_PER_QUERY);
      const data = this.gh.graphql<GqlPrsByBranch>(branchesQuery(chunk), { owner: this.owner, name: this.name });
      if (!data.repository) throw new Error(`github forge: no repository ${this.repo}`);
      const repository = data.repository;
      chunk.forEach((b, i) => {
        const got = repository[`b${i}`];
        if (!got) throw new Error(`github forge: no answer for ${b} in ${this.repo}`);
        const nodes = got.nodes.filter((p) => p.headRefName === b).sort((x, y) => y.number - x.number);
        if (got.pageInfo.hasNextPage && nodes.every((p) => stateOf(p.state) === "closed")) return; // listed in full by branchPrs
        for (const node of nodes) if (!this.prs.has(node.number)) this.fromNode(node);
        this.byBranch.set(
          b,
          nodes.map((p) => ({ number: p.number, title: p.title, body: p.body, state: p.state, isDraft: p.isDraft, headRefName: p.headRefName, baseRefName: p.baseRefName, labels: p.labels.nodes })),
        );
      });
    }
  }

  /** A PR from a GraphQL node, its review threads paged on past the first 100, and its head's CI; cached. */
  private fromNode(node: GqlPr): ForgePr {
    this.ciByPr.set(node.number, this.ciOf(node.number, node));
    const threads = node.reviewThreads.nodes.map(threadComment);
    if (node.reviewThreads.pageInfo.hasNextPage && node.reviewThreads.pageInfo.endCursor) {
      threads.push(...this.threads(node.number, node.reviewThreads.pageInfo.endCursor));
    }
    return this.build({ ...node, labels: node.labels.nodes }, threads);
  }

  /** A PR from gh's `--json` fields and its review threads, every page; cached. */
  private complete(raw: GhPr): ForgePr {
    return this.build(raw, this.threads(raw.number, null));
  }

  private build(raw: GhPr, comments: ForgeComment[]): ForgePr {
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
      comments,
      keys: marked.keys,
    });
    this.prs.set(pr.number, pr);
    return pr;
  }

  /** The PR's review threads as PR comments, from `after` (null: the start) to the last page. */
  private threads(n: number, from: string | null): ForgeComment[] {
    const out: ForgeComment[] = [];
    let after = from;
    for (;;) {
      const vars: Record<string, string | number> = { owner: this.owner, name: this.name, number: n };
      if (after !== null) vars.after = after;
      const data: GhThreads = this.gh.graphql<GhThreads>(THREADS_QUERY, vars);
      const page = data.repository?.pullRequest?.reviewThreads;
      if (!page) throw new Error(`github forge: no review threads for PR #${n} in ${this.repo}`);
      out.push(...page.nodes.map(threadComment));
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
