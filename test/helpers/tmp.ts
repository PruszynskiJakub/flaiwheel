import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** A fresh temp dir; call the returned cleanup in afterEach. */
export function makeTmp(prefix = "flaiwheel-test-", base = tmpdir()): { dir: string; cleanup: () => void } {
  const dir = realpathSync(mkdtempSync(join(base, prefix)));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}
