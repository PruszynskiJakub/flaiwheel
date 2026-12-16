/**
 * A real home driven only through the CLI, as subprocesses (GOLDENS.md setup): a bare remote, the home cloned from
 * it with `.flaiwheel/repo.yaml` (owner `you`, `checks: { tests: sh test.sh }`, the scripted executors `coder`,
 * `reviewer` and `writer`) and any home policies under `.flaiwheel/policies/`, `test.sh` = `grep -qx ok ok.txt`,
 * issue #1 "Add ok file" labelled `flaiwheel` and assigned to `you`, an `agents.json` keyed by goal outside the
 * home, and the state beside it (`FLAIWHEEL_STATE`). Everything lives in one temp dir; nothing touches a real
 * remote or the network.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { readJournal } from "../../src/journal/index.ts";
import type { Entry } from "../../src/schema/index.ts";
import { statePaths } from "../../src/util/fs.ts";
import { git } from "../../src/util/git.ts";
import { Normalizer } from "../golden/normalize.ts";
import { REPO } from "./load.ts";
import { makeTmp } from "./tmp.ts";

export const CLI = resolve(import.meta.dir, "../../src/cli.ts");

/**
 * The temp HOME's git config: an identity, as a real user's machine has, so a script's own `git merge` or `git commit`
 * can commit. `useConfigOnly`: without it, macOS's git guesses one from the account and Linux's refuses, so a test
 * that leaned on the guess passed on a Mac and failed in CI.
 */
export const HOME_GITCONFIG = "[user]\n\tname = flaiwheel-test\n\temail = flaiwheel-test@localhost\n\tuseConfigOnly = true\n";

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface CliWorldOptions {
  /** Home policies by file name under `.flaiwheel/policies/`. */
  policies?: Record<string, string>;
  /** `.flaiwheel/repo.yaml`; default the goldens' (`REPO`). */
  repo?: string;
  /** Scripts keyed by goal (SPEC §10.3); `description` defaults to writing `$FLAIWHEEL_OUT/pr.md`. */
  agents?: Record<string, ScriptStep[][]>;
  issues?: Record<number, { title: string; labels: string[]; assignee: string | null; body?: string; comments?: { author: string; text: string }[] }>;
  /** Extra repo files committed in C0 (path → content), as a golden scenario's `files`. */
  files?: Record<string, string>;
  /** The state path's length in characters (SPEC §10.2: briefs are measured with a 70-character state); default `<tmp>/state`. */
  stateLength?: number;
}

export class CliWorld {
  readonly root: string;
  readonly repo: string;
  readonly state: string;
  readonly agentsFile: string;
  readonly cleanup: () => void;
  now: string | undefined;
  /** Names ids as the goldens do (T1, D1, H1, C1, base C0/T0) by first appearance in what `named` was given. */
  readonly names: Normalizer;

  constructor(o: CliWorldOptions = {}) {
    // a state of a set length needs a short temp dir (macOS's is over 70 characters on its own)
    const tmp = makeTmp("flaiwheel-cli-", o.stateLength !== undefined ? "/tmp" : undefined);
    this.root = tmp.dir;
    this.cleanup = tmp.cleanup;
    const remote = join(this.root, "remote.git");
    this.repo = join(this.root, "repo");
    const pad = o.stateLength !== undefined ? o.stateLength - (this.root.length + 1) : 5;
    if (pad < 1) throw new Error(`the temp dir ${this.root} is too long for a state of ${o.stateLength} characters`);
    this.state = join(this.root, "state".padEnd(pad, "-").slice(0, pad));
    this.agentsFile = join(this.root, "agents.json");
    writeFileSync(join(this.root, ".gitconfig"), HOME_GITCONFIG);
    mkdirSync(remote);
    git(["init", "-q", "--bare", "-b", "main"], { cwd: remote });
    git(["clone", "-q", remote, this.repo], { cwd: this.root });
    git(["checkout", "-q", "-B", "main"], { cwd: this.repo });
    const files: Record<string, string> = {
      "test.sh": "grep -qx ok ok.txt\n",
      ".flaiwheel/repo.yaml": o.repo ?? REPO,
      ...Object.fromEntries(Object.entries(o.policies ?? {}).map(([f, t]) => [`.flaiwheel/policies/${f}`, t])),
      ...o.files,
    };
    for (const [p, c] of Object.entries(files)) {
      mkdirSync(dirname(join(this.repo, p)), { recursive: true });
      writeFileSync(join(this.repo, p), c);
    }
    git(["add", "-A"], { cwd: this.repo });
    git(["commit", "-q", "-m", "C0"], { cwd: this.repo });
    git(["push", "-q", "origin", "main"], { cwd: this.repo });
    const tracker = new LocalTracker(join(this.repo, "issues"));
    const issues = o.issues ?? { 1: { title: "Add ok file", labels: ["flaiwheel", "policy:story"], assignee: "you", body: "Please add ok.txt." } };
    for (const [n, i] of Object.entries(issues)) tracker.write(Number(n), { body: "", ...i });
    writeFileSync(this.agentsFile, JSON.stringify({ description: PR_BODY, ...o.agents }, null, 2));
    const base = git(["rev-parse", "HEAD"], { cwd: this.repo }).trim();
    const tree = git(["rev-parse", "HEAD^{tree}"], { cwd: this.repo }).trim();
    this.names = new Normalizer([this.repo, remote], { [base]: "C0", [tree]: "T0" }, [this.root]);
  }

  /** Lines with ids named and temp paths as `<tmp>`; call in the order the lines were printed. */
  named(lines: string[]): string[] {
    return lines.map((l) => this.names.text(l));
  }

  env(extra: Record<string, string> = {}): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FLAIWHEEL_")) env[k] = v;
    return {
      ...env,
      HOME: this.root, // nothing from the real home
      FLAIWHEEL_STATE: this.state,
      FLAIWHEEL_REPO: this.repo,
      FLAIWHEEL_AGENTS: this.agentsFile,
      ...(this.now ? { FLAIWHEEL_NOW: this.now } : {}),
      ...extra,
    };
  }

  run(args: string[], extra: Record<string, string> = {}): CliResult {
    const p = Bun.spawnSync([process.execPath, CLI, ...args], { cwd: this.repo, env: this.env(extra), stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return { code: p.exitCode ?? -1, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
  }

  /** Run and expect exit 0; returns stdout lines. */
  ok(args: string[], extra: Record<string, string> = {}): string[] {
    const r = this.run(args, extra);
    if (r.code !== 0) throw new Error(`flaiwheel ${args.join(" ")} exited ${r.code}\n${r.stdout}${r.stderr}`);
    return r.stdout.replace(/\n$/, "").split("\n");
  }

  tick(extra: Record<string, string> = {}): string[] {
    return this.ok(["tick"], extra);
  }

  entries(issue = "issue-1"): Entry[] {
    return readJournal(statePaths(this.state), issue);
  }

  kinds(issue = "issue-1"): string[] {
    return this.entries(issue).map((e) => e.kind);
  }

  forge(): LocalForge {
    return new LocalForge(this.state);
  }

  waitingMd(): string {
    return readFileSync(statePaths(this.state).waiting, "utf8");
  }
}

/** Journal lines only (no agent output). */
export function entryLines(out: string[]): string[] {
  return out.filter((l) => /^issue-\d+:\d+ /.test(l));
}

/**
 * story's and hotfix's `description`: every world gets a `description` queue unless its test scripts one, so a test about
 * something else needn't. Several, since a rework rewrites the body.
 */
const PR_BODY: ScriptStep[][] = Array.from({ length: 8 }, () => [
  { write: { path: "$FLAIWHEEL_OUT/pr.md", content: "## Summary\n\nAdds ok.txt, so test.sh passes.\n" } },
  { cli: ["end", "ok"] },
]);

/** GOLDENS setup: `spec` writes spec.md (69 bytes). */
export const SPEC_RUN: ScriptStep[] = [
  { write: { path: "$FLAIWHEEL_OUT/spec.md", content: "# Add ok file\n\nWrite ok.txt with one line, ok, so test.sh will pass.\n" } },
  { cli: ["end", "ok"] },
];
/** GOLDENS setup: `code` writes ok.txt, commits "add ok.txt", runs the check and ends ok. */
export const CODE_RUN: ScriptStep[] = [{ cli: ["brief"] }, { write: { path: "ok.txt", content: "ok\n" } }, { commit: "add ok.txt" }, { cli: ["check", "tests"] }, { cli: ["end", "ok"] }];
/** A `review` run delivering findings.json (default: nothing raised or resolved, 28 bytes). */
export function reviewRun(findings: { raised?: { title: string; blocking: boolean }[]; resolved?: string[] } = {}, extra: ScriptStep[] = []): ScriptStep[] {
  const content = `${JSON.stringify({ raised: findings.raised ?? [], resolved: findings.resolved ?? [] })}\n`;
  return [...extra, { write: { path: "$FLAIWHEEL_OUT/findings.json", content } }, { cli: ["end", "ok"] }];
}
/** GOLDENS 3's blocking finding. */
export const F1 = { title: "ok.txt has no trailing newline check", blocking: true };

/** The scripts of GOLDENS 1: spec.md delivered, ok.txt committed and checked, an empty findings.json. */
export const HAPPY: Record<string, ScriptStep[][]> = {
  spec: [SPEC_RUN],
  code: [CODE_RUN],
  review: [reviewRun()],
};
