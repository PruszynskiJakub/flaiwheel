/** Runs one check in its own process (a second `flaiwheel check` at the same time): bun check-worker.ts <repo> <home> <check> <tree>. */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { repoAdapters } from "../../src/adapters/registry.ts";
import { SubjectJournal } from "../../src/runtime/context.ts";
import { RepoFile } from "../../src/schema/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { homePaths } from "../../src/util/fs.ts";
import { runCheck } from "../../src/vocab/producers/check.io.ts";

const [repo, home, check, tree] = process.argv.slice(2) as [string, string, string, string];
const config = RepoFile.parse(Bun.YAML.parse(readFileSync(join(repo, ".flaiwheel", "repo.yaml"), "utf8")));
const paths = homePaths(home);
const journal = new SubjectJournal(paths, "issue-1", fixedClock("2026-12-04T10:00:00.000Z"));
const out = runCheck({ repo, paths, config, ...repoAdapters({ repo, home }, config), subject: "issue-1", journal }, { check, goal: check, on: ["code"], tree, logOwner: "issue-1" });
process.stdout.write(`${out.detail.summary}\n`);
process.exit(out.ok ? 0 : 1);
