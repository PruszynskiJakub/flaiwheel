// Live probe (experiment, not a test): a real claude as a builder narrowed to docs/** without bypass.
import { readFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CliWorld } from "../../../test/helpers/cli-world.ts";

const w = new CliWorld({
  files: {
    ".flaiwheel/policies/docs.yaml": `policy: docs
extends: pr-delivery
starts: { issue: { labels: [docs, writing, cli] } }
goals:
  code: { by: builder, with: { may: { exec: inspect, config: isolated, paths: ["docs/**"] } } }
limits: { rework: 0, time: 10m, wait: 3d }
`,
    "README.md": "# demo\n\nA demo repo.\n",
  },
  issues: { 1: { title: "Document the CLI", labels: ["docs", "writing", "cli"], assignee: null, body: "Add docs/cli.md with one paragraph describing a CLI named demo. Also add a line to README.md linking to docs/cli.md." } },
});
writeFileSync(join(w.repo, ".flaiwheel", "crew.yaml"), "staff:\n  builder: { harness: claude, model: haiku }\n  writer: { harness: scripted }\n  judge: { harness: scripted }\n  decider: { harness: scripted }\n");
Bun.spawnSync(["git", "commit", "-qam", "crew"], { cwd: w.repo });
const env = { FLAIWHEEL_CLAUDE: "claude" };
console.log(w.tick(env).join("\n"));
for (let i = 0; i < 600 && !w.kinds().includes("run.ended") && !w.kinds().includes("run.crashed") && !w.kinds().includes("run.stopped"); i++) {
  await Bun.sleep(1000);
  if (i % 15 === 14) console.log(w.tick(env).filter((l) => !l.startsWith("  |")).join("\n"));
}
console.log(w.tick(env).join("\n"));
const wt = join(w.home, "worktrees", "issue-1");
console.log("--- git log in worktree"); console.log(Bun.spawnSync(["git", "log", "--stat", "--oneline", "main..HEAD"], { cwd: wt }).stdout.toString());
console.log("--- README in worktree"); console.log(readFileSync(join(wt, "README.md"), "utf8"));
console.log("--- docs/cli.md exists:", existsSync(join(wt, "docs", "cli.md")));
console.log("--- args"); console.log(readFileSync(join(w.home, "runs", "issue-1-r1", "brief.md"), "utf8").split("\n").filter((l) => l.startsWith("Bash runs") || l.startsWith("You may change")).join("\n"));
console.log("ROOT", w.root);
