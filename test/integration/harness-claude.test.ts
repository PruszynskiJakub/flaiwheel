/** The claude harness against real files: finding the binary, resolving symlinks. No claude call. */
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ClaudeHarness, realPath } from "../../src/adapters/harness-claude.ts";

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
