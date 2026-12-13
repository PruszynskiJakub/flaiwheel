/**
 * The one tool policy (SPEC §10.3): the same for every run, set by the harness and the workspace, never by parsing
 * shell text. The outward commands are denied to every run; the file tools are denied by path (`//<real path>/**`) on the
 * home's clone, the state's journals/, forge/ and (for a copy run) worktrees/, and the run folder's bin/ and pid.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { deniedFolders, OUTWARD_COMMANDS, OUTWARD_DENIED, realPath, toolArgs, WRITE_TOOLS } from "../../src/adapters/harness-claude.ts";
import { statePaths } from "../../src/util/fs.ts";
import { makeTmp } from "../helpers/tmp.ts";

describe("the tool policy's flags", () => {
  test("skip-permissions, then the outward commands and the path denies as one --disallowedTools list", () => {
    const args = toolArgs(["/home", "/state/journals"]);
    expect(args.slice(0, 2)).toEqual(["--dangerously-skip-permissions", "--disallowedTools"]);
    expect(args.slice(2, 2 + OUTWARD_DENIED.length)).toEqual([...OUTWARD_DENIED]);
    expect(args.slice(2 + OUTWARD_DENIED.length)).toEqual(["/home", "/state/journals"].flatMap((d) => WRITE_TOOLS.map((t) => `${t}(/${d}/**)`)));
  });

  test("every outward command is denied as a Bash prefix rule", () => {
    for (const c of OUTWARD_COMMANDS) expect(OUTWARD_DENIED).toContain(`Bash(${c}:*)`);
  });

  test("a path rule needs an absolute folder; a trailing slash is dropped", () => {
    expect(() => toolArgs(["relative/dir"])).toThrow("not absolute");
    expect(toolArgs(["/a/b/"])).toContain("Edit(//a/b/**)");
  });

  test("the folders denied: the home, journals/, forge/, the run's bin/ and pid; worktrees/ only for a copy run", () => {
    expect(deniedFolders("/home", "/state", "issue-1-r2", "worktree")).toEqual([
      "/home",
      "/state/journals",
      "/state/forge",
      "/state/runs/issue-1-r2/bin",
      "/state/runs/issue-1-r2/pid",
    ]);
    expect(deniedFolders("/home", "/state", "issue-1-r2", "copy")).toContain("/state/worktrees");
  });

  test("the run's tmp folder is under no denied folder: the file tools may write there", () => {
    const tmp = statePaths("/state").run("issue-1-r2").tmp;
    expect(tmp).toBe("/state/runs/issue-1-r2/tmp");
    for (const ws of ["worktree", "copy"] as const) {
      for (const d of deniedFolders("/home", "/state", "issue-1-r2", ws)) expect(tmp === d || tmp.startsWith(`${d}/`)).toBe(false);
    }
  });

  test("a folder under a symlink is denied at its real path", () => {
    const t = makeTmp("fw-policy-");
    try {
      const target = join(t.dir, "target");
      mkdirSync(target);
      symlinkSync(target, join(t.dir, "link"));
      expect(toolArgs([realPath(join(t.dir, "link"))])).toContain(`Edit(/${realpathSync(target)}/**)`);
    } finally {
      t.cleanup();
    }
  });
});
