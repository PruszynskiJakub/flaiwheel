/**
 * A real repo driven only through the CLI, as subprocesses (GOLDENS.md setup): a bare remote, the repo cloned from
 * it with `.flaiwheel/repo.yaml` (owner `you`, `checks: { tests: sh test.sh }`), an all-scripted crew,
 * `test.sh` = `grep -qx ok ok.txt`, issue #1 "Add ok file" labelled `flaiwheel` and assigned to `you`, and an
 * `agents.json` outside the repo. Everything lives in one temp dir; nothing touches a real remote or the network.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import type { ScriptStep } from "../../src/adapters/harness-scripted.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { readJournal } from "../../src/journal/index.ts";
import type { Entry } from "../../src/schema/index.ts";
import { homePaths } from "../../src/util/fs.ts";
import { git } from "../../src/util/git.ts";
import { CREW } from "./load.ts";
import { makeTmp } from "./tmp.ts";

export const CLI = resolve(import.meta.dir, "../../src/cli.ts");

export interface CliResult {
  code: number;
  stdout: string;
  stderr: string;
}

export interface CliWorldOptions {
  team?: string;
  agents?: Record<string, ScriptStep[][]>;
  issues?: Record<number, { title: string; labels: string[]; assignee: string | null; body?: string }>;
  /** Extra repo files committed in C0 (path → content), as a golden scenario's `files`. */
  files?: Record<string, string>;
  /** The home path's length in characters (SPEC §15: briefs are measured with a 70-character home); default `<tmp>/home`. */
  homeLength?: number;
}

export class CliWorld {
  readonly root: string;
  readonly repo: string;
  readonly home: string;
  readonly agentsFile: string;
  readonly cleanup: () => void;
  now: string | undefined;

  constructor(o: CliWorldOptions = {}) {
    // a home of a set length needs a short temp dir (macOS's is over 70 characters on its own)
    const tmp = makeTmp("flaiwheel-cli-", o.homeLength !== undefined ? "/tmp" : undefined);
    this.root = tmp.dir;
    this.cleanup = tmp.cleanup;
    const remote = join(this.root, "remote.git");
    this.repo = join(this.root, "repo");
    const pad = o.homeLength !== undefined ? o.homeLength - (this.root.length + 1) : 4;
    if (pad < 1) throw new Error(`the temp dir ${this.root} is too long for a home of ${o.homeLength} characters`);
    this.home = join(this.root, "home".padEnd(pad, "-").slice(0, pad));
    this.agentsFile = join(this.root, "agents.json");
    mkdirSync(remote);
    git(["init", "-q", "--bare", "-b", "main"], { cwd: remote });
    git(["clone", "-q", remote, this.repo], { cwd: this.root });
    git(["checkout", "-q", "-B", "main"], { cwd: this.repo });
    const files: Record<string, string> = {
      "test.sh": "grep -qx ok ok.txt\n",
      ".flaiwheel/repo.yaml": "owner: you\nchecks: { tests: sh test.sh }\n",
      ".flaiwheel/crew.yaml": CREW,
      ...(o.team !== undefined ? { ".flaiwheel/team.yaml": o.team } : {}),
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
    const issues = o.issues ?? { 1: { title: "Add ok file", labels: ["flaiwheel"], assignee: "you", body: "Please add ok.txt." } };
    for (const [n, i] of Object.entries(issues)) tracker.write(Number(n), { body: "", ...i });
    writeFileSync(this.agentsFile, JSON.stringify({ "writer/pr": PR_BODY, ...o.agents }, null, 2));
  }

  env(extra: Record<string, string> = {}): Record<string, string> {
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !k.startsWith("FLAIWHEEL_")) env[k] = v;
    return {
      ...env,
      HOME: this.root, // no per-machine crew override from the real home
      FLAIWHEEL_HOME: this.home,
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

  entries(subject = "issue-1"): Entry[] {
    return readJournal(homePaths(this.home), subject);
  }

  kinds(subject = "issue-1"): string[] {
    return this.entries(subject).map((e) => e.kind);
  }

  forge(): LocalForge {
    return new LocalForge(this.home);
  }

  waitingMd(): string {
    return readFileSync(homePaths(this.home).waiting, "utf8");
  }
}

/** Journal lines only (no agent output), a child subject's (`issue-1-s1:3 …`) too. */
export function entryLines(out: string[]): string[] {
  return out.filter((l) => /^issue-\d+(-[a-z][a-z0-9]*)?:\d+ /.test(l));
}

/**
 * pr-delivery's `description` (NOTES, Rulings 2026-12-06): every world gets a `writer/pr` queue unless its test scripts
 * one, so a test about something else needn't. Several, since a rework rewrites the body.
 */
const PR_BODY: ScriptStep[][] = Array.from({ length: 8 }, () => [
  { write: { path: "pr.md", content: "## Summary\n\nAdds ok.txt, so test.sh passes.\n" } },
  { cli: ["end", "ok"] },
]);

/** The scripts of GOLDENS 1: a writer writes spec.md, a builder commits ok.txt and checks, a judge ends ok. */
export const HAPPY: Record<string, ScriptStep[][]> = {
  writer: [[{ write: { path: "spec.md", content: "# Add ok file\n\nWrite ok.txt containing the single line ok.\n" } }, { cli: ["end", "ok"] }]],
  builder: [[{ cli: ["brief"] }, { write: { path: "ok.txt", content: "ok\n" } }, { commit: "add ok.txt" }, { cli: ["check", "tests"] }, { cli: ["end", "ok"] }]],
  judge: [[{ cli: ["end", "ok"] }]],
};
