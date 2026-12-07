/** Reading delivered files from a run's out directory (src/vocab/delivered/index.io.ts, real files). */
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readDelivered } from "../../src/vocab/delivered/index.io.ts";

describe("reading delivered files (IO half)", () => {
  test("readDelivered: the named files' bytes; a missing one is undefined; others are never read", () => {
    const dir = mkdtempSync(join(tmpdir(), "flaiwheel-out-"));
    try {
      writeFileSync(join(dir, "pr.md"), "body\n");
      writeFileSync(join(dir, "other.txt"), "x");
      mkdirSync(join(dir, "spec.md"));
      const r = readDelivered(dir, ["pr.md", "missing.md", "spec.md"]);
      expect(Object.keys(r)).toEqual(["pr.md", "missing.md", "spec.md"]);
      expect(new TextDecoder().decode(r["pr.md"])).toBe("body\n");
      expect(r["missing.md"]).toBeUndefined();
      expect(r["spec.md"]).toBeUndefined();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
