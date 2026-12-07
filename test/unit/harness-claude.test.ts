/** The claude harness's command line (SPEC §10.3) and cost parsing; `policy migrate`'s graph diff. No claude call. */
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeHarness, claudeCommand, deniedFolders, DOORS_DENIED, hookSettings, PLUGIN_DIR, realPath, sessionIdOf, tokensOf } from "../../src/adapters/harness-claude.ts";

const ENV = {
  PATH: "/state/runs/issue-1-r2/bin:/usr/bin:/bin",
  FLAIWHEEL_STATE: "/state",
  FLAIWHEEL_RUN: "issue-1-r2",
  FLAIWHEEL_ISSUE: "issue-1",
  FLAIWHEEL_BRIEF: "/state/runs/issue-1-r2/brief.md",
  FLAIWHEEL_OUT: "/state/runs/issue-1-r2/out",
  CLAUDECODE: "1",
  CLAUDE_CODE_ENTRYPOINT: "cli",
  CLAUDE_CODE_SSE_PORT: "1234",
  HOME: "/Users/me",
  AWS_SECRET: "s3cret",
  GH_TOKEN: "t0ken",
  FLAIWHEEL_REPO: "/home",
};

function build(workspace: "worktree" | "copy", model?: string) {
  return claudeCommand({
    cwd: workspace === "worktree" ? "/state/worktrees/issue-1" : "/state/copies/issue-1-r2",
    env: ENV,
    brief: "# Brief: issue-1-r2\n",
    denied: deniedFolders("/home", "/state", "issue-1-r2", workspace),
    ...(model ? { model } : {}),
  });
}

const PATH_DENIES = (dirs: string[]) => dirs.flatMap((d) => ["Edit", "Write", "NotebookEdit"].map((t) => `${t}(/${d}/**)`));

describe("claudeCommand (SPEC §10.3: one tool policy for every run)", () => {
  test("a worktree run: claude -p with the brief, the stream-json transcript, skip-permissions, the doors and the path denies, the plugin, the hooks, the model", () => {
    const c = build("worktree", "opus");
    expect(c.cmd).toEqual([
      "claude",
      "-p",
      "# Brief: issue-1-r2\n",
      "--output-format",
      "stream-json",
      "--verbose",
      "--dangerously-skip-permissions",
      "--disallowedTools",
      ...DOORS_DENIED,
      ...PATH_DENIES(["/home", "/state/journals", "/state/forge", "/state/runs/issue-1-r2/bin", "/state/runs/issue-1-r2/pid"]),
      "--plugin-dir",
      PLUGIN_DIR,
      "--settings",
      hookSettings(),
      "--model",
      "opus",
    ]);
    expect(c.cwd).toBe("/state/worktrees/issue-1");
  });

  test("a copy run also may not write the state's worktrees", () => {
    const { cmd } = build("copy");
    expect(cmd).toContain("Edit(//state/worktrees/**)");
    expect(build("worktree").cmd).not.toContain("Edit(//state/worktrees/**)");
  });

  test("the doors list: git push, git remote, gh, curl, wget, ssh, scp, rsync, nc, WebFetch, WebSearch", () => {
    expect(DOORS_DENIED).toEqual([
      "Bash(git push:*)",
      "Bash(git remote:*)",
      "Bash(gh:*)",
      "Bash(curl:*)",
      "Bash(wget:*)",
      "Bash(ssh:*)",
      "Bash(scp:*)",
      "Bash(rsync:*)",
      "Bash(nc:*)",
      "WebFetch",
      "WebSearch",
    ]);
  });

  test("the env: the run's FLAIWHEEL_* and PATH kept, the calling session's CLAUDECODE / CLAUDE_CODE_* removed", () => {
    const { env } = build("worktree");
    expect(env.PATH!.startsWith("/state/runs/issue-1-r2/bin:")).toBe(true);
    expect(env.FLAIWHEEL_RUN).toBe("issue-1-r2");
    expect(env.FLAIWHEEL_BRIEF).toBe("/state/runs/issue-1-r2/brief.md");
    expect(env.HOME).toBe("/Users/me");
    expect(Object.keys(env).filter((k) => k.startsWith("CLAUDE"))).toEqual([]);
  });

  test("the env is the user's, nothing removed (credentials too), except that it doesn't name the home", () => {
    const { env } = build("copy");
    expect(env.AWS_SECRET).toBe("s3cret");
    expect(env.GH_TOKEN).toBe("t0ken");
    expect(env.FLAIWHEEL_REPO).toBeUndefined();
    expect(Object.values(env)).not.toContain("/home");
  });

  test("--plugin-dir flaiwheel's plugin on every run, and never --strict-mcp-config, --restricted or an allow list", () => {
    for (const ws of ["worktree", "copy"] as const) {
      const { cmd } = build(ws);
      expect(cmd[cmd.indexOf("--plugin-dir") + 1]).toBe(PLUGIN_DIR);
      expect(existsSync(join(PLUGIN_DIR, ".claude-plugin", "plugin.json"))).toBe(true);
      for (const gone of ["--strict-mcp-config", "--restricted", "--allowedTools", "--tools", "--add-dir", "--mcp-config"]) expect(cmd).not.toContain(gone);
      for (const d of DOORS_DENIED) expect(cmd).toContain(d);
    }
  });

  test("no settings but flaiwheel's hooks, and no hook on tool calls", () => {
    const { cmd } = build("copy");
    const settings = JSON.parse(cmd[cmd.indexOf("--settings") + 1]!);
    expect(Object.keys(settings)).toEqual(["hooks"]);
    expect(Object.keys(settings.hooks).sort()).toEqual(["SessionStart", "Stop", "UserPromptSubmit"]);
    expect(existsSync(join(import.meta.dir, "..", "..", "src", "adapters", "bash-guard.ts"))).toBe(false);
  });

  test("no model in the executor: no --model", () => {
    expect(build("copy").cmd).not.toContain("--model");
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

describe("ClaudeHarness.available (SPEC §10.3: false, launch tries the next executor)", () => {
  test("true when the binary is on the PATH or is a path to an executable, false otherwise, with a reason", () => {
    const dir = mkdtempSync(join(tmpdir(), "fw-claude-bin-"));
    try {
      const bin = join(dir, "claude");
      writeFileSync(bin, "#!/bin/sh\n");
      chmodSync(bin, 0o755);
      expect(new ClaudeHarness(undefined, "claude", dir).available()).toBe(true);
      expect(new ClaudeHarness(undefined, bin, "/nonexistent").available()).toBe(true);
      const missing = new ClaudeHarness(undefined, "claude", join(dir, "empty"));
      expect(missing.available()).toBe(false);
      expect(missing.unavailableReason()).toBe("claude not found");
      expect(new ClaudeHarness(undefined, join(dir, "nope")).available()).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

test("realPath resolves symlinks (a home under /tmp is /private/tmp on macOS), a missing path through its parent", () => {
  const dir = mkdtempSync(join(tmpdir(), "fw-real-"));
  try {
    const target = join(dir, "target");
    mkdirSync(target);
    symlinkSync(target, join(dir, "link"));
    expect(realPath(join(dir, "link"))).toBe(realpathSync(target));
    expect(realPath(join(dir, "missing"))).toBe(join(realpathSync(dir), "missing"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
