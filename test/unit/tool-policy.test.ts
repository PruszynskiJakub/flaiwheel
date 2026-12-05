/**
 * The tool policy (SPEC §5, §10.3; NOTES, Rulings 2026-12-05, D9): each capability module declares it as data, the
 * shared doors list is denied to every capability, no policy allows a broad prefix, and the claude harness maps
 * each field to its flags (path rules as `//<real path>/**`, `Skill` in `--tools`, `--plugin-dir` on every run).
 * No claude call, no shell parsing.
 */
import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { checkRules, claudeCommand, foldersOf, policyArgs, realPath } from "../../src/adapters/harness-claude.ts";
import { CAPABILITY_MODULES, DOOR_COMMANDS, DOORS_DENIED, WRITE_TOOLS, type ToolPolicy } from "../../src/vocab/index.ts";
import { makeTmp } from "../helpers/tmp.ts";

const CAPS = ["writer", "builder", "judge", "decider"] as const;
const F = foldersOf("/home", "issue-1-r2", "issue-1");

/** The arguments of a variadic flag: everything after it up to the next `--flag`. */
function listAfter(cmd: string[], flag: string): string[] {
  const at = cmd.indexOf(flag);
  if (at < 0) return [];
  const out: string[] = [];
  for (let i = at + 1; i < cmd.length && !cmd[i]!.startsWith("--"); i++) out.push(cmd[i]!);
  return out;
}
const addDirs = (cmd: string[]) => cmd.filter((_, i) => cmd[i - 1] === "--add-dir");

function build(capability: string, checks: string[] = ["sh test.sh"], model?: string) {
  return claudeCommand({ run: "issue-1-r2", capability, cwd: "/w", env: { PATH: "/bin" }, brief: "# Brief\n", folders: F, checks, ...(model ? { model } : {}) });
}

describe("every capability module declares its tool policy, as data (SPEC §5)", () => {
  test("the four policies of SPEC §10.3", () => {
    const p = (c: (typeof CAPS)[number]) => CAPABILITY_MODULES[c].toolPolicy;
    expect(p("writer")).toEqual({ restricted: true, mode: "default", tools: ["Read", "Glob", "Grep", "Edit", "Write", "Bash", "Skill"], allow: ["Read", "Glob", "Grep", "Edit", "Write", "Bash(flaiwheel:*)"], deny: [], reads: ["snapshot", "inputs", "plugin"], checks: false });
    expect(p("builder")).toEqual({ restricted: false, mode: "bypass", allow: [], deny: [], reads: ["subject", "plugin"], checks: false });
    expect(p("judge")).toEqual({ restricted: true, mode: "default", tools: ["Read", "Glob", "Grep", "Bash", "Skill"], allow: ["Read", "Glob", "Grep", "Bash(flaiwheel:*)"], deny: ["Edit", "Write", "NotebookEdit"], reads: ["run", "subject"], checks: true });
    expect(p("decider")).toEqual({ restricted: true, mode: "default", tools: ["Read", "Glob", "Grep", "Bash", "Skill"], allow: ["Read", "Glob", "Grep", "Bash(flaiwheel:*)"], deny: ["Edit", "Write", "NotebookEdit"], reads: ["inputs", "plugin"], checks: false });
  });
  test("no policy allows a broad Bash prefix: only flaiwheel (the checks' commands are added by the harness)", () => {
    for (const c of CAPS) expect(CAPABILITY_MODULES[c].toolPolicy.allow.filter((a) => a.startsWith("Bash"))).toEqual(c === "builder" ? [] : ["Bash(flaiwheel:*)"]);
  });
  test("no policy with a write tool allows the checks unless it is bypass: a check would run a file the run wrote", () => {
    for (const c of CAPS) {
      const p = CAPABILITY_MODULES[c].toolPolicy;
      const writes = p.tools === undefined || p.tools.some((t) => (WRITE_TOOLS as readonly string[]).includes(t));
      if (p.checks && p.mode !== "bypass") expect(writes).toBe(false);
    }
    const bad: ToolPolicy = { restricted: true, mode: "default", tools: ["Write", "Bash"], allow: [], deny: [], reads: [], checks: true };
    expect(() => policyArgs(bad, F, ["sh test.sh"])).toThrow("may not allow the checks");
  });
  test("no policy's tools hold WebFetch or WebSearch; every restricted one holds Skill", () => {
    for (const c of CAPS) {
      const t = CAPABILITY_MODULES[c].toolPolicy.tools ?? [];
      expect(t).not.toContain("WebFetch");
      expect(t).not.toContain("WebSearch");
      if (CAPABILITY_MODULES[c].toolPolicy.restricted) expect(t).toContain("Skill");
    }
  });
  test("a run with no write tool is the only one that reads its run folder (the shim on PATH, the pid file)", () => {
    for (const c of CAPS) {
      const p = CAPABILITY_MODULES[c].toolPolicy;
      if (p.reads.includes("run")) expect((p.tools ?? []).some((t) => (WRITE_TOOLS as readonly string[]).includes(t))).toBe(false);
    }
  });
  test("the doors list: git push, git remote, gh, curl, wget, ssh, scp, rsync, nc, and the web tools", () => {
    expect([...DOOR_COMMANDS]).toEqual(["git push", "git remote", "gh", "curl", "wget", "ssh", "scp", "rsync", "nc"]);
    expect([...DOORS_DENIED]).toEqual(["Bash(git push:*)", "Bash(git remote:*)", "Bash(gh:*)", "Bash(curl:*)", "Bash(wget:*)", "Bash(ssh:*)", "Bash(scp:*)", "Bash(rsync:*)", "Bash(nc:*)", "WebFetch", "WebSearch"]);
  });
});

describe("the claude harness maps the policy to its flags (SPEC §10.3)", () => {
  test("the writer: restricted, default mode, its tools, flaiwheel allowed and no check, its reads denied to write tools, the doors denied", () => {
    const { cmd } = build("writer");
    expect(cmd).toContain("--restricted");
    expect(cmd).toContain("--strict-mcp-config");
    expect(listAfter(cmd, "--permission-mode")).toEqual(["default"]);
    expect(cmd).not.toContain("--dangerously-skip-permissions");
    expect(listAfter(cmd, "--tools")).toEqual(["Read,Glob,Grep,Edit,Write,Bash,Skill"]);
    expect(listAfter(cmd, "--allowedTools")).toEqual(["Read", "Glob", "Grep", "Edit", "Write", "Bash(flaiwheel:*)"]);
    const deny = (d: string) => ["Edit", "Write", "NotebookEdit"].map((t) => `${t}(/${d}/**)`);
    expect(listAfter(cmd, "--disallowedTools")).toEqual([...deny(F.snapshot), ...deny(F.inputs), ...deny(F.plugin), ...DOORS_DENIED]);
    expect(listAfter(cmd, "--disallowedTools")[0]).toBe("Edit(//home/snapshots/issue-1-r2/**)");
    expect(addDirs(cmd)).toEqual([F.snapshot, F.inputs, F.plugin]);
  });
  test("the judge: no write tool at all, the checks allowed, its run folder and the subject folder to read", () => {
    for (const cap of ["judge", "judge/security"]) {
      const { cmd } = build(cap);
      expect(listAfter(cmd, "--tools")).toEqual(["Read,Glob,Grep,Bash,Skill"]);
      expect(listAfter(cmd, "--allowedTools")).toEqual(["Read", "Glob", "Grep", "Bash(flaiwheel:*)", "Bash(sh test.sh:*)"]);
      expect(listAfter(cmd, "--disallowedTools")).toEqual(["Edit", "Write", "NotebookEdit", ...DOORS_DENIED]);
      expect(addDirs(cmd)).toEqual([F.run, F.subject]);
    }
  });
  test("the decider: no check (it reads no repo), its inputs and the plugin to read", () => {
    const { cmd } = build("decider");
    expect(listAfter(cmd, "--allowedTools")).toEqual(["Read", "Glob", "Grep", "Bash(flaiwheel:*)"]);
    expect(listAfter(cmd, "--disallowedTools")).toEqual(["Edit", "Write", "NotebookEdit", ...DOORS_DENIED]);
    expect(addDirs(cmd)).toEqual([F.inputs, F.plugin]);
  });
  test("the builder: not restricted, bypass, the default tool set, the doors denied as well, the subject folder and the plugin out of its write tools' reach", () => {
    const { cmd } = build("builder", ["sh test.sh"], "opus");
    expect(cmd).not.toContain("--restricted");
    expect(cmd).toContain("--dangerously-skip-permissions");
    expect(cmd).not.toContain("--permission-mode");
    expect(cmd).not.toContain("--tools");
    expect(cmd).not.toContain("--allowedTools");
    const deny = (d: string) => ["Edit", "Write", "NotebookEdit"].map((t) => `${t}(/${d}/**)`);
    expect(listAfter(cmd, "--disallowedTools")).toEqual([...deny(F.subject), ...deny(F.plugin), ...DOORS_DENIED]);
    expect(addDirs(cmd)).toEqual([F.subject, F.plugin]);
    expect(cmd.slice(-2)).toEqual(["--model", "opus"]);
  });
  test("every run: -p with the brief, the stream-json transcript, the plugin by --plugin-dir, the hook settings", () => {
    for (const cap of CAPS) {
      const { cmd } = build(cap);
      expect(cmd.slice(0, 6)).toEqual(["claude", "-p", "# Brief\n", "--output-format", "stream-json", "--verbose"]);
      expect(listAfter(cmd, "--plugin-dir")).toEqual([F.plugin]);
      expect(cmd).toContain("--settings");
      for (const d of DOORS_DENIED) expect(listAfter(cmd, "--disallowedTools")).toContain(d);
    }
  });
  test("each rule is its own argument, a check command with a space too; a check that is not a command adds nothing", () => {
    const { cmd } = build("judge", ["bun test", "  "]);
    expect(listAfter(cmd, "--allowedTools")).toEqual(["Read", "Glob", "Grep", "Bash(flaiwheel:*)", "Bash(bun test:*)"]);
  });
  test("a compound check gets one rule per part (Claude Code matches each on its own); one with quotes stays whole", () => {
    expect(checkRules(["bun test && bunx tsc --noEmit", "make lint; make fmt", "a || b", "bun test"])).toEqual([
      "Bash(bun test:*)", "Bash(bunx tsc --noEmit:*)", "Bash(make lint:*)", "Bash(make fmt:*)", "Bash(a:*)", "Bash(b:*)",
    ]);
    expect(checkRules(["sh -c 'a && b'"])).toEqual(["Bash(sh -c 'a && b':*)"]);
  });
  test("a relative folder is refused: a path rule must be absolute", () => {
    const p: ToolPolicy = { restricted: true, mode: "default", tools: ["Edit"], allow: [], deny: [], reads: ["inputs"], checks: false };
    expect(() => policyArgs(p, { ...F, inputs: "rel/inputs" }, [])).toThrow("not absolute");
  });
  test("folder words resolve to the home's folders", () => {
    expect(F).toEqual({
      snapshot: "/home/snapshots/issue-1-r2",
      inputs: "/home/runs/issue-1-r2/inputs",
      plugin: "/home/runs/issue-1-r2/plugin",
      run: "/home/runs/issue-1-r2",
      subject: "/home/subjects/issue-1",
    });
  });
});

describe("realPath: a rule matches the path Claude Code resolves (SPEC §10.3)", () => {
  test("a folder that doesn't exist yet under a symlinked parent resolves through the parent", () => {
    const t = makeTmp("flaiwheel-real-");
    try {
      const real = join(t.dir, "real");
      mkdirSync(real);
      const link = join(t.dir, "link");
      symlinkSync(real, link);
      expect(realPath(join(link, "a", "b"))).toBe(join(realpathSync(real), "a", "b"));
      expect(realPath(link)).toBe(realpathSync(real));
    } finally {
      t.cleanup();
    }
  });
});
