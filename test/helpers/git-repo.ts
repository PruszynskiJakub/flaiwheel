/**
 * Real-git fixtures for integration tests of one component: a plain repo, and an action world (a bare remote, the home
 * cloned from it with `.flaiwheel/repo.yaml` and `test.sh`, a state folder, a tracker issue and its journal started
 * under a small pinned graph). The action world builds the vocabulary's IO context directly, without the runtime.
 * Everything lives in one temp dir; nothing touches a real remote or the network.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import { LocalRemote } from "../../src/adapters/remote-local.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { localTrackerDir, RepoFile, type FlatGraph, type Versions } from "../../src/schema/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { statePaths } from "../../src/util/fs.ts";
import { git, revParse, treeOf } from "../../src/util/git.ts";
import { ensureWorktree, storyBranch } from "../../src/util/worktree.ts";
import { IssueJournal, type IssueContext } from "../../src/vocab/context.io.ts";
import { makeTmp } from "./tmp.ts";

/** A repo on `main` with one commit containing `files`. */
export function initRepo(dir: string, files: Record<string, string>): void {
  git(["init", "-q", "-b", "main"], { cwd: dir });
  commitFiles(dir, files, "initial");
}

export function commitFiles(dir: string, files: Record<string, string>, message: string): string {
  for (const [path, content] of Object.entries(files)) writeFileSync(join(dir, path), content);
  git(["add", "-A"], { cwd: dir });
  git(["commit", "-q", "-m", message], { cwd: dir });
  return git(["rev-parse", "HEAD"], { cwd: dir });
}

function writeAll(dir: string, files: Record<string, string>): void {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
}

type MakeList = NonNullable<FlatGraph["goals"][number]["make"]>;
const ai = (name: string, target: string, make: MakeList, requires: string[] = [], redoWhen: string[] = []) => ({
  name,
  kind: "ai" as const,
  target,
  make,
  requires,
  redoWhen,
});
const action = (name: string, target: string, requires: string[], redoWhen: string[] = []) => ({ name, kind: "action" as const, target, requires, redoWhen });

/** The actions' graph: story's code, description and actions, triage's answer and comment. */
export const ACTION_GRAPH: FlatGraph = {
  policy: "actions",
  starts: { issue: { labels: ["actions"] } },
  source: "test",
  goals: [
    ai("code", "coder", ["$code"]),
    ai("description", "writer", ["pr.md"], ["code"], ["$change"]),
    action("pr", "open-pr", ["description"], ["description", "$branch"]),
    action("up-to-date", "update-branch", ["pr"], ["$main", "$files"]),
    action("ready", "mark-ready", ["up-to-date"]),
    ai("answer", "writer", ["comment.md"]),
    action("comment", "comment", ["answer"], ["answer"]),
  ],
  done: ["ready", "comment"],
  limits: {},
};

export interface ActionWorld {
  root: string;
  remoteDir: string;
  repo: string;
  state: string;
  ctx: IssueContext;
  tracker: LocalTracker;
  forge: LocalForge;
  remote: LocalRemote;
  cleanup: () => void;
  /** Commit files on the story branch in the issue's worktree (a `make: $code` run's work); returns the new tree. */
  build: (files: Record<string, string>, message?: string) => string;
  worktree: () => string;
  branchTree: () => string;
  branchHead: () => string;
  /**
   * A delivered file as a run of `goal` wrote it, and that run's ok evidence (at `versions`): what an action goal on
   * `goal` reads. Returns the run id.
   */
  deliver: (goal: string, run: string, file: string, text: string, versions?: Versions) => string;
}

export interface ActionWorldOptions {
  title?: string;
  labels?: string[];
  checks?: Record<string, string>;
  /** Extra files in the base's first commit. */
  files?: Record<string, string>;
}

export function makeActionWorld(o: ActionWorldOptions = {}): ActionWorld {
  const tmp = makeTmp("flaiwheel-actions-");
  const root = tmp.dir;
  const remoteDir = join(root, "remote.git");
  const repo = join(root, "repo");
  const state = join(root, "state");
  mkdirSync(remoteDir);
  git(["init", "-q", "--bare", "-b", "main"], { cwd: remoteDir });
  git(["clone", "-q", remoteDir, repo], { cwd: root });
  git(["checkout", "-q", "-B", "main"], { cwd: repo });
  const checks = o.checks ?? { tests: "sh test.sh" };
  const repoYaml = `owner: you\nchecks:\n${Object.entries(checks)
    .map(([k, v]) => `  ${k}: ${JSON.stringify(v)}\n`)
    .join("")}`;
  writeAll(repo, { "test.sh": "grep -qx ok ok.txt\n", ".flaiwheel/repo.yaml": repoYaml, ...(o.files ?? {}) });
  git(["add", "-A"], { cwd: repo });
  git(["commit", "-q", "-m", "C0"], { cwd: repo });
  git(["push", "-q", "origin", "main"], { cwd: repo });

  const config = RepoFile.parse(Bun.YAML.parse(repoYaml));
  const paths = statePaths(state);
  const tracker = new LocalTracker(join(repo, localTrackerDir(config.tracker)));
  const labels = o.labels ?? ["flaiwheel"];
  const title = o.title ?? "Add ok file";
  tracker.write(1, { title, body: "Please add ok.txt.", labels, assignee: "you" });

  const clock = fixedClock("2026-12-04T10:00:00.000Z");
  const issue = "issue-1";
  const journal = new IssueJournal(paths, issue, clock);
  journal.append("world", { kind: "observed", data: { name: "issue", key: "1", value: { labels, assignee: "you" } } });
  journal.append("runtime", { kind: "issue.started", data: { policy: ACTION_GRAPH.policy, graph: ACTION_GRAPH, number: 1, title, owner: "you" } });

  const remote = new LocalRemote(repo, config.remote);
  const forge = new LocalForge(state);
  const ctx: IssueContext = { repo, paths, config, tracker, forge, remote, issue, journal };
  const worktree = () => ensureWorktree(repo, paths.worktree(issue), storyBranch(issue), "refs/remotes/origin/main");
  return {
    root,
    remoteDir,
    repo,
    state,
    ctx,
    tracker,
    forge,
    remote,
    cleanup: tmp.cleanup,
    worktree,
    build(files, message = "work") {
      const wt = worktree();
      writeAll(wt, files);
      git(["add", "-A"], { cwd: wt });
      git(["commit", "-q", "-m", message], { cwd: wt });
      return treeOf(wt, "HEAD");
    },
    branchTree: () => treeOf(repo, `refs/heads/${storyBranch(issue)}`),
    branchHead: () => revParse(repo, `refs/heads/${storyBranch(issue)}`),
    deliver(goal, run, file, text, versions = {}) {
      const out = paths.run(run).out;
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, file), text);
      const hash = new Bun.CryptoHasher("sha256").update(text).digest("hex");
      journal.append("runtime", { kind: "evidence", data: { goal, ok: true, versions, version: { text: hash }, detail: {}, run } });
      return run;
    },
  };
}
