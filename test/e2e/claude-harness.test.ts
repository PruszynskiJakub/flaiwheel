/**
 * The claude harness end to end through the CLI with a fake `claude` binary (FLAIWHEEL_CLAUDE; no real claude
 * call, no network): what a writer and a judge are started with, the judge's snapshot kept while its run goes on
 * and dropped after, the run folder's shim out of reach, a crash, a time-limit stop, and an ended run whose
 * process is still there when the next run launches.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, rmSync, existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { groupAlive, runPid } from "../../src/adapters/harness-claude.ts";
import { DOORS_DENIED } from "../../src/vocab/index.ts";
import { CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;

/** Credential variables a non-builder run's env drops (SPEC §10.3). */
const CREDENTIALS = { SSH_AUTH_SOCK: "/tmp/agent.sock", GH_TOKEN: "t0ken", GITHUB_TOKEN: "t0ken", GH_ENTERPRISE_TOKEN: "t0ken", GIT_ASKPASS: "/bin/true", SSH_ASKPASS: "/bin/true", GIT_SSH_COMMAND: "ssh -i k", GIT_CONFIG_PARAMETERS: "'credential.helper'='x'", GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "credential.helper", GIT_CONFIG_VALUE_0: "x", NPM_TOKEN: "t0ken", AWS_SECRET_ACCESS_KEY: "t0ken" };
afterEach(() => {
  for (const run of ["issue-1-r1", "issue-1-r2", "issue-1-r3", "issue-1-r4"]) {
    const pid = w ? runPid(w.home, run) : undefined;
    if (pid === undefined || !groupAlive(pid)) continue;
    try {
      process.kill(-pid, "SIGKILL");
    } catch (err) {
      // macOS answers EPERM for a group whose members are all zombies not yet reaped (groupAlive counts EPERM
      // as alive), and ESRCH once the group went between the check and the kill: nothing is left to kill
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "ESRCH") throw err;
    }
  }
  // a test that failed midway may leave the escaped process (FAKE_MODE escape) behind
  const escaped = w ? join(w.root, "escape-issue-1-r1.pid") : undefined;
  if (escaped && existsSync(escaped)) {
    try {
      process.kill(Number(readFileSync(escaped, "utf8")), "SIGKILL");
    } catch {
      // gone
    }
  }
  // a test that failed midway may leave a judge's read-only snapshot behind
  if (w) Bun.spawnSync(["chmod", "-R", "u+w", w.root]);
  w?.cleanup();
  w = undefined;
});

/**
 * A fake claude: records its argv (one per line), its env's FLAIWHEEL_* and CLAUDE* lines and its cwd to
 * `<root>/claude-<run>.args`, prints its init line and one assistant message as Claude Code 2.1.336 does
 * (stream-json; the message_start usage, whose output_tokens is a placeholder, 1) and writes that message at its
 * final usage (output 20, with a stop_reason) to its session file under `$HOME/.claude/projects/` (NOTES, Live
 * run 3), then acts by FAKE_MODE:
 * `writer` writes spec.md and ends ok; `judge` records what it sees, takes a second, and ends ok; `crash` exits
 * without ending; `sleep` sleeps; `build-late` (a builder) commits ok.txt, ends ok, then a second later writes and
 * commits late.txt, as live run 2's builder did after `end ok`; `escape` (a writer) starts, through bun, a process
 * in a session of its own that appends to `<root>/escape-<run>.log` for ever, then ends ok; `end-throws` (a
 * writer) makes its news cursor a folder (so the end's reply fails after `run.ended`), ends ok, and a second later
 * notes `after-end`. `flaiwheel end` stops the run (NOTES, Live run 2, N1), so nothing after it should happen; the
 * result line at the end is printed only by a run that never ends.
 */
function fakeClaude(cw: CliWorld): string {
  const fake = join(cw.root, "fake-claude");
  const root = JSON.stringify(cw.root);
  // the escaping process: a child in a session and group of its own (detached), kept a descendant by its parent
  const escaper = join(cw.root, "escaper.js");
  writeFileSync(
    escaper,
    `const { spawn } = require("node:child_process");
const { writeFileSync } = require("node:fs");
const [log, pidFile] = process.argv.slice(2);
const c = spawn("sh", ["-c", "while :; do echo x >> " + JSON.stringify(log) + "; sleep 0.05; done"], { detached: true, stdio: "ignore" });
writeFileSync(pidFile, String(c.pid));
setInterval(() => {}, 1e6);
`,
  );
  writeFileSync(
    fake,
    `#!/bin/sh
out=${root}/claude-$FLAIWHEEL_RUN.args
printf '%s\\n' "$@" > "$out"
env | grep -E '^(FLAIWHEEL_|CLAUDE|SSH_AUTH_SOCK=|GH_TOKEN=|GITHUB_TOKEN=|GH_ENTERPRISE_TOKEN=|GIT_ASKPASS=|SSH_ASKPASS=|GIT_SSH|GIT_CONFIG_|NPM_TOKEN=|AWS_)' | sort >> "$out"
echo "cwd=$(pwd)" >> "$out"
sid="fake-session-$FLAIWHEEL_RUN"
echo '{"type":"system","subtype":"init","session_id":"'"$sid"'"}'
echo '{"type":"assistant","message":{"id":"m1","stop_reason":null,"usage":{"input_tokens":100,"output_tokens":1,"cache_read_input_tokens":5}}}'
sdir="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/-fake-cwd"
mkdir -p "$sdir"
echo '{"type":"assistant","message":{"id":"m1","stop_reason":"tool_use","usage":{"input_tokens":100,"output_tokens":20,"cache_read_input_tokens":5}}}' > "$sdir/$sid.jsonl"
case "$FAKE_MODE" in
  hooks)
    # play Claude Code's side of flaiwheel's hooks from --settings: three stops, a compaction, a later prompt
    settings=""; prev=""
    for a in "$@"; do [ "$prev" = "--settings" ] && settings="$a"; prev="$a"; done
    hook() { "$FAKE_BUN" -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(s.hooks[process.argv[2]][0].hooks[0].command)' "$settings" "$1"; }
    stop=$(hook Stop); remind=$(hook SessionStart); prompt=$(hook UserPromptSubmit)
    for i in 1 2 3; do echo '{"hook_event_name":"Stop","stop_hook_active":false}' | sh -c "$stop" >> "$out.hooks"; echo "stop exit $?" >> "$out.hooks"; done
    echo '{"hook_event_name":"SessionStart","source":"compact"}' | sh -c "$remind" >> "$out.hooks"
    echo '{"hook_event_name":"SessionStart","source":"startup"}' | sh -c "$remind" >> "$out.hooks"
    echo '{"hook_event_name":"UserPromptSubmit","prompt":"go on"}' | sh -c "$prompt" >> "$out.hooks"
    printf 'spec\n' > spec.md; flaiwheel end ok >/dev/null ;;
  writer) printf 'spec\\n' > spec.md; flaiwheel end ok >/dev/null ;;
  judge)
    echo "snapshot-exists=$(test -d "$(pwd)" && echo yes)" >> "$out"
    echo "diff-file=$(cat "$FLAIWHEEL_HOME/runs/$FLAIWHEEL_RUN/inputs/diff.patch" | grep -c '^+ok$')" >> "$out"
    echo "remotes=$(git remote | tr '\\n' ' ')" >> "$out"
    echo "head=$(git rev-parse HEAD)" >> "$out"
    sleep 1
    flaiwheel end ok >/dev/null ;;
  escape)
    printf 'spec\\n' > spec.md
    "$FAKE_BUN" ${JSON.stringify(escaper)} ${root}/escape-$FLAIWHEEL_RUN.log ${root}/escape-$FLAIWHEEL_RUN.pid &
    while [ ! -s ${root}/escape-$FLAIWHEEL_RUN.pid ]; do sleep 0.05; done
    flaiwheel end ok >/dev/null ;;
  end-throws)
    printf 'spec\\n' > spec.md
    rm -f "$FLAIWHEEL_HOME/runs/$FLAIWHEEL_RUN/cursor"; mkdir "$FLAIWHEEL_HOME/runs/$FLAIWHEEL_RUN/cursor"
    flaiwheel end ok >/dev/null 2>&1
    sleep 1
    echo after-end >> "$out" ;;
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

describe("flaiwheel's hooks as claude runs them (SPEC §10.8)", () => {
  test("a run without run.ended is blocked from stopping twice, then let go; the reminder after a compaction and a later prompt; nothing once ended", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "hooks", FAKE_BUN: process.execPath };
    w.tick(env);
    await until(() => w!.kinds().includes("run.ended"));
    const settingsFile = join(w.home, "runs", "issue-1-r1", "settings.json");
    expect(args(w, "issue-1-r1")[args(w, "issue-1-r1").indexOf("--settings") + 1]).toBe(settingsFile);
    expect(Object.keys(JSON.parse(readFileSync(settingsFile, "utf8")).hooks).sort()).toEqual(["SessionStart", "Stop", "UserPromptSubmit"]); // hooks only, none on tool calls (D9)
    const lines = readFileSync(join(w.root, "claude-issue-1-r1.args.hooks"), "utf8").trim().split("\n");
    const reason = "You have not ended: write spec.md, then flaiwheel end ok (or flaiwheel ask, then flaiwheel end waiting; or flaiwheel end stuck --note <why>).";
    const reminder = "You are run issue-1-r1, the writer for goal spec of issue-1. Run flaiwheel brief to read your brief again; end once with flaiwheel end.";
    expect(lines).toEqual([
      JSON.stringify({ decision: "block", reason }),
      "stop exit 0",
      JSON.stringify({ decision: "block", reason }),
      "stop exit 0",
      "stop exit 0", // the third stop is let through: at most 2 blocks per run
      JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: reminder } }),
      JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: reminder } }),
    ]);
    expect(readFileSync(join(w.home, "runs", "issue-1-r1", "stop-blocks"), "utf8")).toBe("2\n");
    // once the run has ended, the Stop hook never blocks (a fresh count would allow 2 more otherwise)
    rmSync(join(w.home, "runs", "issue-1-r1", "stop-blocks"));
    const stop = JSON.parse(readFileSync(settingsFile, "utf8")).hooks.Stop[0].hooks[0].command;
    const p = Bun.spawnSync(["sh", "-c", stop], {
      stdin: Buffer.from('{"hook_event_name":"Stop"}'),
      env: { ...w.env(), FLAIWHEEL_RUN: "issue-1-r1", FLAIWHEEL_SUBJECT: "issue-1" },
      stdout: "pipe",
    });
    expect([p.exitCode, p.stdout.toString()]).toEqual([0, ""]);
    // its own error (no run here) allows
    const q = Bun.spawnSync(["sh", "-c", stop], { stdin: Buffer.from("{}"), env: { PATH: process.env.PATH! }, stdout: "pipe" });
    expect([q.exitCode, q.stdout.toString()]).toEqual([0, ""]);
  }, 60_000);
});

describe("the claude harness end to end, with a fake claude", () => {
  test("a writer: restricted, no run folder to write, the shim read-only; FLAIWHEEL_CLAUDE not passed on; run.cost once", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "writer", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", ...CREDENTIALS };
    const t1 = w.tick(env);
    expect(t1).toContain("issue-1:5 runtime run.started issue-1-r1 writer (claude sonnet, subject folder)");
    await until(() => w!.kinds().includes("run.ended") && !groupAlive(runPid(w!.home, "issue-1-r1")!));
    const a = args(w, "issue-1-r1");
    expect(a.slice(0, 1)).toEqual(["-p"]);
    expect(a).toContain("--restricted");
    expect(a).toContain("--strict-mcp-config");
    expect(a).not.toContain("--dangerously-skip-permissions");
    // the subject folder is its cwd; it reads the repo in its snapshot at the base (R3), its inputs (D8) and its plugin (D10); the run folder is out of reach
    const plugin = join(w.home, "runs", "issue-1-r1", "plugin");
    expect(a.filter((l, i) => a[i - 1] === "--add-dir")).toEqual([join(w.home, "snapshots", "issue-1-r1"), join(w.home, "runs", "issue-1-r1", "inputs"), plugin]);
    expect(a[a.indexOf("--plugin-dir") + 1]).toBe(plugin);
    expect(a[a.indexOf("--tools") + 1]).toBe("Read,Glob,Grep,Edit,Write,Bash,Skill");
    // no check for a run that can write: it would run a file the run wrote (SPEC §10.3); the doors are denied
    expect(a.slice(a.indexOf("--allowedTools") + 1, a.indexOf("--disallowedTools"))).toEqual(["Read", "Glob", "Grep", "Edit", "Write", "Bash(flaiwheel:*)"]);
    expect(a).toContain(`Edit(/${plugin}/**)`);
    for (const d of DOORS_DENIED) expect(a).toContain(d);
    expect(readFileSync(join(plugin, "skills", "flaiwheel-spec", "SKILL.md"), "utf8")).toContain("name: flaiwheel-spec");
    // a non-builder's env carries no credentials (SPEC §10.3)
    for (const k of Object.keys(CREDENTIALS)) expect(a.some((l) => l.startsWith(`${k}=`))).toBe(false);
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

  test("a judge: no write tool; it reads the diff from its run folder; its snapshot has no remote, is kept while it runs, dropped after", async () => {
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
    // nothing installed into the snapshot: its skill is in the run's plugin, read-only (D10)
    expect(existsSync(join(snapshot, ".claude"))).toBe(false);
    expect(statSync(join(w.home, "runs", "issue-1-r3", "plugin", "skills", "flaiwheel-review", "SKILL.md")).mode & 0o222).toBe(0);
    // a separate clone, not a worktree of the owner's repo
    expect(Bun.spawnSync(["git", "worktree", "list"], { cwd: w.repo }).stdout.toString()).not.toContain("snapshots");
    // the writer's (scripted) run.ended is already there: wait for the judge's own
    await until(() => w!.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r3"));
    const a = args(w, "issue-1-r3");
    expect(a).toContain("--restricted");
    expect(a[a.indexOf("--tools") + 1]).toBe("Read,Glob,Grep,Bash,Skill");
    const allowed = a.slice(a.indexOf("--allowedTools") + 1, a.indexOf("--disallowedTools"));
    expect(allowed).toEqual(["Read", "Glob", "Grep", "Bash(flaiwheel:*)", "Bash(sh test.sh:*)"]);
    expect(a).not.toContain("Bash(git:*)"); // read-only git runs unasked (D9)
    expect(a).toContain("remotes="); // no remote: a push from it has nowhere configured to go (SPEC §10.1)
    const head = Bun.spawnSync(["git", "rev-parse", "story/issue-1"], { cwd: w.repo }).stdout.toString().trim();
    expect(a).toContain(`head=${head}`);
    expect(a).toContain("snapshot-exists=yes");
    expect(a).toContain("diff-file=1"); // the builder's `+ok` line
    expect(a).toContain(`cwd=${snapshot}`);
    expect(statSync(join(w.home, "runs", "issue-1-r3", "inputs", "diff.patch")).mode & 0o222).toBe(0);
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
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "build-late", ...CREDENTIALS };
    w.tick(env);
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick(env); // the builder starts, detached
    await until(() => w!.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r2"));
    const pid = runPid(w.home, "issue-1-r2")!;
    await until(() => !groupAlive(pid), 1_000); // killed at its end, not a minute later
    await Bun.sleep(1_500); // past the fake's `sleep 1`: had it lived, late.txt would be committed by now
    expect(readFileSync(join(w.root, "claude-issue-1-r2.args"), "utf8")).not.toContain("late-commit-made");
    // the builder works with the real remote and keeps the owner's credentials (SPEC §10.3)
    expect(readFileSync(join(w.root, "claude-issue-1-r2.args"), "utf8")).toContain("GH_TOKEN=t0ken");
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

  test("`flaiwheel end` stops the whole process tree: a process the agent started in a session of its own stops too (live run 3)", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "escape", FAKE_BUN: process.execPath };
    w.tick(env);
    await until(() => w!.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r1"));
    const escaped = Number(readFileSync(join(w.root, "escape-issue-1-r1.pid"), "utf8"));
    const log = join(w.root, "escape-issue-1-r1.log");
    const alive = () => {
      try {
        process.kill(escaped, 0);
        return true;
      } catch {
        return false;
      }
    };
    await until(() => !alive(), 2_000);
    const size = existsSync(log) ? statSync(log).size : 0;
    await Bun.sleep(300);
    expect(existsSync(log) ? statSync(log).size : 0).toBe(size); // nobody writes any more
  }, 60_000);

  test("the end's reply failing after `run.ended` still stops the run (live run 3)", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "end-throws" };
    w.tick(env);
    await until(() => w!.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r1"));
    await until(() => !groupAlive(runPid(w!.home, "issue-1-r1")!), 1_000);
    await Bun.sleep(1_500); // past the fake's `sleep 1`
    expect(readFileSync(join(w.root, "claude-issue-1-r1.args"), "utf8")).not.toContain("after-end");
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
      // no run launches: the PR body's writer is planned, not started, so the PR (not a worktree door) waits for it
      expect(t.some((l) => / runtime run\.planned issue-1-r4 writer\/pr for description/.test(l))).toBe(true);
      expect(t.some((l) => / runtime run\.started issue-1-r4 /.test(l))).toBe(false);
      expect(w.entries().some((e) => e.kind === "door.requested" && e.data.door === "update-branch")).toBe(false);
    } finally {
      writeFileSync(pidFile, own);
    }
    const t2 = w.tick(env); // the process is gone: update-branch crosses
    expect(t2.some((l) => /update-branch/.test(l))).toBe(true);
    expect(w.entries().some((e) => e.kind === "door.requested" && e.data.door === "update-branch")).toBe(true);
  }, 60_000);
  test.skipIf(rootGroup === undefined)("a run whose process turns up between the reconcile and a worktree door holds the door (live run 3)", async () => {
    w = new CliWorld({ agents: HAPPY });
    crew(w, ["judge"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "judge" };
    w.tick(env);
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick(env); // builder (scripted); the judge is planned
    w.tick(env); // the judge starts, detached
    await until(() => w!.entries().some((e) => e.kind === "run.ended" && e.run === "issue-1-r3"));
    const run = join(w.home, "runs", "issue-1-r3");
    await until(() => !groupAlive(Number(readFileSync(join(run, "pid"), "utf8"))));
    // the reconcile finds the judge gone; then, during the settle, open-pr's push makes its process "still there"
    // again (no `done` yet, a group the runtime can't kill), as a run that ended after the reconcile would be
    const hook = join(w.root, "remote.git", "hooks", "post-receive");
    writeFileSync(
      hook,
      `#!/bin/sh
grep -q story/issue-1 || exit 0
[ -e ${JSON.stringify(run)}/hooked ] && exit 0
touch ${JSON.stringify(run)}/hooked
rm -f ${JSON.stringify(run)}/done
chmod 644 ${JSON.stringify(run)}/pid
cp ${JSON.stringify(run)}/pid ${JSON.stringify(run)}/pid.own
echo ${rootGroup} > ${JSON.stringify(run)}/pid
`,
    );
    chmodSync(hook, 0o755);
    try {
      const t = w.tick(env);
      expect(t.some((l) => /open-pr/.test(l))).toBe(true);
      expect(t).toContain("issue-1: issue-1-r3 ended and its process is still there; its worktree is left alone");
      expect(w.entries().some((e) => e.kind === "door.requested" && e.data.door === "update-branch")).toBe(false);
    } finally {
      if (existsSync(join(run, "pid.own"))) writeFileSync(join(run, "pid"), readFileSync(join(run, "pid.own")));
    }
    const t2 = w.tick(env); // the process is gone: update-branch crosses
    expect(t2.some((l) => /update-branch/.test(l))).toBe(true);
  }, 60_000);
});
