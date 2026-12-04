/** The claude harness's command line (SPEC §10.3) and cost parsing; `policy migrate`'s graph diff. No claude call. */
import { describe, expect, test } from "bun:test";
import { ALLOWED_TOOLS, addDirsFor, claudeCommand, TOOLS, tokensOf } from "../../src/adapters/harness-claude.ts";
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

/** The arguments of a variadic flag: everything after it up to the next `--flag`. */
function listAfter(cmd: string[], flag: string): string[] {
  const at = cmd.indexOf(flag);
  if (at < 0) return [];
  const out: string[] = [];
  for (let i = at + 1; i < cmd.length && !cmd[i]!.startsWith("--"); i++) out.push(cmd[i]!);
  return out;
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
      expect(listAfter(cmd, "--disallowedTools")).toEqual(["Edit", "Write", "NotebookEdit"]);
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
    const { cmd } = build("writer", "sonnet");
    expect(cmd).not.toContain("--dangerously-skip-permissions");
    expect(cmd).not.toContain("--disallowedTools");
    expect(cmd[cmd.indexOf("--tools") + 1]).toBe("Read,Glob,Grep,Edit,Write,Bash");
    expect(listAfter(cmd, "--allowedTools")).toEqual(["Read", "Glob", "Grep", "Edit", "Write", "Bash(flaiwheel:*)"]);
    expect(cmd.slice(-2)).toEqual(["--model", "sonnet"]);
  });

  test("no model in the crew line: no --model", () => {
    expect(build("decider").cmd).not.toContain("--model");
  });
});

describe("addDirsFor: no run that can write gets the run folder (the shim on PATH, the pid file)", () => {
  test("writer and decider work in the subject folder and get nothing else; a judge reads its run folder; a builder spec.md", () => {
    expect(addDirsFor("writer", "/home", "issue-1-r1", "issue-1")).toEqual([]);
    expect(addDirsFor("decider", "/home", "issue-1-r1", "issue-1")).toEqual([]);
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

describe("tokensOf", () => {
  test("sums the usage of the JSON result", () => {
    expect(tokensOf('{"type":"result","usage":{"input_tokens":10,"output_tokens":5,"cache_creation_input_tokens":2,"cache_read_input_tokens":3}}\n')).toBe(20);
  });
  test("a line printed after the result (stderr in the same file, a warning) doesn't hide the usage", () => {
    expect(tokensOf('{"type":"result","usage":{"input_tokens":10,"output_tokens":5}}\nwarning: something\n')).toBe(15);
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
