/**
 * A real-git world for integration tests: a bare remote, the home cloned from it (with `.flaiwheel/repo.yaml`
 * and `test.sh`), a state, a tracker issue, and an issue journal started under a built-in policy.
 * Everything lives in one temp dir; nothing touches a real remote or the network.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import { LocalRemote } from "../../src/adapters/remote-local.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { IssueJournal, type IssueContext } from "../../src/runtime/context.ts";
import { localTrackerDir, RepoFile } from "../../src/schema/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { statePaths } from "../../src/util/fs.ts";
import { git, revParse, treeOf } from "../../src/util/git.ts";
import { ensureWorktree, storyBranch } from "../../src/util/worktree.ts";
import { graphOf, load } from "./load.ts";
import { makeTmp } from "./tmp.ts";

export interface World {
  root: string;
  remoteDir: string;
  repo: string;
  state: string;
  ctx: IssueContext;
  tracker: LocalTracker;
  forge: LocalForge;
  remote: LocalRemote;
  cleanup: () => void;
  /** A fresh journal reader over the same files (as the next tick would see them). */
  reopen: () => IssueContext;
  /** Commit files on the story branch in the issue's worktree (a `commits: true` run's work); returns the new tree. */
  build: (files: Record<string, string>, message?: string) => string;
  worktree: () => string;
  branchTree: () => string;
  branchHead: () => string;
}

export interface WorldOptions {
  policy?: "story" | "triage" | "hotfix" | "pr-delivery";
  title?: string;
  labels?: string[];
  /** Home policies by file name under `.flaiwheel/policies/`. */
  policies?: Record<string, string>;
  checks?: Record<string, string>;
  /** Extra files in the base's first commit. */
  files?: Record<string, string>;
}

function writeAll(dir: string, files: Record<string, string>): void {
  for (const [p, c] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), c);
  }
}

export function makeWorld(o: WorldOptions = {}): World {
  const tmp = makeTmp("flaiwheel-world-");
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
    .join("")}executors:\n  coder: { harness: scripted }\n  reviewer: { harness: scripted }\n  writer: { harness: scripted }\n`;
  writeAll(repo, { "test.sh": "grep -qx ok ok.txt\n", ".flaiwheel/repo.yaml": repoYaml, ...(o.files ?? {}) });
  git(["add", "-A"], { cwd: repo });
  git(["commit", "-q", "-m", "C0"], { cwd: repo });
  git(["push", "-q", "origin", "main"], { cwd: repo });

  const config = RepoFile.parse(Bun.YAML.parse(repoYaml));
  const paths = statePaths(state);
  const tracker = new LocalTracker(join(repo, localTrackerDir(config.tracker)));
  const policy = o.policy ?? "story";
  const labels = o.labels ?? (policy === "story" ? ["flaiwheel"] : policy === "hotfix" ? ["flaiwheel", "hotfix"] : []);
  const title = o.title ?? "Add ok file";
  tracker.write(1, { title, body: "Please add ok.txt.", labels, assignee: "you" });

  const clock = fixedClock("2026-12-04T10:00:00.000Z");
  const issue = "issue-1";
  const journal = new IssueJournal(paths, issue, clock);
  const graph = graphOf(load(o.policies !== undefined ? { policies: o.policies } : {}), policy);
  journal.append("world", { kind: "observed", data: { name: "issue", key: "1", value: { labels, assignee: "you" } } });
  journal.append("runtime", { kind: "issue.started", data: { policy, graph, number: 1, title, owner: "you" } });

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
    reopen: () => ({ ...ctx, journal: new IssueJournal(paths, issue, clock) }),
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
  };
}

