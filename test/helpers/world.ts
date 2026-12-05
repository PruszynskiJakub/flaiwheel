/**
 * A real-git world for integration tests: a bare remote, the repo cloned from it (with `.flaiwheel/repo.yaml`
 * and `test.sh`), a home, a tracker issue, and a subject journal started under a built-in policy.
 * Everything lives in one temp dir; nothing touches a real remote or the network.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import { LocalRemote } from "../../src/adapters/remote-local.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { SubjectJournal, type SubjectContext } from "../../src/runtime/context.ts";
import { subjectContext } from "../../src/runtime/repo.ts";
import type { SliceRow } from "../../src/vocab/triggers/child-of.ts";
import { RepoFile } from "../../src/schema/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { homePaths } from "../../src/util/fs.ts";
import { git, revParse, treeOf } from "../../src/util/git.ts";
import { ensureWorktree, storyBranch } from "../../src/util/worktree.ts";
import { graphOf, load } from "./load.ts";
import { makeTmp } from "./tmp.ts";

export interface World {
  root: string;
  remoteDir: string;
  repo: string;
  home: string;
  ctx: SubjectContext;
  tracker: LocalTracker;
  forge: LocalForge;
  remote: LocalRemote;
  cleanup: () => void;
  /** A fresh journal reader over the same files (as the next tick would see them). */
  reopen: () => SubjectContext;
  /** Commit files on the story branch in the subject's worktree (a builder's work); returns the new tree. */
  build: (files: Record<string, string>, message?: string) => string;
  worktree: () => string;
  branchTree: () => string;
  branchHead: () => string;
}

export interface WorldOptions {
  policy?: "story" | "triage" | "epic";
  title?: string;
  labels?: string[];
  team?: string;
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
  const home = join(root, "home");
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
  const paths = homePaths(home);
  const tracker = new LocalTracker(join(repo, config.tracker.dir));
  const policy = o.policy ?? "story";
  const labels = o.labels ?? (policy === "story" ? ["flaiwheel"] : policy === "epic" ? ["flaiwheel", "epic"] : []);
  const title = o.title ?? "Add ok file";
  tracker.write(1, { title, body: "Please add ok.txt.", labels, assignee: "you" });

  const clock = fixedClock("2026-12-04T10:00:00.000Z");
  const subject = "issue-1";
  const journal = new SubjectJournal(paths, subject, clock);
  const graph = graphOf(load(o.team !== undefined ? { team: o.team } : {}), policy);
  journal.append("world", { kind: "observed", data: { sensor: "issue", key: "1", value: { labels, assignee: "you" } } });
  journal.append("runtime", { kind: "subject.started", data: { policy, graph, issue: 1, title, owner: "you" } });

  const ctx: SubjectContext = { repo, paths, config, subject, journal };
  const remote = new LocalRemote(repo, config.remote);
  const worktree = () => ensureWorktree(repo, paths.worktree(subject), storyBranch(subject), "refs/remotes/origin/main");
  return {
    root,
    remoteDir,
    repo,
    home,
    ctx,
    tracker,
    forge: new LocalForge(home),
    remote,
    cleanup: tmp.cleanup,
    reopen: () => ({ ...ctx, journal: new SubjectJournal(paths, subject, clock) }),
    worktree,
    build(files, message = "work") {
      const wt = worktree();
      writeAll(wt, files);
      git(["add", "-A"], { cwd: wt });
      git(["commit", "-q", "-m", message], { cwd: wt });
      return treeOf(wt, "HEAD");
    },
    branchTree: () => treeOf(repo, `refs/heads/${storyBranch(subject)}`),
    branchHead: () => revParse(repo, `refs/heads/${storyBranch(subject)}`),
  };
}

/**
 * A child subject `issue-1-<slice>` of the world's issue-1, as a split makes it (fan-out experiment): the child-of
 * relation entry first, then `subject.started` under the world's graph with `starts: { child-of: { parent: story } }`.
 * Returns its context, whose base is `story/issue-1`.
 */
export function makeChild(w: World, slice: SliceRow, table: SliceRow[] = [slice]): SubjectContext {
  const clock = fixedClock("2026-12-04T10:00:00.000Z");
  const subject = `issue-1-${slice.id}`;
  const journal = new SubjectJournal(w.ctx.paths, subject, clock);
  journal.append("world", { kind: "observed", data: { sensor: "child-of", key: "issue-1", value: { parent: "issue-1", slice, table } } });
  const started = w.ctx.journal.entries.find((e) => e.kind === "subject.started");
  if (started?.kind !== "subject.started") throw new Error("issue-1 has not started");
  const graph = { ...started.data.graph, starts: { "child-of": { parent: started.data.policy } } };
  journal.append("runtime", {
    kind: "subject.started",
    data: { policy: graph.policy, graph, issue: 1, title: `${started.data.title} / ${slice.title}`, owner: "you" },
  });
  return subjectContext({ repo: w.repo, paths: w.ctx.paths, config: w.ctx.config, clock }, subject);
}
