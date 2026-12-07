/** A separate process that appends `count` entries, re-reading the head on every conflict. */
import { appendEntry, JournalConflict, readJournal } from "../../src/journal/index.ts";
import { fixedClock } from "../../src/util/clock.ts";
import { statePaths } from "../../src/util/fs.ts";

const [state, issue, countText, tag] = process.argv.slice(2) as [string, string, string, string];
const paths = statePaths(state);
const clock = fixedClock("2026-12-04T10:00:00.000Z");
let conflicts = 0;
for (let i = 0; i < Number(countText); i++) {
  for (;;) {
    const head = readJournal(paths, issue).length;
    try {
      appendEntry({
        paths,
        issue,
        author: "world",
        input: { kind: "observed", data: { name: "test", key: tag, value: i } },
        expectedHead: head,
        clock,
      });
      break;
    } catch (err) {
      if (!(err instanceof JournalConflict)) throw err;
      conflicts++;
    }
  }
}
process.stdout.write(`${conflicts}\n`);
