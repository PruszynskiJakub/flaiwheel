/**
 * A fake `gh` for tests (ruling R10): tests never call the real GitHub API. `fakeGh()` writes an executable script
 * `<dir>/bin/gh` that runs `runFakeGh` from this file over a JSON state file (`<dir>/state.json`: the repo's issues,
 * PRs with their review threads and conversation comments, the logged-in user), writes changes back, and records
 * every call in `<dir>/calls.jsonl` (`{ args, input }`). Point the code at it with `FLAIWHEEL_GH` (`fake.env`) or put
 * `fake.binDir` first on PATH.
 *
 * Table-driven: `HANDLERS` maps a subcommand (`issue list`, `pr ready`, `api graphql`, …) to a function of the parsed
 * arguments and the state. To support another subcommand or flag, add a handler or a GraphQL entry
 * (`GRAPHQL_HANDLERS`); don't change the existing ones' behaviour. Output shapes follow gh's `--json` output
 * (labels `[{ name }]`, assignees `[{ login }]`, comments `[{ author: { login }, body }]`).
 *
 * Canned failures: `state.failures` entries `{ match, stderr, code? }` make any call whose joined args contain
 * `match` exit with `code` (default 1) and `stderr`, before any handler runs (the call is still recorded).
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { makeTmp } from "./tmp.ts";

export interface FakeComment {
  author: string;
  body: string;
}

export interface FakeIssue {
  number: number;
  title: string;
  body: string;
  state: "OPEN" | "CLOSED";
  labels: string[];
  assignees: string[];
  comments: FakeComment[];
  /** A PR as the issue endpoints see it (GitHub's issues and PRs share numbers): its url is `/pull/<n>`. */
  pullRequest?: boolean;
}

export interface FakeThread {
  /** The review thread's node id, e.g. `PRRT_kwDOabc1`. */
  id: string;
  isResolved: boolean;
  comments: FakeComment[];
  /** Where it was made (ruling R15): the file, the line (null once outdated), the original line. */
  path?: string;
  line?: number | null;
  originalLine?: number;
  isOutdated?: boolean;
}

/**
 * A CI result on a PR's head commit, as GitHub's `statusCheckRollup` gives it (CI_NODE in src/adapters/forge-github.ts):
 * a check run (`workflowRun`: the GitHub Actions run it belongs to, its `databaseId` then the job id) or a commit status.
 */
export type FakeCiContext =
  | {
      __typename: "CheckRun";
      name: string;
      status: string;
      conclusion?: string | null;
      detailsUrl?: string | null;
      databaseId?: number;
      workflowRun?: number | null;
      /** The workflow's name and the run's event (a re-run keeps both). */
      workflow?: string;
      event?: string;
    }
  | { __typename: "StatusContext"; context: string; state: string; targetUrl?: string | null };

export interface FakePr {
  number: number;
  title: string;
  body: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  isDraft: boolean;
  headRefName: string;
  baseRefName: string;
  labels: string[];
  /** Review threads (what flaiwheel reads as PR comments, ruling R12). */
  threads: FakeThread[];
  /** Conversation comments (ignored by flaiwheel). */
  comments: FakeComment[];
  /** The head commit's sha (none: the PR shows no commit). */
  headOid?: string;
  /** The head commit's CI results (none or empty: its `statusCheckRollup` is null). */
  ci?: FakeCiContext[];
}

export interface FakeFailure {
  match: string;
  stderr: string;
  code?: number;
}

export interface FakeGhState {
  /** `<owner>/<name>`; a `--repo` naming another repo fails like gh does. */
  repo: string;
  /** The login `gh api user` gives. */
  user: string;
  defaultBranch: string;
  issues: FakeIssue[];
  prs: FakePr[];
  /** Issues and PRs share GitHub's numbers: the next one either gets. */
  nextNumber: number;
  failures: FakeFailure[];
  /** Review threads per page in the GraphQL answers that page them (GitHub's `first: 100`; set lower to test paging). */
  threadsPerPage?: number;
  /** CI results per page in the GraphQL answers that page them (GitHub's `first: 100`; set lower to test paging). */
  ciPerPage?: number;
  /**
   * A job's log by job id: `gh run view --job <id> --log-failed` and `gh api repos/<repo>/actions/jobs/<id>/logs` give
   * it; a job not here fails like gh does for a missing job.
   */
  jobLogs?: Record<string, string>;
  /** Job ids whose workflow run is still in progress: `gh run view --log-failed` refuses them, as gh does. */
  runsInProgress?: string[];
}

export interface FakeGhCall {
  args: string[];
  input: string;
}

export interface FakeGh {
  dir: string;
  /** The executable. */
  bin: string;
  /** Its folder, to put first on PATH (the file is named `gh`). */
  binDir: string;
  /** `{ FLAIWHEEL_GH: bin }`. */
  env: { FLAIWHEEL_GH: string };
  state(): FakeGhState;
  setState(state: FakeGhState): void;
  update(change: (state: FakeGhState) => void): FakeGhState;
  /** Every call so far, in order. */
  calls(): FakeGhCall[];
  cleanup(): void;
}

export function defaultFakeState(over: Partial<FakeGhState> = {}): FakeGhState {
  return { repo: "you/home", user: "you", defaultBranch: "main", issues: [], prs: [], nextNumber: 1, failures: [], ...over };
}

/** An issue with defaults (open, assigned to nobody). */
export function fakeIssue(number: number, over: Partial<FakeIssue> = {}): FakeIssue {
  return { number, title: `Issue ${number}`, body: "", state: "OPEN", labels: [], assignees: [], comments: [], ...over };
}

/** A PR with defaults (open draft from `story/issue-<number>`). */
export function fakePr(number: number, over: Partial<FakePr> = {}): FakePr {
  return {
    number,
    title: `PR ${number}`,
    body: "",
    state: "OPEN",
    isDraft: true,
    headRefName: `story/issue-${number}`,
    baseRefName: "main",
    labels: [],
    threads: [],
    comments: [],
    ...over,
  };
}

/** Make a fake gh in a fresh temp dir, its state `initial` over the defaults. */
export function fakeGh(initial: Partial<FakeGhState> = {}): FakeGh {
  const tmp = makeTmp("flaiwheel-fake-gh-");
  const dir = tmp.dir;
  const binDir = join(dir, "bin");
  mkdirSync(binDir);
  const bin = join(binDir, "gh");
  const stateFile = join(dir, "state.json");
  const callsFile = join(dir, "calls.jsonl");
  const start = defaultFakeState(initial);
  if (initial.nextNumber === undefined) {
    start.nextNumber = Math.max(0, ...start.issues.map((i) => i.number), ...start.prs.map((p) => p.number)) + 1;
  }
  writeFileSync(stateFile, JSON.stringify(start, null, 2));
  writeFileSync(callsFile, "");
  writeFileSync(
    bin,
    `#!${process.execPath}\nimport { runFakeGh } from ${JSON.stringify(import.meta.path)};\nprocess.exit(await runFakeGh(process.argv.slice(2), ${JSON.stringify(dir)}));\n`,
  );
  chmodSync(bin, 0o755);
  const read = (): FakeGhState => JSON.parse(readFileSync(stateFile, "utf8")) as FakeGhState;
  const write = (s: FakeGhState) => writeFileSync(stateFile, JSON.stringify(s, null, 2));
  return {
    dir,
    bin,
    binDir,
    env: { FLAIWHEEL_GH: bin },
    state: read,
    setState: write,
    update(change) {
      const s = read();
      change(s);
      write(s);
      return s;
    },
    calls: () =>
      readFileSync(callsFile, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as FakeGhCall),
    cleanup: tmp.cleanup,
  };
}

// --- the script's side ---------------------------------------------------------------------------------------

/** Parsed arguments: positionals, single flags (last wins) and repeated `-f`/`-F` fields. */
export interface FakeArgs {
  positional: string[];
  flags: Map<string, string | true>;
  /** `-f k=v` and `-F k=v`, in order: raw for `-f`, typed for `-F` (numbers, booleans, null). */
  fields: Map<string, unknown>;
  input: string;
}

export interface FakeResult {
  stdout?: string;
  stderr?: string;
  code?: number;
}

export type FakeHandler = (args: FakeArgs, state: FakeGhState) => FakeResult;

/** Flags that take no value. */
const BOOL_FLAGS = new Set(["--draft", "--undo", "--web", "--paginate", "--include", "--silent", "--log", "--log-failed", "--exit-status", "--verbose"]);
const ALIASES: Record<string, string> = { "-j": "--job", "-v": "--verbose", "-R": "--repo", "-b": "--body", "-t": "--title", "-B": "--base", "-H": "--head", "-q": "--jq", "-L": "--limit", "-s": "--state", "-a": "--assignee", "-l": "--label", "-F": "-F", "-f": "-f" };

export function parseFakeArgs(argv: string[], input: string): FakeArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  const fields = new Map<string, unknown>();
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i]!;
    if (!a.startsWith("-") || a === "-") {
      positional.push(a);
      continue;
    }
    let value: string | undefined;
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 0) {
      value = a.slice(eq + 1);
      a = a.slice(0, eq);
    }
    a = ALIASES[a] ?? a;
    if (BOOL_FLAGS.has(a)) {
      flags.set(a, true);
      continue;
    }
    value ??= argv[++i];
    if (value === undefined) throw new Error(`flag needs an argument: ${a}`);
    if (a === "-f" || a === "-F" || a === "--raw-field" || a === "--field") {
      const k = value.slice(0, value.indexOf("="));
      const v = value.slice(value.indexOf("=") + 1);
      fields.set(k, a === "-f" || a === "--raw-field" ? v : typed(v));
    } else flags.set(a, value);
  }
  return { positional, flags, fields, input };
}

function typed(v: string): unknown {
  if (v === "true") return true;
  if (v === "false") return false;
  if (v === "null") return null;
  if (/^-?[0-9]+$/.test(v)) return Number(v);
  return v;
}

const flag = (a: FakeArgs, name: string): string | undefined => {
  const v = a.flags.get(name);
  return typeof v === "string" ? v : undefined;
};

const ok = (value: unknown): FakeResult => ({ stdout: `${JSON.stringify(value)}\n` });
const text = (line: string): FakeResult => ({ stdout: `${line}\n` });
const fail = (stderr: string, code = 1): FakeResult => ({ stderr: `${stderr}\n`, code });
/** A GraphQL error as gh gives it: the response on stdout, `gh: <message>` on stderr, exit 1. */
const gqlError = (message: string): FakeResult => ({ stdout: `${JSON.stringify({ data: null, errors: [{ message }] })}\n`, stderr: `gh: ${message}\n`, code: 1 });

/** The text a `--body`/`--body-file -` pair gives. */
function bodyOf(a: FakeArgs): string | undefined {
  const file = flag(a, "--body-file");
  if (file !== undefined) return file === "-" ? a.input : readFileSync(file, "utf8");
  return flag(a, "--body");
}

function checkRepo(a: FakeArgs, s: FakeGhState): FakeResult | undefined {
  const repo = flag(a, "--repo");
  if (repo !== undefined && repo !== s.repo) return fail(`GraphQL: Could not resolve to a Repository with the name '${repo}'. (repository)`);
  return undefined;
}

const comment = (c: FakeComment) => ({ author: { login: c.author }, body: c.body });

/** An issue as gh's `--json` gives it, every field. */
function issueJson(s: FakeGhState, i: FakeIssue): Record<string, unknown> {
  return {
    number: i.number,
    title: i.title,
    body: i.body,
    state: i.state,
    labels: i.labels.map((name) => ({ name })),
    assignees: i.assignees.map((login) => ({ login })),
    comments: i.comments.map(comment),
    url: `https://github.com/${s.repo}/${i.pullRequest ? "pull" : "issues"}/${i.number}`,
  };
}

/** A PR as gh's `--json` gives it, every field (review threads are GraphQL only, as in gh). */
function prJson(s: FakeGhState, p: FakePr): Record<string, unknown> {
  return {
    number: p.number,
    title: p.title,
    body: p.body,
    state: p.state,
    isDraft: p.isDraft,
    headRefName: p.headRefName,
    baseRefName: p.baseRefName,
    labels: p.labels.map((name) => ({ name })),
    comments: p.comments.map(comment),
    url: `https://github.com/${s.repo}/pull/${p.number}`,
  };
}

/** Only the fields `--json` asked for (all when it asked none, which gh refuses; tests may not care). */
function pick(value: Record<string, unknown>, a: FakeArgs): Record<string, unknown> {
  const fields = flag(a, "--json");
  if (fields === undefined) return value;
  const out: Record<string, unknown> = {};
  for (const f of fields.split(",").filter(Boolean)) {
    if (!(f in value)) throw new Error(`Unknown JSON field: "${f}"`);
    out[f] = value[f];
  }
  return out;
}

function limit<T>(a: FakeArgs, list: T[]): T[] {
  const n = Number(flag(a, "--limit") ?? 30);
  return list.slice(0, n);
}

function numberArg(a: FakeArgs, at: number): number | undefined {
  const v = a.positional[at];
  if (v === undefined) return undefined;
  const m = /^#?([1-9][0-9]*)$/.exec(v) ?? /\/(?:issues|pull)\/([1-9][0-9]*)$/.exec(v);
  return m ? Number(m[1]) : undefined;
}

function issueOf(s: FakeGhState, n: number | undefined): FakeIssue | FakeResult {
  const i = s.issues.find((x) => x.number === n);
  return i ?? fail(`GraphQL: Could not resolve to an issue or pull request with the number of ${n}. (repository.issue)`);
}

function prOf(s: FakeGhState, a: FakeArgs, at: number): FakePr | FakeResult {
  const n = numberArg(a, at);
  const p = n !== undefined ? s.prs.find((x) => x.number === n) : s.prs.find((x) => x.headRefName === a.positional[at]);
  return p ?? fail(`no pull requests found for ${a.positional[at] ?? "the current branch"}`);
}

/** A review thread as the GraphQL queries ask for it (THREAD_NODE in src/adapters/forge-github.ts). */
const threadNode = (t: FakeThread) => ({
  id: t.id,
  isResolved: t.isResolved,
  isOutdated: t.isOutdated ?? false,
  path: t.path ?? null,
  line: t.line ?? null,
  originalLine: t.originalLine ?? null,
  comments: { nodes: t.comments.slice(0, 30).map(comment) },
});

/** A page of a PR's review threads from cursor `after` (an index), `threadsPerPage` long. */
function threadPage(s: FakeGhState, p: FakePr, after: unknown) {
  const per = s.threadsPerPage ?? 100;
  const from = typeof after === "string" && /^[0-9]+$/.test(after) ? Number(after) : 0;
  const nodes = p.threads.slice(from, from + per).map(threadNode);
  const next = from + per < p.threads.length;
  return { pageInfo: { hasNextPage: next, endCursor: next ? String(from + per) : null }, nodes };
}

/** A CI result as the rollup's `contexts` nodes give it. */
function ciNode(c: FakeCiContext): Record<string, unknown> {
  if (c.__typename === "StatusContext") return { __typename: c.__typename, context: c.context, state: c.state, targetUrl: c.targetUrl ?? null };
  return {
    __typename: c.__typename,
    name: c.name,
    status: c.status,
    conclusion: c.conclusion ?? null,
    detailsUrl: c.detailsUrl ?? null,
    databaseId: c.databaseId ?? null,
    checkSuite: {
      workflowRun: c.workflowRun != null ? { databaseId: c.workflowRun, event: c.event ?? "pull_request", workflow: { name: c.workflow ?? "ci" } } : null,
    },
  };
}

/** A PR's last commit with its CI (CI_NODE in src/adapters/forge-github.ts): `commits(last: 1)`, a page of results from `after`. */
const commitsNode = (s: FakeGhState, p: FakePr, after?: unknown) => {
  if (!p.headOid) return { nodes: [] };
  if (!p.ci?.length) return { nodes: [{ commit: { oid: p.headOid, statusCheckRollup: null } }] };
  const per = s.ciPerPage ?? 100;
  const from = after === undefined || after === null ? 0 : Number(after);
  const next = from + per < p.ci.length;
  const contexts = { pageInfo: { hasNextPage: next, endCursor: next ? String(from + per) : null }, nodes: p.ci.slice(from, from + per).map(ciNode) };
  return { nodes: [{ commit: { oid: p.headOid, statusCheckRollup: { contexts } } }] };
};

/** A PR as the GraphQL queries ask for it (PR_NODE in src/adapters/forge-github.ts). */
const prNode = (s: FakeGhState, p: FakePr) => ({
  number: p.number,
  title: p.title,
  body: p.body,
  state: p.state,
  isDraft: p.isDraft,
  headRefName: p.headRefName,
  baseRefName: p.baseRefName,
  labels: { nodes: p.labels.map((name) => ({ name })) },
  reviewThreads: threadPage(s, p, undefined),
  commits: commitsNode(s, p),
});

const isResult = (v: unknown): v is FakeResult => typeof v === "object" && v !== null && ("code" in v || "stderr" in v) && !("number" in v);

/** GraphQL documents by a word they contain, first match wins. */
export const GRAPHQL_HANDLERS: { match: RegExp; handle: (vars: Map<string, unknown>, s: FakeGhState) => FakeResult }[] = [
  {
    // resolve a review thread (tests use it to play GitHub's Resolve button)
    match: /resolveReviewThread/,
    handle(vars, s) {
      const id = vars.get("threadId") ?? vars.get("id");
      for (const p of s.prs) {
        const t = p.threads.find((x) => x.id === id);
        if (t) {
          t.isResolved = true;
          return ok({ data: { resolveReviewThread: { thread: { id: t.id, isResolved: true } } } });
        }
      }
      return gqlError(`Could not resolve to a node with the global id of '${String(id)}'`);
    },
  },
  {
    // PRs with their fields and review threads: aliased `bN: pullRequests(headRefName: "…", first: n)` (newest
    // first), or one `pullRequest(number: $number)`
    match: /headRefName/,
    handle(vars, s) {
      const repo = `${String(vars.get("owner"))}/${String(vars.get("name"))}`;
      if (repo !== s.repo) return gqlError(`Could not resolve to a Repository with the name '${repo}'.`);
      const query = String(vars.get("query") ?? "");
      const aliases = [...query.matchAll(/(\w+): pullRequests\(headRefName: ("(?:[^"\\]|\\.)*"), first: ([0-9]+)/g)];
      if (aliases.length > 0) {
        const repository: Record<string, unknown> = {};
        for (const [, alias, head, first] of aliases) {
          const all = s.prs.filter((p) => p.headRefName === JSON.parse(head!)).sort((x, y) => y.number - x.number);
          repository[alias!] = { pageInfo: { hasNextPage: all.length > Number(first) }, nodes: all.slice(0, Number(first)).map((p) => prNode(s, p)) };
        }
        return ok({ data: { repository } });
      }
      const p = s.prs.find((x) => x.number === vars.get("number"));
      if (!p) return gqlError(`Could not resolve to a PullRequest with the number of ${String(vars.get("number"))}.`);
      return ok({ data: { repository: { pullRequest: prNode(s, p) } } });
    },
  },
  {
    // a PR's review threads from a cursor, with their position (ruling R15): reviewThreads(first, after) { … isOutdated … }
    match: /isOutdated/,
    handle(vars, s) {
      const repo = `${String(vars.get("owner"))}/${String(vars.get("name"))}`;
      if (repo !== s.repo) return gqlError(`Could not resolve to a Repository with the name '${repo}'.`);
      const p = s.prs.find((x) => x.number === vars.get("number"));
      if (!p) return gqlError(`Could not resolve to a PullRequest with the number of ${String(vars.get("number"))}.`);
      return ok({ data: { repository: { pullRequest: { reviewThreads: threadPage(s, p, vars.get("after")) } } } });
    },
  },
  {
    // a PR's review threads: repository(owner, name) { pullRequest(number) { reviewThreads(first) { nodes … } } }
    match: /reviewThreads/,
    handle(vars, s) {
      const repo = `${String(vars.get("owner"))}/${String(vars.get("name"))}`;
      if (repo !== s.repo) return gqlError(`Could not resolve to a Repository with the name '${repo}'.`);
      const p = s.prs.find((x) => x.number === vars.get("number"));
      if (!p) return gqlError(`Could not resolve to a PullRequest with the number of ${String(vars.get("number"))}.`);
      const nodes = p.threads.map((t) => ({ id: t.id, isResolved: t.isResolved, comments: { nodes: t.comments.map(comment) } }));
      return ok({ data: { repository: { pullRequest: { reviewThreads: { pageInfo: { hasNextPage: false, endCursor: null }, nodes } } } } });
    },
  },
  {
    // a PR's head CI alone: repository(owner, name) { pullRequest(number) { commits(last: 1) { … statusCheckRollup … } } }
    match: /statusCheckRollup/,
    handle(vars, s) {
      const repo = `${String(vars.get("owner"))}/${String(vars.get("name"))}`;
      if (repo !== s.repo) return gqlError(`Could not resolve to a Repository with the name '${repo}'.`);
      const p = s.prs.find((x) => x.number === vars.get("number"));
      if (!p) return gqlError(`Could not resolve to a PullRequest with the number of ${String(vars.get("number"))}.`);
      return ok({ data: { repository: { pullRequest: { commits: commitsNode(s, p, vars.get("after")) } } } });
    },
  },
];

/** `gh api <path>` calls other than `api user` and `api graphql`, by their path. */
export const API_PATHS: { match: RegExp; handle: FakeHandler }[] = [
  {
    // a job's whole log: repos/<repo>/actions/jobs/<id>/logs
    match: /^repos\/[^/]+\/[^/]+\/actions\/jobs\/[0-9]+\/logs$/,
    handle(a, s) {
      const path = a.positional[1]!;
      const repo = path.split("/").slice(1, 3).join("/");
      const job = path.split("/")[5]!;
      const log = repo === s.repo ? s.jobLogs?.[job] : undefined;
      if (log === undefined) return fail(`HTTP 404: Not Found (https://api.github.com/${path})`);
      return { stdout: log };
    },
  },
];

/** The subcommands, by their first two words. Add, don't change. */
export const HANDLERS: Record<string, FakeHandler> = {
  "auth status": () => ({ stderr: "github.com\n  ✓ Logged in to github.com account you (keyring)\n" }),

  "api user": (_a, s) => ok({ login: s.user }),

  "api graphql": (a, s) => {
    const query = String(a.fields.get("query") ?? "");
    const h = GRAPHQL_HANDLERS.find((x) => x.match.test(query));
    return h ? h.handle(a.fields, s) : fail(`fake gh: no GraphQL handler for: ${query.slice(0, 80)}`);
  },

  "repo view": (a, s) => {
    const repo = a.positional[2] ?? flag(a, "--repo") ?? s.repo;
    if (repo !== s.repo) return fail(`GraphQL: Could not resolve to a Repository with the name '${repo}'. (repository)`);
    const [owner, name] = s.repo.split("/");
    return ok(pick({ nameWithOwner: s.repo, name, owner: { login: owner }, defaultBranchRef: { name: s.defaultBranch }, url: `https://github.com/${s.repo}` }, a));
  },

  "issue list": (a, s) => {
    const state = (flag(a, "--state") ?? "open").toUpperCase();
    const assignee = flag(a, "--assignee");
    const label = flag(a, "--label");
    const list = s.issues
      .filter((i) => state === "ALL" || i.state === state)
      .filter((i) => assignee === undefined || i.assignees.includes(assignee === "@me" ? s.user : assignee))
      .filter((i) => label === undefined || i.labels.includes(label))
      .sort((x, y) => y.number - x.number);
    return ok(limit(a, list).map((i) => pick(issueJson(s, i), a)));
  },

  "issue view": (a, s) => {
    const i = issueOf(s, numberArg(a, 2));
    if (isResult(i)) return i;
    return ok(pick(issueJson(s, i), a));
  },

  "issue comment": (a, s) => {
    const i = issueOf(s, numberArg(a, 2));
    if (isResult(i)) return i;
    const body = bodyOf(a);
    if (!body) return fail("body cannot be blank");
    i.comments.push({ author: s.user, body });
    return text(`https://github.com/${s.repo}/issues/${i.number}#issuecomment-${i.comments.length}`);
  },

  "pr list": (a, s) => {
    const state = (flag(a, "--state") ?? "open").toUpperCase();
    const head = flag(a, "--head");
    const base = flag(a, "--base");
    const list = s.prs
      .filter((p) => state === "ALL" || p.state === state)
      .filter((p) => head === undefined || p.headRefName === head)
      .filter((p) => base === undefined || p.baseRefName === base)
      .sort((x, y) => y.number - x.number);
    return ok(limit(a, list).map((p) => pick(prJson(s, p), a)));
  },

  "pr view": (a, s) => {
    const p = prOf(s, a, 2);
    if (isResult(p)) return p;
    return ok(pick(prJson(s, p), a));
  },

  "pr create": (a, s) => {
    const head = flag(a, "--head");
    const title = flag(a, "--title");
    if (!head || !title) return fail("fake gh: pr create needs --head and --title");
    if (s.prs.some((p) => p.headRefName === head && p.state === "OPEN")) {
      return fail(`a pull request for branch "${head}" into branch "${flag(a, "--base") ?? s.defaultBranch}" already exists`);
    }
    const number = s.nextNumber++;
    s.prs.push(fakePr(number, { title, body: bodyOf(a) ?? "", isDraft: a.flags.has("--draft"), headRefName: head, baseRefName: flag(a, "--base") ?? s.defaultBranch }));
    return text(`https://github.com/${s.repo}/pull/${number}`);
  },

  "pr edit": (a, s) => {
    const p = prOf(s, a, 2);
    if (isResult(p)) return p;
    const body = bodyOf(a);
    if (body !== undefined) p.body = body;
    const title = flag(a, "--title");
    if (title !== undefined) p.title = title;
    const add = flag(a, "--add-label");
    if (add !== undefined) for (const l of add.split(",")) if (!p.labels.includes(l)) p.labels.push(l);
    return text(`https://github.com/${s.repo}/pull/${p.number}`);
  },

  "run view": (a, s) => {
    const job = flag(a, "--job");
    if (job === undefined || !a.flags.has("--log-failed")) return fail("fake gh: run view needs --job and --log-failed");
    const log = s.jobLogs?.[job];
    if (log === undefined) return fail(`HTTP 404: Not Found (https://api.github.com/repos/${s.repo}/actions/jobs/${job})`);
    if (s.runsInProgress?.includes(job)) return fail(`run ${job} is still in progress; logs will be available when it is complete`);
    return { stdout: log };
  },

  "pr ready": (a, s) => {
    const p = prOf(s, a, 2);
    if (isResult(p)) return p;
    if (p.state !== "OPEN") return fail(`Pull request ${s.repo}#${p.number} is closed. Only draft pull requests can be marked as "ready for review"`);
    const undo = a.flags.has("--undo");
    p.isDraft = undo;
    return { stderr: `✓ Pull request ${s.repo}#${p.number} is ${undo ? "converted to \"draft\"" : "marked as \"ready for review\""}\n` };
  },
};

/** The script's body: run one call against the state in `dir`; returns the exit code. */
export async function runFakeGh(argv: string[], dir: string): Promise<number> {
  const stateFile = join(dir, "state.json");
  const input = process.stdin.isTTY ? "" : await Bun.stdin.text();
  appendFileSync(join(dir, "calls.jsonl"), `${JSON.stringify({ args: argv, input })}\n`);
  const s = (existsSync(stateFile) ? JSON.parse(readFileSync(stateFile, "utf8")) : defaultFakeState()) as FakeGhState;
  const joined = argv.join(" ");
  let r: FakeResult;
  const canned = s.failures.find((f) => joined.includes(f.match));
  if (canned) r = { stderr: `${canned.stderr}\n`, code: canned.code ?? 1 };
  else {
    try {
      const a = parseFakeArgs(argv, input);
      const name = a.positional.slice(0, 2).join(" ");
      const h = HANDLERS[name] ?? API_PATHS.find((x) => a.positional[0] === "api" && x.match.test(a.positional[1] ?? ""))?.handle;
      r = h ? (checkRepo(a, s) ?? h(a, s)) : fail(`fake gh: no handler for "${name}" (${joined})`);
      if (!r.code) writeFileSync(stateFile, JSON.stringify(s, null, 2));
    } catch (err) {
      r = fail(`fake gh: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (r.stdout) process.stdout.write(r.stdout);
  if (r.stderr) process.stderr.write(r.stderr);
  return r.code ?? 0;
}
