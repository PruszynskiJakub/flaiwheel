/**
 * flaiwheel's Claude Code hooks for claude runs (SPEC §10.8; NOTES, Rulings 2026-12-05, D6): the settings every run
 * gets, the Stop hook's decision (block while there is no `run.ended`, at most twice per run, allow on its own error)
 * and the reminder after a compaction, a resume or a later prompt.
 */
import { describe, expect, test } from "bun:test";
import { BASH_GUARD_SCRIPT, claudeCommand, hookSettings, RUN_HOOKS_SCRIPT } from "../../src/adapters/harness-claude.ts";
import { reminderText, remindHook, stopHook, stopReason } from "../../src/adapters/run-hooks.ts";

const run = { run: "issue-1-r2", capability: "builder", goal: "code", subject: "issue-1", checks: ["tests"] };

describe("the settings every claude run gets", () => {
  test("Stop, SessionStart (compact, resume) and UserPromptSubmit for every run; the Bash guard only for non-builders", () => {
    const b = JSON.parse(hookSettings("builder", "/bun"));
    expect(Object.keys(b.hooks).sort()).toEqual(["SessionStart", "Stop", "UserPromptSubmit"]);
    expect(b.hooks.Stop[0].hooks[0]).toEqual({ type: "command", command: `'/bun' '${RUN_HOOKS_SCRIPT}' stop` });
    expect(b.hooks.SessionStart[0].matcher).toBe("compact|resume");
    expect(b.hooks.SessionStart[0].hooks[0].command).toBe(`'/bun' '${RUN_HOOKS_SCRIPT}' remind`);
    expect(b.hooks.UserPromptSubmit[0].hooks[0].command).toBe(`'/bun' '${RUN_HOOKS_SCRIPT}' remind`);
    for (const cap of ["writer", "judge", "judge/security", "decider"]) {
      const s = JSON.parse(hookSettings(cap, "/bun"));
      expect(s.hooks.PreToolUse).toEqual([{ matcher: "Bash", hooks: [{ type: "command", command: `'/bun' '${BASH_GUARD_SCRIPT}'` }] }]);
      expect(s.hooks.Stop).toEqual(b.hooks.Stop);
    }
  });
  test("claudeCommand passes --settings to every run, builders too", () => {
    for (const capability of ["builder", "writer", "judge", "decider"]) {
      const { cmd } = claudeCommand({ run: "issue-1-r2", capability, cwd: "/w", env: {}, brief: "b", addDirs: [], settings: "/home/runs/issue-1-r2/settings.json" });
      expect(cmd[cmd.indexOf("--settings") + 1]).toBe("/home/runs/issue-1-r2/settings.json");
    }
  });
});

describe("the Stop hook", () => {
  test("blocks while the run has no run.ended, with a one-line how-to-end reason, at most twice", () => {
    const a = stopHook({ ...run, ended: false, blocks: 0 });
    expect(a.block).toBe(true);
    expect(JSON.parse((a as { stdout: string }).stdout)).toEqual({ decision: "block", reason: stopReason("builder", ["tests"]) });
    expect(stopReason("builder", ["tests"])).toBe(
      "You have not ended: commit, flaiwheel check tests, then flaiwheel end ok (or flaiwheel ask, then flaiwheel end waiting; or flaiwheel end stuck --note <why>).",
    );
    expect(stopReason("builder", ["tests"])).not.toContain("\n");
    expect(stopHook({ ...run, ended: false, blocks: 1 }).block).toBe(true);
    expect(stopHook({ ...run, ended: false, blocks: 2 })).toEqual({ block: false });
    expect(stopHook({ ...run, ended: true, blocks: 0 })).toEqual({ block: false });
  });
  test("each capability's reason names its own way to end", () => {
    expect(stopReason("writer", [])).toContain("write spec.md, then flaiwheel end ok");
    expect(stopReason("judge/security", [])).toContain("raise or resolve findings, then flaiwheel end ok");
    expect(stopReason("decider", [])).toContain("flaiwheel outcome <outcome> --note <why>, then flaiwheel end ok");
  });
});

describe("the reminder", () => {
  const text = "You are run issue-1-r2, the builder for goal code of issue-1. Run flaiwheel brief to read your brief again; end once with flaiwheel end.";
  test("its text", () => expect(reminderText(run)).toBe(text));
  test("after a compaction or a resume; not at a fresh start", () => {
    const out = JSON.parse(remindHook({ hook_event_name: "SessionStart", source: "compact" }, run)!);
    expect(out).toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } });
    expect(remindHook({ hook_event_name: "SessionStart", source: "resume" }, run)).toBeDefined();
    expect(remindHook({ hook_event_name: "SessionStart", source: "startup" }, run)).toBeUndefined();
  });
  test("on any prompt after the first (the brief itself gets none)", () => {
    expect(remindHook({ hook_event_name: "UserPromptSubmit", prompt: "# Brief: issue-1-r2 (builder for code)\n\n…" }, run)).toBeUndefined();
    const out = JSON.parse(remindHook({ hook_event_name: "UserPromptSubmit", prompt: "go on" }, run)!);
    expect(out).toEqual({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } });
  });
});
