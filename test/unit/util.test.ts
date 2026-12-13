import { describe, expect, test } from "bun:test";
import { mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { envClock, fixedClock } from "../../src/util/clock.ts";
import { homeId, repoPaths, resolveState, statePaths } from "../../src/util/fs.ts";
import { GIT_ENV } from "../../src/util/git.ts";
import { sha256 } from "../../src/util/hash.ts";
import { makeTmp } from "../helpers/tmp.ts";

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

describe("state (§13)", () => {
  test("FLAIWHEEL_STATE, else ~/.local/state/flaiwheel/<home-id>; FLAIWHEEL_HOME is gone", () => {
    const { dir, cleanup } = makeTmp();
    try {
      const repo = join(dir, "my repo");
      mkdirSync(repo);
      expect(resolveState({ FLAIWHEEL_STATE: "/s" }, repo)).toBe("/s");
      expect(resolveState({ HOME: "/u" }, repo)).toBe(`/u/.local/state/flaiwheel/${homeId(repo)}`);
      expect(resolveState({ HOME: "/u", FLAIWHEEL_HOME: "/h" }, repo)).toBe(`/u/.local/state/flaiwheel/${homeId(repo)}`);
      expect(resolveState({ HOME: "/u", FLAIWHEEL_STATE: "" }, repo)).toBe(`/u/.local/state/flaiwheel/${homeId(repo)}`);
    } finally {
      cleanup();
    }
  });
  test("homeId: sanitized folder name and 8 hex of the real path's sha256; stable", () => {
    const { dir, cleanup } = makeTmp();
    try {
      const repo = join(dir, "my repo");
      mkdirSync(repo);
      const id = homeId(repo);
      expect(id).toBe(`my_repo-${sha256(realpathSync(repo)).slice(0, 8)}`);
      expect(homeId(repo)).toBe(id);
      expect(homeId(`${repo}/`)).toBe(id);
      symlinkSync(repo, join(dir, "link"));
      expect(homeId(join(dir, "link"))).toBe(id); // the real path, not the link's
      const other = join(dir, "x", "my repo");
      mkdirSync(other, { recursive: true });
      expect(homeId(other)).not.toBe(id); // same name, another home
      expect(homeId(other)).toMatch(/^my_repo-[0-9a-f]{8}$/);
    } finally {
      cleanup();
    }
  });
  test("paths", () => {
    const p = statePaths("/s");
    expect(p.root).toBe("/s");
    expect(p.journals).toBe("/s/journals");
    expect(p.journal("issue-1")).toBe("/s/journals/issue-1.jsonl");
    expect(p.lock("issue-1")).toBe("/s/journals/issue-1.lock");
    expect(p.tickLock("issue-1")).toBe("/s/journals/issue-1.tick.lock");
    expect(p.worktree("issue-1")).toBe("/s/worktrees/issue-1");
    expect(p.copy("issue-1-r3")).toBe("/s/copies/issue-1-r3");
    expect(p.checkout("issue-1", "abcdef0123456")).toBe("/s/checkouts/issue-1-abcdef0");
    expect(p.run("issue-1-r1")).toEqual({
      dir: "/s/runs/issue-1-r1",
      brief: "/s/runs/issue-1-r1/brief.md",
      pid: "/s/runs/issue-1-r1/pid",
      settings: "/s/runs/issue-1-r1/settings.json",
      stopBlocks: "/s/runs/issue-1-r1/stop-blocks",
      bin: "/s/runs/issue-1-r1/bin",
      shim: "/s/runs/issue-1-r1/bin/flaiwheel",
      inputs: "/s/runs/issue-1-r1/inputs",
      out: "/s/runs/issue-1-r1/out",
      setupLog: "/s/runs/issue-1-r1/setup.log",
      tmp: "/s/runs/issue-1-r1/tmp",
    });
    expect(p.log("issue-1-r2", "tests", 1)).toBe("/s/logs/issue-1-r2-tests-1.log");
    expect(p.log("issue-1", "tests", 2)).toBe("/s/logs/issue-1-tests-2.log");
    expect(p.forgePrs).toBe("/s/forge/prs");
    expect(p.forgePr(1)).toBe("/s/forge/prs/1.json");
    expect(p.waiting).toBe("/s/waiting.md");
    expect(repoPaths("/r")).toEqual({ repo: "/r", dir: "/r/.flaiwheel", repoFile: "/r/.flaiwheel/repo.yaml", policiesDir: "/r/.flaiwheel/policies" });
  });
  test("an id that is not issue-<n> / <issue>-r<k> never becomes a path", () => {
    const p = statePaths("/s");
    for (const bad of ["../../x", "issue-1/../../x", "issue-0", "", "issue-1.lock", "issue-1-s1", "issue-1-r2"]) {
      expect(() => p.journal(bad)).toThrow(/not an issue id/);
      expect(() => p.lock(bad)).toThrow(/not an issue id/);
      expect(() => p.tickLock(bad)).toThrow(/not an issue id/);
      expect(() => p.worktree(bad)).toThrow(/not an issue id/);
      expect(() => p.checkout(bad, "abcdef0")).toThrow(/not an issue id/);
    }
    expect(() => p.run("../issue-1-r1")).toThrow(/not a run id/);
    expect(() => p.copy("issue-1")).toThrow(/not a run id/);
    expect(() => p.checkout("issue-1", "../x")).toThrow(/not a tree id/);
    expect(() => p.log("../x", "tests", 1)).toThrow(/not a run or issue id/);
    expect(() => p.log("issue-1", "../tests", 1)).toThrow(/not a kebab name/);
    expect(() => p.forgePr(0)).toThrow(/not a PR number/);
  });
});

describe("git", () => {
  test("git identity is fixed and system config off", () => {
    expect(GIT_ENV.GIT_CONFIG_NOSYSTEM).toBe("1");
    expect(GIT_ENV.GIT_AUTHOR_NAME).toBe(GIT_ENV.GIT_COMMITTER_NAME);
  });
});
