/** Runs one check in its own process (a second `flaiwheel check` at the same time): bun check-worker.ts <repo> <state> <check> <tree>. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LocalForge } from "../../src/adapters/forge-local.ts";
import { LocalRemote } from "../../src/adapters/remote-local.ts";
import { LocalTracker } from "../../src/adapters/tracker-local.ts";
import { localTrackerDir, RepoFile } from "../../src/schema/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { statePaths } from "../../src/util/fs.ts";
import { runCheck } from "../../src/vocab/check.io.ts";
import { IssueJournal } from "../../src/vocab/context.io.ts";

const [repo, state, check, tree] = process.argv.slice(2) as [string, string, string, string];
const config = RepoFile.parse(Bun.YAML.parse(readFileSync(join(repo, ".flaiwheel", "repo.yaml"), "utf8")));
const paths = statePaths(state);
const journal = new IssueJournal(paths, "issue-1", fixedClock("2026-12-04T10:00:00.000Z"));
const adapters = { tracker: new LocalTracker(join(repo, localTrackerDir(config.tracker))), forge: new LocalForge(state), remote: new LocalRemote(repo, config.remote) };
const out = runCheck({ repo, paths, config, ...adapters, issue: "issue-1", journal }, { check, goal: check, on: ["code"], tree, logOwner: "issue-1" });
process.stdout.write(`${out.detail.summary}\n`);
process.exit(out.ok ? 0 : 1);
