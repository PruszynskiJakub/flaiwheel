/**
 * The claude harness end to end through the CLI with a fake `claude` binary (FLAIWHEEL_CLAUDE; no real claude
 * call, no network): what a writer and a judge are started with, the judge's snapshot kept while its run goes on
 * and dropped after, the run folder's shim out of reach, a crash, a time-limit stop, and an ended run whose
 * process is still there when the next run launches.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { groupAlive, guardSettings, runPid } from "../../src/adapters/harness-claude.ts";
import { CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;
afterEach(() => {
  for (const run of ["issue-1-r1", "issue-1-r2", "issue-1-r3", "issue-1-r4"]) {
    const pid = w ? runPid(w.home, run) : undefined;
    if (pid !== undefined && groupAlive(pid)) process.kill(-pid, "SIGKILL");
  }
  // a test that failed midway may leave a judge's read-only snapshot behind
  if (w) Bun.spawnSync(["chmod", "-R", "u+w", w.root]);
  w?.cleanup();
  w = undefined;
});

/**
 * A fake claude: records its argv (one per line), its env's FLAIWHEEL_* and CLAUDE* lines and its cwd to
 * `<root>/claude-<run>.args`, prints one assistant message with its usage (stream-json), then acts by FAKE_MODE:
 * `writer` writes spec.md and ends ok; `judge` records what it sees, takes a second, and ends ok; `crash` exits
 * without ending; `sleep` sleeps; `build-late` (a builder) commits ok.txt, ends ok, then a second later writes and
 * commits late.txt, as live run 2's builder did after `end ok`. `flaiwheel end` stops the run (NOTES, Live run
 * 2, N1), so nothing after it should happen; the result line at the end is printed only by a run that never ends.
 */
function fakeClaude(cw: CliWorld): string {
  const fake = join(cw.root, "fake-claude");
  const root = JSON.stringify(cw.root);
  writeFileSync(
    fake,
    `#!/bin/sh
out=${root}/claude-$FLAIWHEEL_RUN.args
printf '%s\\n' "$@" > "$out"
env | grep -E '^(FLAIWHEEL_|CLAUDE)' | sort >> "$out"
echo "cwd=$(pwd)" >> "$out"
echo '{"type":"assistant","message":{"id":"m1","usage":{"input_tokens":100,"output_tokens":20,"cache_read_input_tokens":5}}}'
case "$FAKE_MODE" in
  writer) printf 'spec\\n' > spec.md; flaiwheel end ok >/dev/null ;;
  judge)
    echo "snapshot-exists=$(test -d "$(pwd)" && echo yes)" >> "$out"
    echo "diff-file=$(cat "$FLAIWHEEL_HOME/runs/$FLAIWHEEL_RUN/diff.patch" | grep -c '^+ok$')" >> "$out"
    sleep 1
    flaiwheel end ok >/dev/null ;;
  crash) exit 0 ;;
  sleep) sleep 30 ;;
  build-late)
    printf 'ok\\n' > ok.txt; git add ok.txt; git -c user.name=b -c user.email=b@example.com commit -qm 'add ok.txt'
    flaiwheel end ok >/dev/null
    sleep 1
    printf 'late\\n' > late.txt; git add late.txt; git -c user.name=b -c user.email=b@example.com commit -qm 'late'
    echo late-commit-made >> "$out" ;;
esac
echo '{"type":"result","usage":{"input_tokens":1000,"output_tokens":200}}'
echo 'a warning on stderr' >&2
`,
  );
  chmodSync(fake, 0o755);
  return fake;
}

function crew(cw: CliWorld, claude: string[]): void {
  const line = (cap: string) => `  ${cap}: { harness: ${claude.includes(cap) ? "claude, model: sonnet" : "scripted"} }`;
  writeFileSync(join(cw.repo, ".flaiwheel", "crew.yaml"), `staff:\n${["writer", "builder", "judge", "decider"].map(line).join("\n")}\n`);
}

function args(cw: CliWorld, run: string): string[] {
  return readFileSync(join(cw.root, `claude-${run}.args`), "utf8").split("\n");
}

async function until(cond: () => boolean, ms = 10_000): Promise<void> {
  for (let i = 0; i < ms / 50 && !cond(); i++) await Bun.sleep(50);
  expect(cond()).toBe(true);
}

describe("the Bash guard hook as claude runs it (live run 1, B2)", () => {
  function hook(command: string): { code: number; stderr: string } {
    const settings = JSON.parse(guardSettings());
    const p = Bun.spawnSync(["sh", "-c", settings.hooks.PreToolUse[0].hooks[0].command], {
      stdin: Buffer.from(JSON.stringify({ hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command } })),
      stdout: "pipe",
      stderr: "pipe",
    });
    return { code: p.exitCode ?? -1, stderr: p.stderr.toString() };
  }
  test("the hook command from --settings refuses git and cat with exit 2, lets flaiwheel through", () => {
    expect(hook("git log --oneline -3; git status --short")).toEqual({ code: 2, stderr: expect.stringContaining("refused: `git` is not flaiwheel") });
    expect(hook("ls -a && cat README.md").code).toBe(2);
    expect(hook("flaiwheel status; flaiwheel end ok --note 'done'")).toEqual({ code: 0, stderr: "" });
  });
});

describe("the claude harness end to end, with a fake claude", () => {
  test("a writer: restricted, no run folder to write, the shim read-only; FLAIWHEEL_CLAUDE not passed on; run.cost once", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "writer", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli" };
    const t1 = w.tick(env);
    expect(t1).toContain("issue-1:5 runtime run.started issue-1-r1 writer (claude sonnet, subject folder)");
    await until(() => w!.kinds().includes("run.ended") && !groupAlive(runPid(w!.home, "issue-1-r1")!));
    const a = args(w, "issue-1-r1");
    expect(a.slice(0, 1)).toEqual(["-p"]);
    expect(a).toContain("--restricted");
    expect(a).toContain("--strict-mcp-config");
    expect(a).not.toContain("--dangerously-skip-permissions");
    // the subject folder is its cwd; it reads the repo in its snapshot at the base (R3); the run folder is out of reach
    expect(a.filter((l, i) => a[i - 1] === "--add-dir")).toEqual([join(w.home, "snapshots", "issue-1-r1")]);
    expect(a[a.indexOf("--model") + 1]).toBe("sonnet");
    expect(a).toContain("FLAIWHEEL_RUN=issue-1-r1");
    expect(a).toContain(`cwd=${join(w.home, "subjects", "issue-1")}`);
    expect(a.some((l) => l.startsWith("FLAIWHEEL_CLAUDE="))).toBe(false);
    expect(a.some((l) => l.startsWith("CLAUDECODE=") || l.startsWith("CLAUDE_CODE_"))).toBe(false);
    // the shim every agent command runs, and the pid file the reconciler kills by, are read-only
    expect(statSync(join(w.home, "runs", "issue-1-r1", "bin", "flaiwheel")).mode & 0o222).toBe(0);
    expect(statSync(join(w.home, "runs", "issue-1-r1", "pid")).mode & 0o222).toBe(0);

    const t2 = entryLines(w.tick(env));
    expect(t2[0]).toBe("issue-1:7 runtime run.cost issue-1-r1 125 tokens"); // the stderr line doesn't hide the usage
    expect(t2.some((l) => / runtime evidence spec ok · text /.test(l))).toBe(true);
    expect(w.entries().filter((e) => e.kind === "run.cost")).toHaveLength(1);
    expect(existsSync(join(w.home, "snapshots", "issue-1-r1"))).toBe(false); // dropped once the run is over
    expect(w.tick(env)).toEqual(["nothing to do"]);
  }, 60_000);

  test("a judge: no git and no write tool; it reads the diff from its run folder; its snapshot is kept while it runs, dropped after", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["judge"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "judge" };
    w.tick(env);
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick(env); // builder (scripted), then the judge is planned
    const t = w.tick(env); // the judge starts, detached
    expect(t.some((l) => / runtime run\.started issue-1-r3 judge \(claude sonnet, snapshot at [0-9a-f]{40}\)$/.test(l))).toBe(true);
    const snapshot = join(w.home, "snapshots", "issue-1-r3");
    expect(existsSync(snapshot)).toBe(true); // the launcher returned; the run still reads it
    // the writer's (scripted) run.ended is already there: wait for the judge's own
    await until(() => w!.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r3"));
    const a = args(w, "issue-1-r3");
    expect(a).toContain("--restricted");
    expect(a[a.indexOf("--tools") + 1]).toBe("Read,Glob,Grep,Bash");
    const allowed = a.slice(a.indexOf("--allowedTools") + 1, a.indexOf("--disallowedTools"));
    expect(allowed).toEqual(["Read", "Glob", "Grep", "Bash(flaiwheel:*)"]);
    expect(a).toContain("Bash(git:*)");
    expect(a).toContain("snapshot-exists=yes");
    expect(a).toContain("diff-file=1"); // the builder's `+ok` line
    expect(a).toContain(`cwd=${snapshot}`);
    expect(statSync(join(w.home, "runs", "issue-1-r3", "diff.patch")).mode & 0o222).toBe(0);
    await until(() => !groupAlive(runPid(w!.home, "issue-1-r3")!)); // `end` stopped it
    w.tick(env);
    expect(existsSync(snapshot)).toBe(false);
    expect(existsSync(join(w.home, "runs", "issue-1-r3", "done"))).toBe(true);
  }, 60_000);

  test("a claude run that exits without ending crashes on the next tick, and is retried", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "crash" };
    w.tick(env);
    await until(() => !groupAlive(runPid(w!.home, "issue-1-r1")!));
    const t = entryLines(w.tick(env));
    expect(t[0]).toBe("issue-1:6 runtime run.crashed issue-1-r1");
    expect(t[1]).toBe("issue-1:7 runtime run.cost issue-1-r1 125 tokens"); // what its transcript reported before it went
    expect(t[2]).toBe("issue-1:8 runtime run.planned issue-1-r2 writer for spec: retry after crash of issue-1-r1");
  }, 60_000);

  test("a claude run past the time limit is stopped and its process group killed", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "sleep" };
    w.tick(env);
    const pid = runPid(w.home, "issue-1-r1")!;
    expect(groupAlive(pid)).toBe(true);
    expect(entryLines(w.tick(env))).toEqual([]); // within the limit: still live
    w.now = new Date(Date.now() + 2 * 3600_000).toISOString(); // past `time: 60m`
    const t = entryLines(w.tick(env));
    expect(t[0]).toBe("issue-1:6 runtime run.stopped issue-1-r1 time");
    await until(() => !groupAlive(pid));
  }, 60_000);

  test("`flaiwheel end` stops a claude run: a builder's commit after `end ok` never lands, and run.cost comes from its transcript (live run 2, N1)", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["builder"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "build-late" };
    w.tick(env);
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick(env); // the builder starts, detached
    await until(() => w!.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r2"));
    const pid = runPid(w.home, "issue-1-r2")!;
    await until(() => !groupAlive(pid), 1_000); // killed at its end, not a minute later
    await Bun.sleep(1_500); // past the fake's `sleep 1`: had it lived, late.txt would be committed by now
    expect(readFileSync(join(w.root, "claude-issue-1-r2.args"), "utf8")).not.toContain("late-commit-made");
    expect(existsSync(join(w.home, "worktrees", "issue-1", "late.txt"))).toBe(false);
    const log = Bun.spawnSync(["git", "log", "--format=%s", "story/issue-1"], { cwd: w.repo }).stdout.toString();
    expect(log).not.toContain("late");
    const transcript = readFileSync(join(w.home, "runs", "issue-1-r2", "transcript.jsonl"), "utf8");
    expect(transcript).toContain('"type":"assistant"');
    expect(transcript).not.toContain('"type":"result"'); // stopped before claude's last turn
    const t = entryLines(w.tick(env));
    expect(t).toContain("issue-1:13 runtime run.cost issue-1-r2 125 tokens");
    expect(t.some((l) => / runtime evidence code ok /.test(l))).toBe(true);
  }, 60_000);

  // A process group the runtime can't kill (a root-owned group: kill says EPERM), standing in for an ended run
  // whose process is still there after the kill (live run 2, N1: GOLDENS 12's update-branch must not touch the
  // worktree while it is). Skipped as root, where the kill would work.
  const rootGroup = (() => {
    if (process.getuid?.() === 0) return undefined;
    const ps = Bun.spawnSync(["ps", "-axo", "pid=,pgid=,uid="]).stdout.toString();
    for (const line of ps.split("\n")) {
      const [pid, pgid, uid] = line.trim().split(/\s+/).map(Number);
      if (pid !== undefined && pid > 1 && pid === pgid && uid === 0) return pid;
    }
    return undefined;
  })();

  test.skipIf(rootGroup === undefined)("while an ended run's process is still there, no worktree door crosses and no run launches (live run 2, N1)", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["judge"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "judge" };
    w.tick(env);
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick(env); // builder (scripted); the judge is planned
    w.tick(env); // the judge starts, detached
    await until(() => w!.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r3"));
    const pidFile = join(w.home, "runs", "issue-1-r3", "pid");
    const own = readFileSync(pidFile, "utf8");
    await until(() => !groupAlive(Number(own)));
    chmodSync(pidFile, 0o644);
    writeFileSync(pidFile, `${rootGroup}\n`);
    try {
      const t = w.tick(env);
      expect(t).toContain("issue-1: issue-1-r3 ended and its process is still there; its worktree is left alone");
      expect(t.some((l) => / runtime evidence review ok /.test(l))).toBe(true);
      expect(t.some((l) => /open-pr/.test(l))).toBe(true); // not a worktree door
      expect(w.entries().some((e) => e.kind === "door.requested" && e.data.door === "update-branch")).toBe(false);
    } finally {
      writeFileSync(pidFile, own);
    }
    const t2 = w.tick(env); // the process is gone: update-branch crosses
    expect(t2.some((l) => /update-branch/.test(l))).toBe(true);
    expect(w.entries().some((e) => e.kind === "door.requested" && e.data.door === "update-branch")).toBe(true);
  }, 60_000);
});
