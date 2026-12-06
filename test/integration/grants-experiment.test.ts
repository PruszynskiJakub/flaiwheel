/**
 * Capabilities taken apart (experiment: docs/wiki/explorations/capabilities-decomposed.md), end to end through the CLI
 * on real git: a goal's product params, its grants and its executor come from the policy and the crew, not from code.
 *
 * - product: a decider goal's own values (`with: { of }`), recorded and labelled;
 * - grants: a builder narrowed by `with: { may }` is started without bypass, with path rules and without credentials
 *   (fake claude: its argv and env are recorded, no real claude call);
 * - executor: a crew line for one goal staffs it over its capability's line;
 * - invariants: unsafe grants are refused when the policy loads.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { groupAlive, runPid } from "../../src/adapters/harness-claude.ts";
import { homePaths } from "../../src/util/fs.ts";
import { CliWorld, entryLines } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  for (const run of ["issue-1-r1", "issue-1-r2"]) {
    const pid = w ? runPid(w.home, run) : undefined;
    if (pid !== undefined && groupAlive(pid)) {
      try {
        process.kill(-pid, "SIGKILL");
      } catch {
        // gone
      }
    }
  }
  if (w) Bun.spawnSync(["chmod", "-R", "u+w", w.root]);
  w?.cleanup();
  w = undefined;
});

const CREDENTIALS = { GH_TOKEN: "t0ken", SSH_AUTH_SOCK: "/tmp/agent.sock" };

/** A fake claude that records its argv and its credential env to `<root>/claude-<run>.args`, then ends ok. */
function fakeClaude(cw: CliWorld): string {
  const fake = join(cw.root, "fake-claude");
  writeFileSync(
    fake,
    `#!/bin/sh
out=${JSON.stringify(cw.root)}/claude-$FLAIWHEEL_RUN.args
printf '%s\\n' "$@" > "$out"
env | grep -E '^(GH_TOKEN|SSH_AUTH_SOCK)=' | sort >> "$out"
flaiwheel end ok >/dev/null
echo '{"type":"result","usage":{"input_tokens":1,"output_tokens":1}}'
`,
  );
  chmodSync(fake, 0o755);
  return fake;
}

const args = (cw: CliWorld, run: string) => readFileSync(join(cw.root, `claude-${run}.args`), "utf8").split("\n");

/** The arguments of a variadic flag: everything after it up to the next `--flag`. */
function listAfter(cmd: string[], flag: string): string[] {
  const at = cmd.indexOf(flag);
  const out: string[] = [];
  for (let i = at + 1; at >= 0 && i < cmd.length && !cmd[i]!.startsWith("--"); i++) out.push(cmd[i]!);
  return out;
}

async function until(cond: () => boolean, ms = 10_000): Promise<void> {
  for (let i = 0; i < ms / 50 && !cond(); i++) await Bun.sleep(50);
  expect(cond()).toBe(true);
}

const SORT = `policy: sort
starts: { issue: { labels: [sort, inbox, typed] } }
goals:
  outcome:  { by: decider, with: { of: [bug, feature, question] } }
  labelled: { door: label, on: outcome }
done: [labelled]
`;

describe("product: a decider goal's own values", () => {
  test("the brief offers them, the command takes only them, and the label door labels with the one recorded", () => {
    w = new CliWorld({
      files: { ".flaiwheel/policies/sort.yaml": SORT },
      issues: { 1: { title: "It crashes", labels: ["sort", "inbox", "typed"], assignee: null, body: "Crash on start." } },
      agents: { decider: [[{ cli: ["outcome", "accept", "--note", "x"] }, { cli: ["outcome", "bug", "--note", "a crash is a bug"] }, { cli: ["end", "ok"] }]] },
    });
    const out = w.tick();
    const brief = readFileSync(homePaths(w.home).brief("issue-1-r1"), "utf8");
    expect(brief).toContain("flaiwheel outcome <bug|feature|question> --note '<why, for the author>'");
    expect(brief).toContain("outcome bug|feature|question --note '<text>'");
    expect(out.join("\n")).toContain("usage: flaiwheel outcome bug|feature|question --note <text>");
    expect(entryLines(out)).toContain("issue-1:5 agent:issue-1-r1 outcome.recorded bug");
    w.tick();
    expect(w.kinds()).toContain("subject.closed");
    const issue = JSON.parse(readFileSync(join(w.repo, "issues", "1.json"), "utf8"));
    expect(issue.labels).toContain("triage:bug");
  }, 60_000);

  test("the built-in triage keeps today's four", () => {
    w = new CliWorld({
      issues: { 1: { title: "Hm", labels: [], assignee: null, body: "?" } },
      agents: { decider: [[{ cli: ["outcome", "needs-info", "--note", "which version?"] }, { cli: ["end", "ok"] }]] },
    });
    w.tick();
    expect(readFileSync(homePaths(w.home).brief("issue-1-r1"), "utf8")).toContain("outcome accept|needs-info|duplicate|wont-fix --note '<text>'");
    expect(w.entries().some((e) => e.kind === "outcome.recorded" && e.data.outcome === "needs-info")).toBe(true);
  }, 60_000);
});

const DOCS = (may: string) => `policy: docs
extends: pr-delivery
starts: { issue: { labels: [docs, writing, cli] } }
goals:
  code: { by: builder, with: { may: ${may} } }
`;

function crew(cw: CliWorld, text: string): void {
  writeFileSync(join(cw.repo, ".flaiwheel", "crew.yaml"), text);
  Bun.spawnSync(["git", "commit", "-qam", "crew"], { cwd: cw.repo });
}
const ALL_SCRIPTED = "  writer: { harness: scripted }\n  judge: { harness: scripted }\n  decider: { harness: scripted }\n";

describe("grants: a builder narrowed by `with: { may }`", () => {
  test("no bypass, its own config isolated, writes by path under its real worktree, commits through git add and commit, no credentials", async () => {
    w = new CliWorld({
      files: { ".flaiwheel/policies/docs.yaml": DOCS('{ exec: inspect, config: isolated, paths: ["docs/**"] }') },
      issues: { 1: { title: "Document the CLI", labels: ["docs", "writing", "cli"], assignee: null, body: "Add docs/cli.md." } },
    });
    crew(w, `staff:\n  builder: { harness: claude, model: sonnet }\n${ALL_SCRIPTED}`);
    w.tick({ FLAIWHEEL_CLAUDE: fakeClaude(w), ...CREDENTIALS });
    await until(() => w!.kinds().includes("run.ended") && !groupAlive(runPid(w!.home, "issue-1-r1")!));
    const a = args(w, "issue-1-r1");
    const worktree = realpathSync(join(w.home, "worktrees", "issue-1"));
    expect(a).toContain("--restricted");
    expect(a).not.toContain("--dangerously-skip-permissions");
    expect(a[a.indexOf("--permission-mode") + 1]).toBe("default");
    const allow = listAfter(a, "--allowedTools");
    expect(allow).toEqual(["Read", "Glob", "Grep", "Bash(git add:*)", "Bash(git commit:*)", "Bash(flaiwheel:*)", `Edit(/${worktree}/docs/**)`]);
    expect(allow).not.toContain("Edit");
    expect(a.filter((l) => /^(GH_TOKEN|SSH_AUTH_SOCK)=/.test(l))).toEqual([]);
    const brief = readFileSync(homePaths(w.home).brief("issue-1-r1"), "utf8");
    expect(brief).toContain("anything else is refused, not asked");
    expect(brief).toContain("You may change: docs/** in the worktree, branch story/issue-1.");
    expect(brief).not.toContain("Bash runs anything in your worktree");
  }, 60_000);

  test("the same policy without `may`: today's builder, in bypass, with credentials", async () => {
    w = new CliWorld({
      files: { ".flaiwheel/policies/docs.yaml": "policy: docs\nextends: pr-delivery\nstarts: { issue: { labels: [docs, writing, cli] } }\n" },
      issues: { 1: { title: "Document the CLI", labels: ["docs", "writing", "cli"], assignee: null, body: "Add docs/cli.md." } },
    });
    crew(w, `staff:\n  builder: { harness: claude, model: sonnet }\n${ALL_SCRIPTED}`);
    w.tick({ FLAIWHEEL_CLAUDE: fakeClaude(w), ...CREDENTIALS });
    await until(() => w!.kinds().includes("run.ended") && !groupAlive(runPid(w!.home, "issue-1-r1")!));
    const a = args(w, "issue-1-r1");
    expect(a).toContain("--dangerously-skip-permissions");
    expect(a).not.toContain("--restricted");
    expect(a.filter((l) => /^(GH_TOKEN|SSH_AUTH_SOCK)=/.test(l))).toEqual(["GH_TOKEN=t0ken", "SSH_AUTH_SOCK=/tmp/agent.sock"]);
  }, 60_000);
});

describe("executor: a crew line for one goal", () => {
  test("staffs that goal over its capability's line", async () => {
    w = new CliWorld({
      files: { ".flaiwheel/policies/docs.yaml": "policy: docs\nextends: pr-delivery\nstarts: { issue: { labels: [docs, writing, cli] } }\n" },
      issues: { 1: { title: "Document the CLI", labels: ["docs", "writing", "cli"], assignee: null, body: "Add docs/cli.md." } },
    });
    crew(w, `staff:\n  builder: { harness: scripted }\n${ALL_SCRIPTED}goals:\n  code: { harness: claude, model: opus }\n`);
    const out = w.tick({ FLAIWHEEL_CLAUDE: fakeClaude(w) });
    expect(entryLines(out).find((l) => l.includes("run.started"))).toMatch(/^issue-1:\d+ runtime run\.started issue-1-r1 builder \(claude opus, worktree at [0-9a-f]+\)$/);
    await until(() => w!.kinds().includes("run.ended"));
    expect(args(w, "issue-1-r1")).toContain("opus");
  }, 60_000);
});

describe("invariants: unsafe grants are refused when the policy loads", () => {
  const refused = (goal: string) => {
    w = new CliWorld({ files: { ".flaiwheel/policies/bad.yaml": `policy: bad\nextends: pr-delivery\nstarts: { issue: { labels: [bad, worse, worst] } }\ngoals:\n${goal}\n` } });
    const r = w.run(["policy", "check"]);
    return { code: r.code, text: r.stdout + r.stderr };
  };
  test("a judge that may write the code it judges (I5; I2: it also runs the checks)", () => {
    const r = refused("  review: { by: judge, on: code, needs: [tests], rework: builder, with: { may: { write: worktree } } }");
    expect(r.code).not.toBe(0);
    expect(r.text).toContain("goal review: a decision about the code from a run that can change it (I5)");
    expect(r.text).toContain("goal review: write and the checks: a check would run what the run wrote (I2)");
  });
  test("a judge in bypass (I3)", () => {
    const r = refused("  review: { by: judge, on: code, needs: [tests], rework: builder, with: { may: { exec: any } } }");
    expect(r.text).toContain("goal review: exec any outside its own worktree: no read-only promise holds in bypass (I3)");
  });
  test("a builder with credentials but no bypass (I4), and path rules in bypass", () => {
    expect(refused("  code: { by: builder, with: { may: { exec: inspect, credentials: true } } }").text).toContain("credentials without its own worktree in bypass (I4)");
    expect(refused('  code: { by: builder, with: { may: { paths: ["docs/**"] } } }').text).toContain("paths in bypass: no path rule holds where everything not denied runs (I3)");
  });
  test("an outward effect has no grant word", () => {
    expect(refused("  code: { by: builder, with: { may: { push: true } } }").text).toContain("goal code: with: may: Unrecognized key: \"push\"");
  });
  test("an end check that doesn't exist, or reads a file the goal doesn't name", () => {
    w = new CliWorld({ files: { ".flaiwheel/policies/bad.yaml": "policy: bad\nextends: story\nstarts: { issue: { labels: [bad, worse, worst] } }\ngoals:\n  spec: { by: writer, with: { check: nope } }\n" } });
    expect(w.run(["policy", "check"]).stdout + w.run(["policy", "check"]).stderr).toContain("goal spec: no end check nope");
    w.cleanup();
    w = new CliWorld({ files: { ".flaiwheel/policies/bad.yaml": "policy: bad\nextends: story\nstarts: { issue: { labels: [bad, worse, worst] } }\ngoals:\n  spec: { by: writer, with: { check: slices } }\n" } });
    const r = w.run(["policy", "check"]);
    expect(r.stdout + r.stderr).toContain("goal spec: end check slices reads slices.json, which files doesn't name");
  });
});

describe("invariants: an overlay only narrows a goal's grants (I10)", () => {
  const check = (team: string) => {
    w = new CliWorld({ team });
    const r = w.run(["policy", "check"]);
    return r.stdout + r.stderr;
  };
  // spec-approved hooks the overlay to the policies that have a spec goal (story, and epic, whose spec is writer/slice)
  test("adding a looser grant to a goal that had no `may` is refused", () => {
    const out = check("overlays:\n  - goals:\n      spec: { by: writer, with: { may: { config: repo } } }\n      spec-approved: { on: spec }\n");
    expect(out).toContain("[loosens] story: team.yaml#1 loosens spec: loosens its grants: config isolated -> repo");
  });
  test("narrowing a builder's paths is accepted; widening them is refused", () => {
    w = new CliWorld({
      files: { ".flaiwheel/policies/docs.yaml": DOCS('{ exec: inspect, config: isolated, paths: ["docs/**", "README.md"] }') },
      team: 'overlays:\n  - goals:\n      code: { by: builder, with: { may: { paths: ["docs/**"] } } }\n',
    });
    const narrow = w.run(["policy", "check"]);
    expect(narrow.stdout + narrow.stderr).not.toContain("loosens docs");
    w.cleanup();
    w = new CliWorld({
      files: { ".flaiwheel/policies/docs.yaml": DOCS('{ exec: inspect, config: isolated, paths: ["docs/**"] }') },
      team: 'overlays:\n  - goals:\n      code: { by: builder, with: { may: { paths: ["docs/**", "src/**"] } } }\n',
    });
    const wide = w.run(["policy", "check"]);
    expect(wide.stdout + wide.stderr).toContain("[loosens] docs: team.yaml#1 loosens code: loosens its grants: paths docs/** -> docs/**, src/**");
  });
});
