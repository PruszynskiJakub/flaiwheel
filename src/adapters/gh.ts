/**
 * The `gh` CLI, synchronously (ruling R10): the github tracker and forge talk to GitHub only through it, as the user's
 * own login. flaiwheel handles no token: `gh` reads its own auth (its config, or `GH_TOKEN` in the env it is given).
 * The binary is `FLAIWHEEL_GH`, else `gh` on the env's PATH. No output of gh is printed here; a failure throws a
 * `GhError` naming the subcommand and gh's stderr, with anything that looks like a token masked.
 */
import { spawnSync } from "node:child_process";

export type GhEnv = Readonly<Record<string, string | undefined>>;

export interface GhOptions {
  /** Text on gh's stdin (`--body-file -`). */
  input?: string;
}

/** A variable of a GraphQL call: strings go as `-f` (raw), numbers, booleans and null as `-F` (typed). */
export type GhVar = string | number | boolean | null;

export interface Gh {
  /** The binary it runs. */
  readonly bin: string;
  /** Run `gh <args>`; returns stdout. Throws `GhError` on a non-zero exit or a missing binary. */
  run(args: string[], options?: GhOptions): string;
  /** Run `gh <args>` and parse stdout as JSON (`--json …` subcommands, `gh api`). */
  json<T = unknown>(args: string[], options?: GhOptions): T;
  /** `gh api graphql` with the query and its variables; returns the response's `data`. */
  graphql<T = unknown>(query: string, vars?: Readonly<Record<string, GhVar>>): T;
}

/** Tokens gh and GitHub use (`ghp_…`, `gho_…`, `ghu_…`, `ghs_…`, `ghr_…`, `github_pat_…`), masked in messages. */
const TOKEN_RE = /\b(gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,})\b/g;

export function maskTokens(text: string): string {
  return text.replace(TOKEN_RE, "<token>");
}

export class GhError extends Error {
  constructor(
    readonly args: readonly string[],
    readonly code: number | null,
    readonly stderr: string,
  ) {
    // the subcommand only (two words): arguments may carry a whole PR body
    const what = args.filter((a) => !a.startsWith("-")).slice(0, 2).join(" ");
    super(maskTokens(`gh ${what} failed (${code ?? "no exit code"}): ${oneLine(stderr) || "no output"}`));
    this.name = "GhError";
  }
}

/**
 * gh's stderr as one line (live run 7, findings 6 and 10): its `hint:` blocks dropped (with the indented lines under
 * them), the other lines trimmed and joined with spaces, so a warning built on the message stays one line.
 */
export function oneLine(stderr: string): string {
  const out: string[] = [];
  let inHint = false;
  for (const raw of stderr.split(/\r?\n/)) {
    if (/^\s*hint:/i.test(raw)) {
      inHint = true;
      continue;
    }
    if (inHint && /^\s+\S/.test(raw)) continue;
    inHint = false;
    const line = raw.trim();
    if (line !== "") out.push(line);
  }
  return out.join(" ");
}

/** The binary `gh` runs as: `FLAIWHEEL_GH`, else `gh`. */
export function ghBin(env: GhEnv): string {
  return env.FLAIWHEEL_GH || "gh";
}

/** gh's env: the user's, as is, with prompts and the update notice off (a tick never waits on a prompt). */
function ghEnv(env: GhEnv): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) if (v !== undefined) out[k] = v;
  out.GH_PROMPT_DISABLED = "1";
  out.GH_NO_UPDATE_NOTIFIER = "1";
  out.NO_COLOR = "1";
  return out;
}

/** A `gh` bound to the runtime's env. */
export function makeGh(env: GhEnv): Gh {
  const bin = ghBin(env);
  const spawnEnv = ghEnv(env);
  const run = (args: string[], options: GhOptions = {}): string => {
    const r = spawnSync(bin, args, { env: spawnEnv, input: options.input ?? "", encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    if (r.error) {
      const code = (r.error as NodeJS.ErrnoException).code;
      throw new GhError(args, null, code === "ENOENT" ? `${bin} not found (install the GitHub CLI or set FLAIWHEEL_GH)` : r.error.message);
    }
    if (r.status !== 0) throw new GhError(args, r.status, r.stderr || r.stdout);
    return r.stdout;
  };
  const json = <T>(args: string[], options?: GhOptions): T => {
    const out = run(args, options);
    try {
      return JSON.parse(out) as T;
    } catch {
      throw new GhError(args, 0, `not JSON: ${out.slice(0, 200)}`);
    }
  };
  const graphql = <T>(query: string, vars: Readonly<Record<string, GhVar>> = {}): T => {
    const args = ["api", "graphql", "-f", `query=${query}`];
    for (const [k, v] of Object.entries(vars)) {
      if (typeof v === "string") args.push("-f", `${k}=${v}`);
      else args.push("-F", `${k}=${v === null ? "null" : String(v)}`);
    }
    const r = json<{ data?: T; errors?: { message: string }[] }>(args);
    if (r.errors?.length) throw new GhError(args, 0, r.errors.map((e) => e.message).join("; "));
    if (r.data === undefined) throw new GhError(args, 0, "no data in the response");
    return r.data;
  };
  return { bin, run, json, graphql };
}
