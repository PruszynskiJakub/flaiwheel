/**
 * The release shape (owner ruling R13): the npm package `@pruszynskijakub/flaiwheel` on GitHub Packages, shipping
 * the TS source with a bun bin, published by the release workflow on a `v*` tag that equals the package version, or on
 * a push to main whose package.json version is not tagged yet, tagged after the publish.
 * Reads repo files only; no IO beyond that, so it lives in test/unit.
 */
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..");
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
const files: string[] = pkg.files ?? [];

/** Whether a repo path is shipped by the `files` list (entries are files or folders, with or without a trailing slash). */
function shipped(path: string): boolean {
  return files.some((f) => {
    const entry = f.replace(/\/$/, "");
    return path === entry || path.startsWith(`${entry}/`);
  });
}

describe("package.json", () => {
  test("is the scoped, public package published to GitHub Packages", () => {
    expect(pkg.name).toBe("@pruszynskijakub/flaiwheel");
    expect(pkg.private).toBeUndefined();
    expect(pkg.publishConfig?.registry).toBe("https://npm.pkg.github.com");
    expect(pkg.repository?.url).toBe("git+https://github.com/PruszynskiJakub/flaiwheel.git");
    expect(pkg.engines?.bun).toMatch(/^>=\d/);
  });

  test("bin flaiwheel is an existing, shipped file with a bun shebang", () => {
    const bin = pkg.bin?.flaiwheel;
    expect(typeof bin).toBe("string");
    expect(existsSync(join(ROOT, bin))).toBe(true);
    expect(shipped(bin)).toBe(true);
    expect(readFileSync(join(ROOT, bin), "utf8").split("\n")[0]).toBe("#!/usr/bin/env bun");
  });

  test("files ship what the CLI loads at runtime, and no tests or docs", () => {
    for (const p of [
      "src/cli.ts",
      "src/adapters/run-hooks.ts",
      "src/plugin/.claude-plugin/plugin.json",
      "src/plugin/skills/flaiwheel-build/SKILL.md",
      "src/policies/builtin/story.yaml",
      "README.md",
    ]) {
      expect(existsSync(join(ROOT, p))).toBe(true);
      expect(shipped(p)).toBe(true);
    }
    for (const p of ["test/unit/package.test.ts", "docs/SPEC.md", "docs/evidence", "NOTES.md"]) expect(shipped(p)).toBe(false);
  });
});

describe("release workflow", () => {
  const wf = readFileSync(join(ROOT, ".github", "workflows", "release.yml"), "utf8");

  test("runs on v* tags and may publish packages", () => {
    expect(wf).toMatch(/tags:\s*\[\s*"v\*"\s*\]/);
    expect(wf).toMatch(/packages:\s*write/);
    expect(wf).toContain("registry-url: https://npm.pkg.github.com");
  });

  test("checks the tag equals v<package.json version> before testing and publishing", () => {
    const check = wf.indexOf('"${GITHUB_REF_NAME}" != "v${version}"');
    expect(check).toBeGreaterThan(-1);
    expect(wf).toContain("require('./package.json').version");
    const tests = wf.indexOf("bun run test:local");
    const publish = wf.indexOf("npm publish");
    expect(tests).toBeGreaterThan(check);
    expect(publish).toBeGreaterThan(tests);
    expect(wf).toContain("NODE_AUTH_TOKEN: ${{ secrets.GITHUB_TOKEN }}");
  });

  test("on a push to main that changes package.json, releases an untagged version and tags it after publishing", () => {
    expect(wf).toMatch(/branches:\s*\[\s*main\s*\]\s*\n\s*paths:\s*\[\s*package\.json\s*\]/);
    expect(wf).toMatch(/contents:\s*write/);
    const tagged = wf.indexOf('git ls-remote --tags origin "refs/tags/v${version}"');
    const e2e = wf.indexOf("bun run test:e2e");
    const publish = wf.indexOf("npm publish");
    const push = wf.indexOf('git push origin "v${{ steps.v.outputs.version }}"');
    expect(tagged).toBeGreaterThan(-1);
    expect(e2e).toBeGreaterThan(tagged);
    expect(publish).toBeGreaterThan(e2e);
    expect(push).toBeGreaterThan(publish);
    const release = wf.indexOf('gh release create "v${VERSION}" --verify-tag');
    expect(release).toBeGreaterThan(push);
    expect(wf).toContain("CHANGELOG.md > notes.md");
  });
});
