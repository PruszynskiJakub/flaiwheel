export interface GitResult {
  code: number;
  stdout: string;
  stderr: string;
}

export class GitError extends Error {
  constructor(
    readonly args: string[],
    readonly result: GitResult,
  ) {
    super(`git ${args.join(" ")} failed (${result.code}): ${result.stderr.trim() || result.stdout.trim()}`);
    this.name = "GitError";
  }
}

export interface GitOptions {
  cwd: string;
  env?: Record<string, string | undefined>;
  stdin?: string | Uint8Array;
}

/**
 * Fixed identity and no system or global config, so git behaves the same on every machine
 * (a user's `commit.gpgsign`, `core.hooksPath` or merge settings can't change a run).
 */
export const GIT_ENV: Readonly<Record<string, string>> = {
  GIT_AUTHOR_NAME: "flaiwheel",
  GIT_AUTHOR_EMAIL: "flaiwheel@localhost",
  GIT_COMMITTER_NAME: "flaiwheel",
  GIT_COMMITTER_EMAIL: "flaiwheel@localhost",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_TERMINAL_PROMPT: "0",
};

/**
 * The user's own git identity as env overrides (`GIT_AUTHOR_*`, `GIT_COMMITTER_*`): `user.name` and `user.email` read
 * with the user's global and system config (which `GIT_ENV` turns off), as a commit the owner makes would get them.
 * Empty when either is unset: the commit then keeps `GIT_ENV`'s fixed identity.
 */
export function userIdentity(cwd: string): Record<string, string> {
  const env = { GIT_CONFIG_GLOBAL: process.env.GIT_CONFIG_GLOBAL, GIT_CONFIG_NOSYSTEM: process.env.GIT_CONFIG_NOSYSTEM };
  const read = (key: string) => {
    const r = gitRaw(["config", key], { cwd, env });
    return r.code === 0 ? r.stdout.trim() : "";
  };
  const name = read("user.name");
  const email = read("user.email");
  if (name === "" || email === "") return {};
  return { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: email };
}

/** Run git; never throws on a non-zero exit. */
export function gitRaw(args: string[], opts: GitOptions): GitResult {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...GIT_ENV, ...opts.env })) {
    if (v !== undefined) env[k] = v;
  }
  const stdin = opts.stdin === undefined ? "ignore" : typeof opts.stdin === "string" ? new TextEncoder().encode(opts.stdin) : opts.stdin;
  const p = Bun.spawnSync(["git", ...args], { cwd: opts.cwd, env, stdin, stdout: "pipe", stderr: "pipe" });
  return { code: p.exitCode ?? 1, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
}

/** Run git; throw GitError on failure; return trimmed stdout. */
export function git(args: string[], opts: GitOptions): string {
  const r = gitRaw(args, opts);
  if (r.code !== 0) throw new GitError(args, r);
  return r.stdout.trim();
}

/** The commit sha a ref names. */
export function revParse(cwd: string, ref: string): string {
  return git(["rev-parse", "--verify", `${ref}^{commit}`], { cwd });
}

/** The tree id of a commit. */
export function treeOf(cwd: string, ref: string): string {
  return git(["rev-parse", "--verify", `${ref}^{tree}`], { cwd });
}

export function mergeBase(cwd: string, a: string, b: string): string {
  return git(["merge-base", a, b], { cwd });
}

/**
 * The diff id (SPEC §5): `git diff <merge-base(base, head)> <head> | git patch-id --stable`.
 * A clean merge of the base keeps it; a conflict resolution changes it. An empty diff has no id: null.
 * The diff is taken with `--unified=0`: patch-id hashes context lines, so with the default 3 lines of
 * context a clean base merge that edits a nearby line would change the id (NOTES.md, Spec questions).
 */
export function diffId(cwd: string, base: string, head: string): string | null {
  const mb = mergeBase(cwd, base, head);
  const diff = gitRaw(
    ["diff", "--unified=0", "--no-color", "--no-ext-diff", "--no-renames", "--src-prefix=a/", "--dst-prefix=b/", "--full-index", "--binary", mb, head],
    { cwd },
  );
  if (diff.code !== 0) throw new GitError(["diff", mb, head], diff);
  if (diff.stdout === "") return null;
  const out = git(["patch-id", "--stable"], { cwd, stdin: diff.stdout });
  const id = out.split(/\s+/)[0];
  return id ? id : null;
}

/** Paths changed between the merge base of `base` and `head`, and `head` (no renames), sorted. */
export function changedPaths(cwd: string, base: string, head: string): string[] {
  const mb = mergeBase(cwd, base, head);
  const r = gitRaw(["-c", "core.quotePath=false", "diff", "--name-only", "-z", "--no-renames", mb, head], { cwd });
  if (r.code !== 0) throw new GitError(["diff", "--name-only", mb, head], r);
  return r.stdout.split("\0").filter((p) => p !== "").sort();
}

/** Changed lines (added plus deleted; binaries count 0) between the merge base of `base` and `head`, and `head`. */
export function changedLines(cwd: string, base: string, head: string): number {
  const mb = mergeBase(cwd, base, head);
  const out = git(["diff", "--numstat", "--no-renames", mb, head], { cwd });
  let n = 0;
  for (const line of out.split("\n")) {
    const [a, d] = line.split("\t");
    if (a && a !== "-") n += Number(a);
    if (d && d !== "-") n += Number(d);
  }
  return n;
}

/** Whether commit `a` is in the history of `b` (an ancestor of it, or the same commit); false when either is unknown. */
export function isAncestor(cwd: string, a: string, b: string): boolean {
  return gitRaw(["merge-base", "--is-ancestor", a, b], { cwd }).code === 0;
}
