/** A separate process that waits for `<go>` to exist, then tries the issue's tick lock once: prints `got` or `busy`. */
import { existsSync } from "node:fs";
import { takeIssueLock } from "../../src/runtime/issue-lock.ts";
import { statePaths } from "../../src/util/fs.ts";

const [state, issue, go] = process.argv.slice(2) as [string, string, string];
while (!existsSync(go)) Bun.sleepSync(1);
const release = takeIssueLock(statePaths(state), issue);
process.stdout.write(release ? "got\n" : "busy\n");
if (release) {
  Bun.sleepSync(400); // hold it while the others try
  release();
}
