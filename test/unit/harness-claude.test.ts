/** The claude harness's command line (SPEC §10.3) and cost parsing; `policy migrate`'s graph diff. No claude call. */
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flaiwheelOnly, guardHook } from "../../src/adapters/bash-guard.ts";
import { ALLOWED_TOOLS, addDirsFor, BASH_GUARD_SCRIPT, claudeCommand, hookSettings, realPath, sessionIdOf, TOOLS, tokensOf } from "../../src/adapters/harness-claude.ts";
import { graphDiff } from "../../src/runtime/migrate.ts";
import { graphOf, load } from "../helpers/load.ts";

const ENV = {
  PATH: "/home/runs/issue-1-r2/bin:/usr/bin:/bin",
  FLAIWHEEL_HOME: "/home",
  FLAIWHEEL_RUN: "issue-1-r2",
  FLAIWHEEL_SUBJECT: "issue-1",
  FLAIWHEEL_REPO: "/repo",
  FLAIWHEEL_BRIEF: "/home/runs/issue-1-r2/brief.md",
  CLAUDECODE: "1",
  CLAUDE_CODE_ENTRYPOINT: "cli",
  CLAUDE_CODE_SSE_PORT: "1234",
  HOME: "/Users/me",
};

function build(capability: string, model?: string, addDirs = ["/home/runs/issue-1-r2", "/home/subjects/issue-1"]) {
  return claudeCommand({
    run: "issue-1-r2",
    capability,
    cwd: "/home/worktrees/issue-1",
    env: ENV,
    brief: "# Brief: issue-1-r2\n",
    addDirs,
    ...(model ? { model } : {}),
  });
}

/** The arguments of a variadic flag: everything after it up to the next `--flag`. */
function listAfter(cmd: string[], flag: string): string[] {
  const at = cmd.indexOf(flag);
  if (at < 0) return [];
  const out: string[] = [];
  for (let i = at + 1; i < cmd.length && !cmd[i]!.startsWith("--"); i++) out.push(cmd[i]!);
  return out;
}

describe("claudeCommand", () => {
  test("a builder: claude -p with the brief, the stream-json transcript (live run 2), skip-permissions in its own worktree, add-dirs, the crew's model", () => {
    const c = build("builder", "opus");
    expect(c.cmd).toEqual([
      "claude",
      "-p",
      "# Brief: issue-1-r2\n",
      "--output-format",
      "stream-json",
      "--verbose",
      "--dangerously-skip-permissions",
      "--settings",
      hookSettings("builder"),
      "--add-dir",
      "/home/runs/issue-1-r2",
      "--add-dir",
      "/home/subjects/issue-1",
      "--model",
      "opus",
    ]);
    expect(c.cwd).toBe("/home/worktrees/issue-1");
  });

  test("the env: the run's FLAIWHEEL_* and PATH kept, the calling session's CLAUDECODE / CLAUDE_CODE_* removed", () => {
    const { env } = build("builder");
    expect(env.PATH!.startsWith("/home/runs/issue-1-r2/bin:")).toBe(true);
    expect(env.FLAIWHEEL_RUN).toBe("issue-1-r2");
    expect(env.FLAIWHEEL_BRIEF).toBe("/home/runs/issue-1-r2/brief.md");
    expect(env.HOME).toBe("/Users/me");
    expect(Object.keys(env).filter((k) => k.startsWith("CLAUDE"))).toEqual([]);
  });

  test("read-only capabilities have no Edit, Write or NotebookEdit at all, no git, and never skip permissions", () => {
    for (const cap of ["judge", "judge/security", "decider"]) {
      const { cmd } = build(cap);
      expect(cmd).not.toContain("--dangerously-skip-permissions");
      expect(cmd[cmd.indexOf("--permission-mode") + 1]).toBe("default");
      // --tools: the only built-in tools there are
      expect(cmd[cmd.indexOf("--tools") + 1]).toBe("Read,Glob,Grep,Bash");
      const allowed = listAfter(cmd, "--allowedTools");
      expect(allowed).toEqual(["Read", "Glob", "Grep", "Bash(flaiwheel:*)"]);
      // git diff/log/show write files with --output (and git log --format writes chosen text): no git at all
      expect(allowed.some((t) => t.includes("git"))).toBe(false);
      expect(listAfter(cmd, "--disallowedTools")).toEqual(["Edit", "Write", "NotebookEdit", "Bash(git:*)"]);
    }
  });

  test("every non-builder run reads no settings file and no MCP config, so an agent-written .claude/ grants nothing", () => {
    for (const cap of ["writer", "judge", "decider"]) {
      const { cmd } = build(cap);
      expect(cmd).toContain("--restricted");
      expect(cmd).toContain("--strict-mcp-config");
      expect(cmd).not.toContain("--setting-sources"); // --restricted already reads no user, project or local file
    }
    expect(build("builder").cmd).not.toContain("--restricted");
  });

  test("each allowed tool is its own argument: a pattern with a space is never split or joined", () => {
    const { cmd } = build("writer");
    const at = cmd.indexOf("--allowedTools");
    expect(cmd.slice(at + 1, at + 7)).toEqual(["Read", "Glob", "Grep", "Edit", "Write", "Bash(flaiwheel:*)"]);
    expect(cmd[at + 7]!.startsWith("--")).toBe(true);
    for (const a of cmd) expect(a.includes(" ") && a.startsWith("Bash(")).toBe(false);
  });

  test("a writer may edit (its spec.md) but runs Bash only for flaiwheel", () => {
    const { cmd } = build("writer", "sonnet", []);
    expect(cmd).not.toContain("--dangerously-skip-permissions");
    expect(listAfter(cmd, "--disallowedTools")).toEqual(["Bash(git:*)"]);
    expect(cmd[cmd.indexOf("--tools") + 1]).toBe("Read,Glob,Grep,Edit,Write,Bash");
    expect(listAfter(cmd, "--allowedTools")).toEqual(["Read", "Glob", "Grep", "Edit", "Write", "Bash(flaiwheel:*)"]);
    expect(cmd.slice(-2)).toEqual(["--model", "sonnet"]);
  });

  test("a writer reads its snapshot and its inputs but its file tools can't write there (R3, D8: they reach only the subject folder)", () => {
    const snap = "/home/snapshots/issue-1-r1";
    const inputs = "/home/runs/issue-1-r1/inputs";
    const { cmd } = build("writer", undefined, [snap, inputs]);
    expect(cmd.filter((_, i) => cmd[i - 1] === "--add-dir")).toEqual([snap, inputs]);
    expect(listAfter(cmd, "--disallowedTools")).toEqual([
      `Edit(/${snap}/**)`, `Write(/${snap}/**)`, `NotebookEdit(/${snap}/**)`,
      `Edit(/${inputs}/**)`, `Write(/${inputs}/**)`, `NotebookEdit(/${inputs}/**)`,
      "Bash(git:*)",
    ]);
  });

  test("every non-builder run gets the Bash guard hook through --settings (live run 1, B2: read-only commands ran unasked)", () => {
    for (const cap of ["writer", "judge", "judge/security", "decider"]) {
      const { cmd } = build(cap);
      const settings = JSON.parse(cmd[cmd.indexOf("--settings") + 1]!);
      const hook = settings.hooks.PreToolUse[0];
      expect(hook.matcher).toBe("Bash");
      expect(hook.hooks[0].type).toBe("command");
      expect(hook.hooks[0].command).toBe(`'${process.execPath}' '${BASH_GUARD_SCRIPT}'`);
    }
    expect(existsSync(BASH_GUARD_SCRIPT)).toBe(true);
    expect(JSON.parse(build("builder").cmd[build("builder").cmd.indexOf("--settings") + 1]!).hooks.PreToolUse).toBeUndefined();
    expect(JSON.parse(hookSettings("judge", "/a b/bun", { guard: "/it's/guard.ts", hooks: "/h.ts" })).hooks.PreToolUse[0].hooks[0].command).toBe(`'/a b/bun' '/it'\\''s/guard.ts'`);
  });

  test("no model in the crew line: no --model", () => {
    expect(build("decider").cmd).not.toContain("--model");
  });
});

describe("addDirsFor: no run that can write gets the run folder (the shim on PATH, the pid file)", () => {
  test("writer and decider work in the subject folder and read their inputs/ (D8); a writer also reads its snapshot (R3); a judge reads its run folder; a builder spec.md", () => {
    expect(addDirsFor("writer", "/home", "issue-1-r1", "issue-1")).toEqual(["/home/snapshots/issue-1-r1", "/home/runs/issue-1-r1/inputs"]);
    expect(addDirsFor("decider", "/home", "issue-1-r1", "issue-1")).toEqual(["/home/runs/issue-1-r1/inputs"]);
    expect(addDirsFor("judge/security", "/home", "issue-1-r3", "issue-1")).toEqual(["/home/runs/issue-1-r3", "/home/subjects/issue-1"]);
    expect(addDirsFor("builder", "/home", "issue-1-r2", "issue-1")).toEqual(["/home/subjects/issue-1"]);
  });
  test("whoever gets the run folder has no tool that writes", () => {
    for (const cap of ["writer", "judge", "decider"] as const) {
      const dirs = addDirsFor(cap, "/home", "issue-1-r1", "issue-1");
      if (dirs.includes("/home/runs/issue-1-r1")) {
        expect(TOOLS[cap]).not.toContain("Edit");
        expect(TOOLS[cap]).not.toContain("Write");
        expect(ALLOWED_TOOLS[cap].filter((t) => t.startsWith("Bash("))).toEqual(["Bash(flaiwheel:*)"]);
      }
    }
  });
});

describe("the Bash guard: flaiwheel commands only (live run 1, B2)", () => {
  test("plain flaiwheel commands pass, also chained, piped into flaiwheel, and with quoted notes holding shell characters", () => {
    for (const c of [
      "flaiwheel status",
      "flaiwheel check tests",
      "flaiwheel status; flaiwheel why review",
      "flaiwheel finding \"x > y; git log\" --blocking && flaiwheel end ok",
      "flaiwheel end ok --note 'uses $(rm) and `x` literally'",
      "flaiwheel end ok --note \"a \\\"quoted\\\" word\"",
      "  flaiwheel news\n",
    ]) {
      expect([c, flaiwheelOnly(c)]).toEqual([c, { ok: true }]);
    }
  });
  test("`2>&1` and `>&2` on flaiwheel commands pass (live run 2): they only join the command's own output", () => {
    for (const c of ["flaiwheel check tests 2>&1", "flaiwheel status >&2", "flaiwheel check tests 2>&1; flaiwheel end ok", "flaiwheel news 2>&1 | flaiwheel status"]) {
      expect([c, flaiwheelOnly(c)]).toEqual([c, { ok: true }]);
    }
  });
  test("anything else is refused: other programs, redirection, substitution, subshells, assignments, unclosed quotes", () => {
    const refused: Record<string, string> = {
      "git log --oneline -3": "`git` is not flaiwheel",
      "cat package.json test.sh; git log --oneline -3; flaiwheel check tests": "`cat` is not flaiwheel",
      "flaiwheel status && git diff --output=/tmp/x": "`git` is not flaiwheel",
      "flaiwheel status > /tmp/x": "a redirection",
      "flaiwheel status 2>&1 > /tmp/x": "a redirection",
      "flaiwheel status 1>&2": "a redirection",
      "flaiwheel status 2>&10": "a redirection",
      "flaiwheel status 2>/dev/null": "a redirection",
      'flaiwheel status "2">&1': "a redirection",
      "flaiwheel status &>/tmp/x": "a redirection",
      "flaiwheel status 2>&1 | tee /tmp/x": "`tee` is not flaiwheel",
      "flaiwheel end ok --note $(git log)": "command substitution",
      'flaiwheel end ok --note "$(cat x)"': "command substitution",
      "flaiwheel end ok --note `id`": "command substitution",
      "(git log)": "a subshell",
      "FLAIWHEEL_RUN= flaiwheel status": "`FLAIWHEEL_RUN=` is not flaiwheel",
      "cd /repo && flaiwheel status": "`cd` is not flaiwheel",
      "flaiwheel status | head": "`head` is not flaiwheel",
      "flaiwheel status\ngit log": "`git` is not flaiwheel",
      "/bin/flaiwheel status": "`/bin/flaiwheel` is not flaiwheel",
      "flaiwheel end ok --note 'open": "an unclosed quote",
      "": "an empty command",
    };
    for (const [c, reason] of Object.entries(refused)) expect([c, flaiwheelOnly(c)]).toEqual([c, { ok: false, reason }]);
  });
  test("the hook: other tools pass; a refused or unreadable Bash call exits 2 with the reason (exit 1 would let it through)", () => {
    expect(guardHook(JSON.stringify({ tool_name: "Read", tool_input: { file_path: "/x" } }))).toEqual({ code: 0, stderr: "" });
    expect(guardHook(JSON.stringify({ tool_name: "Bash", tool_input: { command: "flaiwheel status" } }))).toEqual({ code: 0, stderr: "" });
    const r = guardHook(JSON.stringify({ tool_name: "Bash", tool_input: { command: "git log" } }));
    expect(r.code).toBe(2);
    expect(r.stderr).toStartWith("refused: `git` is not flaiwheel. Bash runs `flaiwheel` commands only");
    const sub = guardHook(JSON.stringify({ tool_name: "Bash", tool_input: { command: 'flaiwheel finding "the `x` flag"' } }));
    expect(sub.stderr).toStartWith("refused: command substitution. Put text with backticks in single quotes: flaiwheel finding 'the `x` flag is unchecked'. Bash runs");
    expect(guardHook(JSON.stringify({ tool_name: "Bash", tool_input: { command: "flaiwheel finding 'the `x` flag'" } }))).toEqual({ code: 0, stderr: "" });
    expect(guardHook("not json").code).toBe(2);
    expect(guardHook(JSON.stringify({ tool_name: "Bash", tool_input: {} })).code).toBe(2);
  });
});

describe("tokensOf", () => {
  test("sums the usage of the JSON result", () => {
    expect(tokensOf('{"type":"result","usage":{"input_tokens":10,"output_tokens":5,"cache_creation_input_tokens":2,"cache_read_input_tokens":3}}\n')).toBe(20);
  });
  test("a line printed after the result (stderr in the same file, a warning) doesn't hide the usage", () => {
    expect(tokensOf('{"type":"result","usage":{"input_tokens":10,"output_tokens":5}}\nwarning: something\n')).toBe(15);
  });
  // Claude Code 2.1.336 (live run 3): a stream-json assistant line carries the API's message_start usage, whose
  // output_tokens is a placeholder; the session file holds each message at its final usage, with its stop_reason
  const msg = (id: string, input: number, output: number, stop: string | null = null) =>
    JSON.stringify({ type: "assistant", message: { id, stop_reason: stop, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 1 } } });
  const stream = [JSON.stringify({ type: "system", subtype: "init", session_id: "6757dae3-f280-4cf2-8234-53e410875b09" }), msg("m1", 10, 2), msg("m1", 10, 2), JSON.stringify({ type: "user" }), msg("m2", 20, 3), ""].join("\n");
  test("a transcript without a result (stopped at its end): each message once, at its final usage from the session file", () => {
    const session = [msg("m1", 10, 270, "tool_use"), msg("m1", 10, 270, "tool_use"), msg("m2", 20, 454, "tool_use")].join("\n");
    expect(tokensOf(stream, session)).toBe(10 + 270 + 1 + (20 + 454 + 1));
  });
  test("a message the transcript lost (stdout not flushed at the kill) still counts from the session file", () => {
    const session = [msg("m1", 10, 270, "tool_use"), msg("m2", 20, 454, "tool_use"), msg("m3", 5, 9, "tool_use")].join("\n");
    expect(tokensOf(stream, session)).toBe(10 + 270 + 1 + (20 + 454 + 1) + (5 + 9 + 1));
    expect(tokensOf(stream, [session, msg("m4", 5, 1)].join("\n"))).toBeUndefined(); // unfinished there: unknown
  });
  test("a run that started a subagent is unknown without a result line, whichever file shows the Task call", () => {
    const task = (id: string, stop: string | null) =>
      JSON.stringify({ type: "assistant", message: { id, stop_reason: stop, content: [{ type: "tool_use", name: "Task", input: {} }], usage: { input_tokens: 1, output_tokens: 1 } } });
    const session = [msg("m1", 10, 270, "tool_use"), msg("m2", 20, 454, "tool_use")].join("\n");
    expect(tokensOf(`${stream}${task("m2", null)}\n`, session)).toBeUndefined();
    expect(tokensOf(stream, `${session}\n${task("m2", "tool_use")}`)).toBeUndefined();
    expect(tokensOf(`${stream}${task("m2", null)}\n${JSON.stringify({ type: "result", usage: { input_tokens: 4, output_tokens: 2 } })}\n`)).toBe(6);
  });
  test("the stream's placeholder output_tokens are never summed: no session file, or a message missing or unfinished there, is unknown", () => {
    expect(tokensOf(stream)).toBeUndefined();
    expect(tokensOf(stream, msg("m1", 10, 270, "tool_use"))).toBeUndefined();
    expect(tokensOf(stream, [msg("m1", 10, 270, "tool_use"), msg("m2", 20, 3)].join("\n"))).toBeUndefined();
  });
  test("with a result line, the result's usage is the whole run", () => {
    expect(tokensOf(`${stream}${JSON.stringify({ type: "result", usage: { input_tokens: 40, output_tokens: 7 } })}\n`)).toBe(47);
  });
  test("the session id comes from the init line, and only if it looks like one", () => {
    expect(sessionIdOf(stream)).toBe("6757dae3-f280-4cf2-8234-53e410875b09");
    expect(sessionIdOf(JSON.stringify({ type: "system", subtype: "init", session_id: "../../etc" }))).toBeUndefined();
  });
  test("no usage or not JSON: nothing to record", () => {
    expect(tokensOf('{"type":"result"}')).toBeUndefined();
    expect(tokensOf("Error: not logged in")).toBeUndefined();
    expect(tokensOf("")).toBeUndefined();
  });
});

describe("graphDiff (policy migrate)", () => {
  const before = graphOf(load(), "story");
  test("the same graph: no difference", () => {
    expect(graphDiff(before, graphOf(load(), "story"))).toEqual([]);
  });
  test("an added goal is named once; the needs and people-last it implies elsewhere are not repeated", () => {
    const team = "overlays:\n  - goals:\n      second-review: { by: judge, on: code, needs: [tests], rework: builder }\n      pr: { needs: [second-review] }\n";
    expect(graphDiff(before, graphOf(load({ team }), "story"))).toEqual(["+ second-review"]);
  });
  test("limits and removed goals", () => {
    const team = "overlays:\n  - limits: { rework: 1 }\n";
    expect(graphDiff(before, graphOf(load({ team }), "story"))).toEqual(["~ limits"]);
    expect(graphDiff(graphOf(load({ team: "overlays:\n  - goals:\n      second-review: { by: judge, on: code, needs: [tests], rework: builder }\n      pr: { needs: [second-review] }\n" }), "story"), before)).toEqual([
      "- second-review",
    ]);
  });
  test("a pin from before skills (no with.skills) is the same graph as one with the default skills; another list differs", () => {
    const old = { ...before, goals: before.goals.map((g) => (g.producer.kind === "by" ? (({ with: _w, ...rest }) => rest)(g) : g)) };
    expect(graphDiff(old, graphOf(load(), "story"))).toEqual([]);
    const team = "overlays:\n  - goals:\n      review: { with: { skills: [review-security] } }\n";
    expect(graphDiff(old, graphOf(load({ team }), "story"))).toEqual(["~ review"]);
  });
  test("the pin as the journal holds it (JSON) is the same graph", () => {
    expect(graphDiff(JSON.parse(JSON.stringify(before)), graphOf(load(), "story"))).toEqual([]);
  });
  test("starts, the policy if, goal order and sources alone also differ, so migrate writes", () => {
    const next = graphOf(load(), "story");
    expect(graphDiff(before, { ...next, starts: { issue: { labels: ["other"] } } } as typeof next)).toEqual(["~ starts"]);
    expect(graphDiff(before, { ...next, if: ["labels(x)"] })).toEqual(["~ if"]);
    expect(graphDiff(before, { ...next, goals: [...next.goals].reverse() })).toEqual(["~ order"]);
    expect(graphDiff(before, { ...next, sources: [...next.sources, "elsewhere.yaml"] })).toEqual(["~ sources"]);
    expect(graphDiff(before, { ...next, goals: next.goals.map((g, i) => (i === 0 ? { ...g, source: ["moved.yaml"] } : g)) })).toEqual(["~ sources"]);
  });
});

test("realPath resolves symlinks (a home under /tmp is /private/tmp on macOS) and keeps a missing path as given", () => {
  const dir = mkdtempSync(join(tmpdir(), "fw-real-"));
  try {
    const target = join(dir, "target");
    mkdirSync(target);
    symlinkSync(target, join(dir, "link"));
    expect(realPath(join(dir, "link"))).toBe(realpathSync(target));
    expect(realPath(join(dir, "missing"))).toBe(join(dir, "missing"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
