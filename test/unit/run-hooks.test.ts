/**
 * flaiwheel's Claude Code hooks for claude runs (SPEC §10.6): the settings every run gets, the Stop hook's decision
 * (block while there is no `run.ended`, at most twice per run, allow on its own error) and the reminder after a
 * compaction, a resume or a later prompt.
 */
import { describe, expect, test } from "bun:test";
import { claudeCommand, hookSettings, RUN_HOOKS_SCRIPT } from "../../src/adapters/harness-claude.ts";
import { checksOnCode, reminderText, remindHook, stopHook, stopReason } from "../../src/adapters/run-hooks.ts";
import { graphOf, load } from "../helpers/load.ts";

const story = graphOf(load(), "story");
const goal = (name: string) => story.goals.find((g) => g.name === name)!;
const run = { run: "issue-1-r2", goal: "code", issue: "issue-1", reason: stopReason(goal("code"), ["tests"]) };

describe("the settings every claude run gets", () => {
  test("Stop, SessionStart (compact, resume) and UserPromptSubmit, the same for every run; no PreToolUse hook", () => {
    const b = JSON.parse(hookSettings("/bun"));
    expect(Object.keys(b.hooks).sort()).toEqual(["SessionStart", "Stop", "UserPromptSubmit"]);
    expect(b.hooks.Stop[0].hooks[0]).toEqual({ type: "command", command: `'/bun' '${RUN_HOOKS_SCRIPT}' stop` });
    expect(b.hooks.SessionStart[0].matcher).toBe("compact|resume");
    expect(b.hooks.SessionStart[0].hooks[0].command).toBe(`'/bun' '${RUN_HOOKS_SCRIPT}' remind`);
    expect(b.hooks.UserPromptSubmit[0].hooks[0].command).toBe(`'/bun' '${RUN_HOOKS_SCRIPT}' remind`);
    expect(b.hooks.PreToolUse).toBeUndefined();
    expect(JSON.parse(hookSettings("/a b/bun", "/it's/h.ts")).hooks.Stop[0].hooks[0].command).toBe(`'/a b/bun' '/it'\\''s/h.ts' stop`);
  });
  test("claudeCommand passes --settings to every run", () => {
    const { cmd } = claudeCommand({ cwd: "/w", env: {}, brief: "b", denied: [], settings: "/state/runs/issue-1-r2/settings.json" });
    expect(cmd[cmd.indexOf("--settings") + 1]).toBe("/state/runs/issue-1-r2/settings.json");
  });
});

describe("the Stop hook", () => {
  test("blocks while the run has no run.ended, with a one-line how-to-end reason, at most twice", () => {
    const a = stopHook({ ...run, ended: false, blocks: 0 });
    expect(a.block).toBe(true);
    expect(JSON.parse((a as { stdout: string }).stdout)).toEqual({ decision: "block", reason: run.reason });
    expect(run.reason).toBe(
      "You have not ended: commit, then `flaiwheel check tests`, then `flaiwheel end ok` (or flaiwheel ask, then flaiwheel end waiting; or flaiwheel end stuck --note <why>).",
    );
    expect(run.reason).not.toContain("\n");
    expect(stopHook({ ...run, ended: false, blocks: 1 }).block).toBe(true);
    expect(stopHook({ ...run, ended: false, blocks: 2 })).toEqual({ block: false });
    expect(stopHook({ ...run, ended: true, blocks: 0 })).toEqual({ block: false });
  });
  test("each goal's reason names what it delivers", () => {
    expect(stopReason(goal("spec"), [])).toContain("write spec.md to $FLAIWHEEL_OUT");
    expect(stopReason(goal("review"), [])).toContain("write findings.json");
  });
  test("the checks on code, from the pinned graph", () => {
    expect(checksOnCode(story)).toEqual(["tests"]);
  });
});

describe("the reminder", () => {
  const text = "You are run issue-1-r2, for goal code of issue-1. Run flaiwheel brief to read your brief again; end once with flaiwheel end.";
  test("its text", () => expect(reminderText(run)).toBe(text));
  test("after a compaction or a resume; not at a fresh start", () => {
    const out = JSON.parse(remindHook({ hook_event_name: "SessionStart", source: "compact" }, run)!);
    expect(out).toEqual({ hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } });
    expect(remindHook({ hook_event_name: "SessionStart", source: "resume" }, run)).toBeDefined();
    expect(remindHook({ hook_event_name: "SessionStart", source: "startup" }, run)).toBeUndefined();
  });
  test("on any prompt after the first (the brief itself gets none)", () => {
    expect(remindHook({ hook_event_name: "UserPromptSubmit", prompt: "# Brief: issue-1-r2 (code by coder)\n\n…" }, run)).toBeUndefined();
    const out = JSON.parse(remindHook({ hook_event_name: "UserPromptSubmit", prompt: "go on" }, run)!);
    expect(out).toEqual({ hookSpecificOutput: { hookEventName: "UserPromptSubmit", additionalContext: text } });
  });
});
