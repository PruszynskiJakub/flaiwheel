/**
 * The claude harness end to end through the CLI with a fake `claude` binary (FLAIWHEEL_CLAUDE; no real claude
 * call, no network): flaiwheel's hooks as Claude Code would run them (SPEC §10.6), what a copy run and a worktree
 * run are started with (the one tool policy, the plugin, the user's env without the home, SPEC §10.3), `run.cost`,
 * a crash, a time-limit stop, `flaiwheel end` stopping the whole process tree, an executor list falling back past
 * a claude that isn't there, and an ended run whose process is still there when the next run launches.
 */
import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { OUTWARD_DENIED, groupAlive, PLUGIN_DIR, realPath, runPid } from "../../src/adapters/harness-claude.ts";
import { CliWorld, entryLines, HAPPY } from "../helpers/cli-world.ts";

let w: CliWorld | undefined;

/** The user's own variables, credentials among them: a run gets them as is (SPEC §10.3). */
const USER_ENV = { AWS_SECRET: "s3cret", GH_TOKEN: "t0ken", SSH_AUTH_SOCK: "/tmp/agent.sock" };

afterEach(() => {
  for (const run of ["issue-1-r1", "issue-1-r2", "issue-1-r3", "issue-1-r4"]) {
    const pid = w ? runPid(w.state, run) : undefined;
    if (pid === undefined || !groupAlive(pid)) continue;
    try {
      process.kill(-pid, "SIGKILL");
    } catch (err) {
      // macOS answers EPERM for a group whose members are all zombies not yet reaped, and ESRCH once it went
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
  if (w) Bun.spawnSync(["chmod", "-R", "u+w", w.root]);
  w?.cleanup();
  w = undefined;
});

/**
 * A fake claude: records its argv (one per line), its env's FLAIWHEEL_*, CLAUDE* and USER_ENV lines and its cwd to
 * `<root>/claude-<run>.args`, prints its init line and one assistant message as Claude Code 2.1.336 does
 * (stream-json; the message_start usage, whose output_tokens is a placeholder, 1) and writes that message at its
 * final usage (output 20, with a stop_reason) to its session file under `$HOME/.claude/projects/`, then acts by
 * FAKE_MODE:
 * - `hooks` plays Claude Code's side of the hooks in `--settings`, then delivers spec.md and ends ok;
 * - `spec` delivers spec.md and ends ok;
 * - `ask` asks a question and ends waiting;
 * - `review` records its copy's remotes and head, takes a second, delivers an empty findings.json and ends ok;
 * - `crash` exits without ending; `sleep` sleeps;
 * - `build-late` (code) commits ok.txt, ends ok, then a second later commits late.txt;
 * - `escape` (spec) starts, through bun, a process in a session of its own that appends to `<root>/escape-<run>.log`
 *   for ever, then delivers and ends ok.
 * `flaiwheel end` stops the run, so nothing after it should happen; the result line at the end is printed only by
 * a run that never ends.
 */
function fakeClaude(cw: CliWorld): string {
  const fake = join(cw.root, "fake-claude");
  const root = JSON.stringify(cw.root);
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
env | grep -E '^(FLAIWHEEL_|CLAUDE|AWS_SECRET=|GH_TOKEN=|SSH_AUTH_SOCK=)' | sort >> "$out"
echo "cwd=$(pwd -P)" >> "$out"
sid="fake-session-$FLAIWHEEL_RUN"
echo '{"type":"system","subtype":"init","session_id":"'"$sid"'"}'
echo '{"type":"assistant","message":{"id":"m1","stop_reason":null,"usage":{"input_tokens":100,"output_tokens":1,"cache_read_input_tokens":5}}}'
sdir="\${CLAUDE_CONFIG_DIR:-$HOME/.claude}/projects/-fake-cwd"
mkdir -p "$sdir"
echo '{"type":"assistant","message":{"id":"m1","stop_reason":"tool_use","usage":{"input_tokens":100,"output_tokens":20,"cache_read_input_tokens":5}}}' > "$sdir/$sid.jsonl"
case "$FAKE_MODE" in
  hooks)
    settings=""; prev=""
    for a in "$@"; do [ "$prev" = "--settings" ] && settings="$a"; prev="$a"; done
    hook() { "$FAKE_BUN" -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")); console.log(s.hooks[process.argv[2]][0].hooks[0].command)' "$settings" "$1"; }
    stop=$(hook Stop); remind=$(hook SessionStart); prompt=$(hook UserPromptSubmit)
    for i in 1 2 3; do echo '{"hook_event_name":"Stop","stop_hook_active":false}' | sh -c "$stop" >> "$out.hooks"; echo "stop exit $?" >> "$out.hooks"; done
    echo '{"hook_event_name":"SessionStart","source":"compact"}' | sh -c "$remind" >> "$out.hooks"
    echo '{"hook_event_name":"SessionStart","source":"startup"}' | sh -c "$remind" >> "$out.hooks"
    echo '{"hook_event_name":"UserPromptSubmit","prompt":"go on"}' | sh -c "$prompt" >> "$out.hooks"
    printf 'spec\\n' > "$FLAIWHEEL_OUT/spec.md"; flaiwheel end ok >/dev/null ;;
  spec) printf 'spec\\n' > "$FLAIWHEEL_OUT/spec.md"; flaiwheel end ok >/dev/null ;;
  ask) flaiwheel question 'Which file should hold it?' >/dev/null; flaiwheel end waiting >/dev/null ;;
  review)
    echo "remotes=$(git remote | tr '\\n' ' ')" >> "$out"
    echo "head=$(git rev-parse HEAD)" >> "$out"
    sleep 1
    printf '{"raised": [], "resolved": []}' > "$FLAIWHEEL_OUT/findings.json"
    flaiwheel end ok >/dev/null ;;
  escape)
    printf 'spec\\n' > "$FLAIWHEEL_OUT/spec.md"
    "$FAKE_BUN" ${JSON.stringify(escaper)} ${root}/escape-$FLAIWHEEL_RUN.log ${root}/escape-$FLAIWHEEL_RUN.pid &
    while [ ! -s ${root}/escape-$FLAIWHEEL_RUN.pid ]; do sleep 0.05; done
    flaiwheel end ok >/dev/null ;;
  crash) exit 0 ;;
  sleep) sleep 30 ;;
  build-late)
    printf 'ok\\n' > ok.txt; git add ok.txt; git -c user.name=b -c user.email=b@example.com commit -qm 'add ok.txt'
    flaiwheel check tests >/dev/null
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

/** repo.yaml with the named `by:` executors on claude (model sonnet), the others scripted. */
function repoYaml(claude: string[], extra = ""): string {
  const line = (name: string) => `  ${name}: ${claude.includes(name) ? "{ harness: claude, model: sonnet }" : "{ harness: scripted }"}`;
  return `owner: you\nchecks: { tests: sh test.sh }\nexecutors:\n${["coder", "reviewer", "writer"].map(line).join("\n")}\n${extra}`;
}

function world(claude: string[], extra = ""): CliWorld {
  return new CliWorld({ agents: HAPPY, files: { ".flaiwheel/repo.yaml": repoYaml(claude, extra) } });
}

function args(cw: CliWorld, run: string): string[] {
  return readFileSync(join(cw.root, `claude-${run}.args`), "utf8").split("\n");
}

function ended(cw: CliWorld, run: string): boolean {
  return cw.entries().some((e) => e.kind === "run.ended" && e.run === run);
}

/** Tick until the run starts (a few ticks at most); the lines of the tick it started in. */
function tickUntilStarted(cw: CliWorld, run: string, env: Record<string, string>): string[] {
  for (let i = 0; i < 5; i++) {
    const t = cw.tick(env);
    if (cw.entries().some((e) => e.kind === "run.started" && e.data.run === run)) return t;
  }
  throw new Error(`${run} never started`);
}

async function until(cond: () => boolean, ms = 10_000): Promise<void> {
  for (let i = 0; i < ms / 50 && !cond(); i++) await Bun.sleep(50);
  expect(cond()).toBe(true);
}

/** The file-tool denies on a folder, as the claude command carries them. */
const denies = (dir: string) => ["Edit", "Write", "NotebookEdit"].map((t) => `${t}(/${realPath(dir)}/**)`);

describe("flaiwheel's hooks as claude runs them (SPEC §10.6)", () => {
  test("a run without run.ended is blocked from stopping twice, then let go; the reminder after a compaction and a later prompt; nothing once ended", async () => {
    w = world(["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "hooks", FAKE_BUN: process.execPath };
    w.tick(env);
    await until(() => ended(w!, "issue-1-r1"));
    const settingsFile = join(w.state, "runs", "issue-1-r1", "settings.json");
    const a = args(w, "issue-1-r1");
    expect(a[a.indexOf("--settings") + 1]).toBe(settingsFile);
    const settings = JSON.parse(readFileSync(settingsFile, "utf8"));
    expect(Object.keys(settings)).toEqual(["hooks"]);
    expect(Object.keys(settings.hooks).sort()).toEqual(["SessionStart", "Stop", "UserPromptSubmit"]); // no PreToolUse
    const lines = readFileSync(join(w.root, "claude-issue-1-r1.args.hooks"), "utf8").trim().split("\n");
    const reason = "You have not ended: write spec.md to $FLAIWHEEL_OUT, then `flaiwheel end ok` (or question / end stuck --note).";
    const reminder = "You are run issue-1-r1, for goal spec of issue-1. Run flaiwheel brief to read your brief again; end once with flaiwheel end.";
    expect(lines).toEqual([
      JSON.stringify({ decision: "block", reason }),
      "stop exit 0",
      JSON.stringify({ decision: "block", reason }),
      "stop exit 0",
      "stop exit 0", // the third stop is let through: at most 2 blocks per run
      JSON.stringify({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: reminder } }),
      JSON.stringify({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: reminder } }),
    ]);
    expect(readFileSync(join(w.state, "runs", "issue-1-r1", "stop-blocks"), "utf8")).toBe("2\n");
    // once the run has ended, the Stop hook never blocks (a fresh count would allow 2 more otherwise)
    rmSync(join(w.state, "runs", "issue-1-r1", "stop-blocks"));
    const stop = settings.hooks.Stop[0].hooks[0].command;
    const p = Bun.spawnSync(["sh", "-c", stop], {
      stdin: Buffer.from('{"hook_event_name":"Stop"}'),
      env: { ...w.env(), FLAIWHEEL_RUN: "issue-1-r1", FLAIWHEEL_ISSUE: "issue-1" },
      stdout: "pipe",
    });
    expect([p.exitCode, p.stdout.toString()]).toEqual([0, ""]);
    // its own error (no run here) allows
    const q = Bun.spawnSync(["sh", "-c", stop], { stdin: Buffer.from("{}"), env: { PATH: process.env.PATH! }, stdout: "pipe" });
    expect([q.exitCode, q.stdout.toString()]).toEqual([0, ""]);
  }, 60_000);
});

describe("the claude harness end to end, with a fake claude", () => {
  test("a copy run: the one tool policy, the plugin, the user's env without the home, the shim and pid read-only; run.cost once", async () => {
    w = world(["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "spec", CLAUDECODE: "1", CLAUDE_CODE_ENTRYPOINT: "cli", ...USER_ENV };
    const t1 = w.tick(env);
    expect(t1.some((l) => / runtime run\.started issue-1-r1 spec by writer \(claude sonnet, copy at /.test(l))).toBe(true);
    await until(() => ended(w!, "issue-1-r1") && !groupAlive(runPid(w!.state, "issue-1-r1")!));
    const a = args(w, "issue-1-r1");
    expect(a[0]).toBe("-p");
    expect(a[1]).toStartWith("# Brief: issue-1-r1 ");
    expect(a).toContain("--dangerously-skip-permissions");
    for (const gone of ["--restricted", "--strict-mcp-config", "--allowedTools", "--tools", "--add-dir"]) expect(a).not.toContain(gone);
    expect(a.slice(a.indexOf("--output-format"), a.indexOf("--output-format") + 3)).toEqual(["--output-format", "stream-json", "--verbose"]);
    for (const d of OUTWARD_DENIED) expect(a).toContain(d);
    // the file tools denied by real path: the home, journals/, forge/, worktrees/ (a copy run), the run's bin/ and pid
    const run = join(w.state, "runs", "issue-1-r1");
    for (const dir of [w.repo, join(w.state, "journals"), join(w.state, "forge"), join(w.state, "worktrees"), join(run, "bin"), join(run, "pid")]) {
      for (const rule of denies(dir)) expect(a).toContain(rule);
    }
    expect(a[a.indexOf("--plugin-dir") + 1]).toBe(PLUGIN_DIR);
    expect(a[a.indexOf("--model") + 1]).toBe("sonnet");
    // the user's env as is, minus the calling session's CLAUDECODE / CLAUDE_CODE_*; the home named by no variable
    for (const [k, v] of Object.entries(USER_ENV)) expect(a).toContain(`${k}=${v}`);
    expect(a.some((l) => l.startsWith("CLAUDECODE=") || l.startsWith("CLAUDE_CODE_"))).toBe(false);
    expect(a.some((l) => l.startsWith("FLAIWHEEL_REPO="))).toBe(false);
    for (const k of ["FLAIWHEEL_STATE", "FLAIWHEEL_RUN", "FLAIWHEEL_ISSUE", "FLAIWHEEL_BRIEF", "FLAIWHEEL_OUT"]) expect(a.some((l) => l.startsWith(`${k}=`))).toBe(true);
    expect(a).toContain(`cwd=${realPath(join(w.state, "copies", "issue-1-r1"))}`);
    // the shim every agent command runs, and the pid file the reconciler kills by, are read-only
    expect(statSync(join(run, "bin", "flaiwheel")).mode & 0o222).toBe(0);
    expect(statSync(join(run, "pid")).mode & 0o222).toBe(0);

    const t2 = entryLines(w.tick(env));
    expect(t2.some((l) => / runtime run\.cost issue-1-r1 125 tokens$/.test(l))).toBe(true); // the stderr line doesn't hide the usage
    expect(t2.some((l) => / runtime evidence spec ok /.test(l))).toBe(true);
    expect(w.entries().filter((e) => e.kind === "run.cost")).toHaveLength(1);
    expect(existsSync(join(w.state, "copies", "issue-1-r1"))).toBe(false); // dropped once the run is over
  }, 60_000);

  test("a review in a copy: no remote, at the branch head, kept while it runs and dropped after", async () => {
    w = world(["reviewer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "review" };
    w.tick(env); // spec (scripted)
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t1 = tickUntilStarted(w, "issue-1-r3", env);
    expect(t1.some((l) => / runtime run\.started issue-1-r3 review by reviewer \(claude sonnet, copy at /.test(l))).toBe(true);
    const copy = join(w.state, "copies", "issue-1-r3");
    expect(existsSync(copy)).toBe(true); // the launcher returned; the run still works in it
    await until(() => ended(w!, "issue-1-r3"));
    const a = args(w, "issue-1-r3");
    expect(a).toContain("remotes="); // no remote: a push from it has nowhere to go (SPEC §10.1)
    const head = Bun.spawnSync(["git", "rev-parse", "story/issue-1"], { cwd: w.repo }).stdout.toString().trim();
    expect(a).toContain(`head=${head}`);
    for (const rule of denies(join(w.state, "worktrees"))) expect(a).toContain(rule);
    await until(() => !groupAlive(runPid(w!.state, "issue-1-r3")!)); // `end` stopped it
    const t = entryLines(w.tick(env));
    expect(t.some((l) => / runtime evidence review ok /.test(l))).toBe(true);
    expect(existsSync(copy)).toBe(false);
  }, 60_000);

  test("what a detached run appended between ticks is printed by the next tick, once: its question and its end; the owner's answer never", async () => {
    w = world(["writer", "coder"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "ask" };
    w.tick(env);
    await until(() => ended(w!, "issue-1-r1") && !groupAlive(runPid(w!.state, "issue-1-r1")!));
    const t1 = entryLines(w.tick(env));
    // first, in the order appended, what the run wrote while no tick was there
    expect(t1.slice(0, 2)).toEqual(['issue-1:6 agent:issue-1-r1 question.asked "Which file should hold it?"', "issue-1:7 agent:issue-1-r1 run.ended waiting"]);
    expect(t1.filter((l) => / question\.asked /.test(l))).toHaveLength(1);
    expect(entryLines(w.tick(env)).filter((l) => / agent:issue-1-r1 /.test(l))).toEqual([]); // never again
    expect(w.tick(env)).toEqual(["nothing to do"]);
    // the owner's answer is printed by `answer`; the tick goes on after it without printing it again
    w.ok(["answer", "issue-1", "in ok.txt"]);
    const t4 = entryLines(w.tick({ ...env, FAKE_MODE: "spec" }));
    expect(t4[0]).toStartWith("issue-1:10 runtime run.planned issue-1-r2 spec: "); // issue-1:9, the answer, is not printed
    expect(t4.some((l) => /^issue-1:[0-9]+ owner /.test(l))).toBe(false);
  }, 60_000);

  test("a detached code run's check (asked by the run) and its end are printed by the next tick", async () => {
    w = world(["coder"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "build-late" };
    w.tick(env);
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick(env);
    await until(() => ended(w!, "issue-1-r2") && !groupAlive(runPid(w!.state, "issue-1-r2")!));
    const t = entryLines(w.tick(env));
    const asked = t.filter((l) => / runtime evidence tests ok .*\(asked by issue-1-r2\)$/.test(l));
    const end = t.filter((l) => / agent:issue-1-r2 run\.ended ok$/.test(l));
    expect([asked.length, end.length]).toEqual([1, 1]);
    expect(t.indexOf(asked[0]!)).toBeLessThan(t.indexOf(end[0]!));
    expect(entryLines(w.tick(env)).some((l) => / agent:issue-1-r2 | \(asked by issue-1-r2\)$/.test(l))).toBe(false);
  }, 60_000);

  test("a claude run that exits without ending crashes on the next tick, and is retried", async () => {
    w = world(["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "crash" };
    w.tick(env);
    await until(() => !groupAlive(runPid(w!.state, "issue-1-r1")!));
    const t = entryLines(w.tick(env));
    expect(t.some((l) => / runtime run\.crashed issue-1-r1$/.test(l))).toBe(true);
    expect(t.some((l) => / runtime run\.cost issue-1-r1 125 tokens$/.test(l))).toBe(true); // what its transcript reported before it went
    expect(t.some((l) => / runtime run\.planned issue-1-r2 spec: /.test(l))).toBe(true);
  }, 60_000);

  test("a claude run past the time limit is stopped and its process group killed", async () => {
    w = world(["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "sleep" };
    w.tick(env);
    const pid = runPid(w.state, "issue-1-r1")!;
    expect(groupAlive(pid)).toBe(true);
    expect(entryLines(w.tick(env))).toEqual([]); // within the limit: still live
    w.now = new Date(Date.now() + 2 * 3600_000).toISOString(); // past `time: 60m`
    const t = entryLines(w.tick(env));
    expect(t.some((l) => / runtime run\.stopped issue-1-r1 time$/.test(l))).toBe(true);
    await until(() => !groupAlive(pid));
  }, 60_000);

  test("`flaiwheel end` stops a worktree run: a commit after `end ok` never lands; no worktrees deny for it", async () => {
    w = world(["coder"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "build-late", ...USER_ENV };
    w.tick(env);
    w.ok(["approve", "issue-1", "spec-approved"]);
    w.tick(env); // the code run starts, detached
    await until(() => ended(w!, "issue-1-r2"));
    const pid = runPid(w.state, "issue-1-r2")!;
    await until(() => !groupAlive(pid), 1_000); // killed at its end
    await Bun.sleep(1_500); // past the fake's `sleep 1`: had it lived, late.txt would be committed by now
    const a = args(w, "issue-1-r2");
    expect(a).not.toContain("late-commit-made");
    expect(a).toContain(`cwd=${realPath(join(w.state, "worktrees", "issue-1"))}`);
    for (const rule of denies(join(w.state, "worktrees"))) expect(a).not.toContain(rule);
    expect(a).toContain("GH_TOKEN=t0ken");
    expect(existsSync(join(w.state, "worktrees", "issue-1", "late.txt"))).toBe(false);
    const log = Bun.spawnSync(["git", "log", "--format=%s", "story/issue-1"], { cwd: w.repo }).stdout.toString();
    expect(log).not.toContain("late");
    const transcript = readFileSync(join(w.state, "runs", "issue-1-r2", "transcript.jsonl"), "utf8");
    expect(transcript).toContain('"type":"assistant"');
    expect(transcript).not.toContain('"type":"result"'); // stopped before claude's last turn
    const t = entryLines(w.tick(env));
    expect(t.some((l) => / runtime run\.cost issue-1-r2 125 tokens$/.test(l))).toBe(true);
    expect(t.some((l) => / runtime evidence code ok /.test(l))).toBe(true);
  }, 60_000);

  test("`flaiwheel end` stops the whole process tree: a process the agent started in a session of its own stops too", async () => {
    w = world(["writer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "escape", FAKE_BUN: process.execPath };
    w.tick(env);
    await until(() => ended(w!, "issue-1-r1"));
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

  test("a claude that isn't there: an executor list falls back to its next entry; with none left the run can't launch", () => {
    w = new CliWorld({
      agents: HAPPY,
      files: {
        ".flaiwheel/repo.yaml": `owner: you\nchecks: { tests: sh test.sh }\nexecutors:\n  sonnet: { harness: claude, model: sonnet }\n  scripted: { harness: scripted }\n  writer: [sonnet, scripted]\n  coder: sonnet\n  reviewer: scripted\n`,
      },
    });
    const env = { FLAIWHEEL_CLAUDE: join(w.root, "no-such-claude") };
    const t1 = w.tick(env);
    expect(t1.some((l) => / runtime run\.started issue-1-r1 spec by writer \(scripted, copy at /.test(l))).toBe(true);
    w.ok(["approve", "issue-1", "spec-approved"]);
    const t2 = w.tick(env);
    expect(t2.some((l) => l.startsWith("cannot launch issue-1-r2: no executor can run code (sonnet: "))).toBe(true);
    expect(w.kinds().filter((k) => k === "run.started")).toHaveLength(1); // the run stays planned
  }, 60_000);

  // A process group the runtime can't kill (a root-owned group: kill says EPERM), standing in for an ended run
  // whose process is still there after the kill. Skipped as root, where the kill would work.
  const rootGroup = (() => {
    if (process.getuid?.() === 0) return undefined;
    const ps = Bun.spawnSync(["ps", "-axo", "pid=,pgid=,uid="]).stdout.toString();
    for (const line of ps.split("\n")) {
      const [pid, pgid, uid] = line.trim().split(/\s+/).map(Number);
      if (pid !== undefined && pid > 1 && pid === pgid && uid === 0) return pid;
    }
    return undefined;
  })();

  test.skipIf(rootGroup === undefined)("while an ended run's process is still there, no run launches and no worktree action is taken", async () => {
    w = world(["reviewer"]);
    const env = { FLAIWHEEL_CLAUDE: fakeClaude(w), FAKE_MODE: "review" };
    w.tick(env);
    w.ok(["approve", "issue-1", "spec-approved"]);
    tickUntilStarted(w, "issue-1-r3", env);
    await until(() => ended(w!, "issue-1-r3"));
    const pidFile = join(w.state, "runs", "issue-1-r3", "pid");
    const own = readFileSync(pidFile, "utf8");
    await until(() => !groupAlive(Number(own)));
    chmodSync(pidFile, 0o644);
    writeFileSync(pidFile, `${rootGroup}\n`);
    try {
      const t = w.tick(env);
      expect(t).toContain("issue-1: issue-1-r3 ended and its process is still there; its worktree is left alone");
      expect(t.some((l) => / runtime run\.started issue-1-r4 /.test(l))).toBe(false);
      expect(w.entries().some((e) => e.kind === "action.requested" && e.data.action === "update-branch")).toBe(false);
    } finally {
      writeFileSync(pidFile, own);
    }
  }, 60_000);
});
