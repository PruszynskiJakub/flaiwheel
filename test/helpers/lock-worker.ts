/** A separate process that waits for `<go>` to exist, then tries the subject lock once: prints `got` or `busy`. */
import { existsSync } from "node:fs";
import { takeSubjectLock } from "../../src/runtime/subject-lock.ts";
import { homePaths } from "../../src/util/fs.ts";

const [home, subject, go] = process.argv.slice(2) as [string, string, string];
while (!existsSync(go)) Bun.sleepSync(1);
const release = takeSubjectLock(homePaths(home), subject);
process.stdout.write(release ? "got\n" : "busy\n");
if (release) {
  Bun.sleepSync(400); // hold it while the others try
  release();
}
