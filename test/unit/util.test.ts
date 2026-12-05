import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { capabilityOf, subjectOfRun } from "../../src/schema/index.ts";
import { envClock, fixedClock } from "../../src/util/clock.ts";
import { homePaths, repoPaths, resolveHome, userCrewPath } from "../../src/util/fs.ts";
import { GIT_ENV } from "../../src/util/git.ts";
import { sha256 } from "../../src/util/hash.ts";

describe("clock", () => {
  test("FLAIWHEEL_NOW wins when set", () => {
    expect(envClock({ FLAIWHEEL_NOW: "2026-12-08T10:00:00Z" })().toISOString()).toBe("2026-12-08T10:00:00.000Z");
  });
  test("system time when unset or empty", () => {
    const before = Date.now();
    const t = envClock({})().getTime();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(envClock({ FLAIWHEEL_NOW: "" })().getTime()).toBeGreaterThanOrEqual(before);
  });
  test("a malformed FLAIWHEEL_NOW throws", () => {
    expect(() => envClock({ FLAIWHEEL_NOW: "tomorrow" })()).toThrow("FLAIWHEEL_NOW");
  });
  test("fixedClock", () => {
    expect(fixedClock("2026-01-01T00:00:00Z")().toISOString()).toBe("2026-01-01T00:00:00.000Z");
  });
});

describe("sha256", () => {
  test("known vectors", () => {
    expect(sha256("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(sha256("abc")).toBe(sha256(new TextEncoder().encode("abc")));
  });
});

describe("home (§13)", () => {
  test("FLAIWHEEL_HOME, else ~/.local/state/flaiwheel", () => {
    expect(resolveHome({ FLAIWHEEL_HOME: "/h" })).toBe("/h");
    expect(resolveHome({ HOME: "/u" })).toBe("/u/.local/state/flaiwheel");
    expect(userCrewPath({ HOME: "/u" })).toBe("/u/.config/flaiwheel/crew.yaml");
  });
  test("paths", () => {
    const p = homePaths("/h");
    expect(p.journal("issue-1")).toBe("/h/journals/issue-1.jsonl");
    expect(p.lock("issue-1")).toBe("/h/journals/issue-1.lock");
    expect(p.spec("issue-1")).toBe("/h/subjects/issue-1/spec.md");
    expect(p.worktree("issue-1")).toBe("/h/worktrees/issue-1");
    expect(p.snapshot("issue-1-r3")).toBe("/h/snapshots/issue-1-r3");
    expect(p.checkout("issue-1", "abcdef0123456")).toBe("/h/checkouts/issue-1-abcdef0");
    expect(p.brief("issue-1-r1")).toBe("/h/runs/issue-1-r1/brief.md");
    expect(p.cursor("issue-1-r1")).toBe("/h/runs/issue-1-r1/cursor");
    expect(p.pid("issue-1-r1")).toBe("/h/runs/issue-1-r1/pid");
    expect(p.handoff("issue-1-r1")).toBe("/h/runs/issue-1-r1/handoff.md");
    expect(p.log("issue-1-r2", "tests", 1)).toBe("/h/logs/issue-1-r2-tests-1.log");
    expect(p.forgePr(1)).toBe("/h/forge/prs/1.json");
    expect(p.waiting).toBe("/h/waiting.md");
    expect(repoPaths("/r").repoFile).toBe(join("/r", ".flaiwheel", "repo.yaml"));
  });
  test("an id that is not issue-<n> / <subject>-r<k> never becomes a path", () => {
    const p = homePaths("/h");
    for (const bad of ["../../x", "issue-1/../../x", "issue-0", "", "issue-1.lock"]) {
      expect(() => p.journal(bad)).toThrow(/not a subject id/);
      expect(() => p.lock(bad)).toThrow(/not a subject id/);
      expect(() => p.worktree(bad)).toThrow(/not a subject id/);
    }
    expect(() => p.runDir("../issue-1-r1")).toThrow(/not a run id/);
    expect(() => p.snapshot("issue-1")).toThrow(/not a run id/);
  });
  test("home path for issue-1-s1 resolves inside the home (a child subject, fan-out)", () => {
    const p = homePaths("/h");
    expect(p.journal("issue-1-s1")).toBe("/h/journals/issue-1-s1.jsonl");
    expect(p.worktree("issue-1-s1")).toBe("/h/worktrees/issue-1-s1");
    expect(p.subjectDir("issue-1-s1")).toBe("/h/subjects/issue-1-s1");
    expect(p.runDir("issue-1-s1-r2")).toBe("/h/runs/issue-1-s1-r2");
    for (const bad of ["issue-1-s1/../x", "issue-1/s1", "issue-1-S1", "issue-1-r2"]) expect(() => p.journal(bad)).toThrow(/not a subject id/);
  });
});

describe("ids", () => {
  test("subjectOfRun and capabilityOf", () => {
    expect(subjectOfRun("issue-12-r3")).toBe("issue-12");
    expect(subjectOfRun("issue-12-s1-r3")).toBe("issue-12-s1");
    expect(capabilityOf("judge/security")).toBe("judge");
  });
  test("git identity is fixed and system config off", () => {
    expect(GIT_ENV.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(GIT_ENV.GIT_AUTHOR_NAME).toBe(GIT_ENV.GIT_COMMITTER_NAME);
  });
});
