/** The claude harness's command line (SPEC §10.3) and cost parsing; `policy migrate`'s graph diff. No claude call. */
import { describe, expect, test } from "bun:test";
import { claudeCommand, tokensOf } from "../../src/adapters/harness-claude.ts";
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

function build(capability: string, model?: string) {
  return claudeCommand({
    run: "issue-1-r2",
    capability,
    cwd: "/home/worktrees/issue-1",
    env: ENV,
    brief: "# Brief: issue-1-r2\n",
    addDirs: ["/home/runs/issue-1-r2", "/home/subjects/issue-1"],
    ...(model ? { model } : {}),
  });
}

describe("claudeCommand", () => {
  test("a builder: claude -p with the brief, json output, skip-permissions in its own worktree, add-dirs, the crew's model", () => {
    const c = build("builder", "opus");
    expect(c.cmd).toEqual([
      "claude",
      "-p",
      "# Brief: issue-1-r2\n",
      "--output-format",
      "json",
      "--dangerously-skip-permissions",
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

  test("read-only capabilities get no Edit, Write or NotebookEdit, and never skip permissions", () => {
    for (const cap of ["judge", "judge/security", "decider"]) {
      const { cmd } = build(cap);
      expect(cmd).not.toContain("--dangerously-skip-permissions");
      expect(cmd[cmd.indexOf("--permission-mode") + 1]).toBe("default");
      const allowed = cmd[cmd.indexOf("--allowedTools") + 1]!.split(" ");
      expect(allowed).not.toContain("Edit");
      expect(allowed).not.toContain("Write");
      expect(allowed).toContain("Bash(flaiwheel:*)");
      expect(cmd[cmd.indexOf("--disallowedTools") + 1]).toBe("Edit Write NotebookEdit");
    }
    expect(build("judge").cmd[build("judge").cmd.indexOf("--allowedTools") + 1]).toContain("Bash(git diff:*)");
  });

  test("a writer may edit (its spec.md) but runs Bash only for flaiwheel", () => {
    const { cmd } = build("writer", "sonnet");
    expect(cmd).not.toContain("--dangerously-skip-permissions");
    expect(cmd).not.toContain("--disallowedTools");
    expect(cmd[cmd.indexOf("--allowedTools") + 1]).toBe("Read Glob Grep Edit Write Bash(flaiwheel:*)");
    expect(cmd.slice(-2)).toEqual(["--model", "sonnet"]);
  });

  test("no model in the crew line: no --model", () => {
    expect(build("decider").cmd).not.toContain("--model");
  });
});

describe("tokensOf", () => {
  test("sums the usage of the JSON result", () => {
    expect(tokensOf('{"type":"result","usage":{"input_tokens":10,"output_tokens":5,"cache_creation_input_tokens":2,"cache_read_input_tokens":3}}\n')).toBe(20);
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
});
