/** Process trees (src/util/proctree.ts): a run is stopped with every descendant, in whatever group or session. */
import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { groupAlive, killTree, treeAlive } from "../../src/util/proctree.ts";
import { makeTmp } from "../helpers/tmp.ts";

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

let left: number[] = [];
afterEach(() => {
  for (const pid of left) if (alive(pid)) process.kill(pid, "SIGKILL");
  left = [];
});

test("a descendant in a group of its own: treeAlive sees it, a group kill misses it, killTree stops it", async () => {
  const tmp = makeTmp();
  try {
    const pidFile = join(tmp.dir, "child.pid");
    const script = join(tmp.dir, "parent.js");
    writeFileSync(
      script,
      `const c = require("node:child_process").spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
require("node:fs").writeFileSync(${JSON.stringify(pidFile)}, String(c.pid));
setInterval(() => {}, 1e6);
`,
    );
    const root = Bun.spawn([process.execPath, script], { stdio: ["ignore", "ignore", "ignore"], detached: true });
    left.push(root.pid);
    for (let i = 0; i < 200 && !existsSync(pidFile); i++) await Bun.sleep(25);
    const child = Number(readFileSync(pidFile, "utf8"));
    left.push(child);
    expect(groupAlive(child)).toBe(true); // its own group, not the root's
    expect(treeAlive(root.pid)).toBe(true);
    const signalled = killTree(root.pid);
    expect(signalled).toContain(root.pid);
    expect(signalled).toContain(child);
    for (let i = 0; i < 80 && (alive(child) || treeAlive(root.pid)); i++) await Bun.sleep(25);
    expect(alive(child)).toBe(false);
    expect(treeAlive(root.pid)).toBe(false);
  } finally {
    tmp.cleanup();
  }
});

test("killTree never signals pid 1 or below", () => {
  expect(killTree(1)).toEqual([]);
  expect(killTree(0)).toEqual([]);
});
