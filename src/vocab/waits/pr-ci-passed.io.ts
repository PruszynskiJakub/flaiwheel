/**
 * pr-ci-passed, IO half: the forge's CI results at the PR's current head commit, `{ head, runs }`, keyed by PR number
 * (ruling C2). The head is the one the forge read with the CI (GitHub), else the PR branch's head on the remote (the
 * local forge, where `world ci` records). A failed run with a GitHub Actions job names its log file in the state
 * (ruling C6, `ci/<issue>/…`) whether or not it could be read yet, so the value stays the same tick to tick while
 * CI does; the log is read the first tick the file is missing and can be (a failed read is tried again next tick).
 */
import { existsSync } from "node:fs";
import { writeFileAtomic } from "../../util/fs.ts";
import type { WorldReader } from "../context.io.ts";
import { prCiPassed } from "./pr-ci-passed.ts";

export const readPrCi: WorldReader = (ctx) => {
  const pr = ctx.forge.forIssue(ctx.issue);
  if (!pr) return undefined;
  const head = ctx.forge.ciHead(pr.number) ?? ctx.remote.head(pr.branch);
  if (!head) return undefined;
  const runs = ctx.forge
    .ci(pr.number)
    .filter((r) => r.head === head)
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map((r) => {
      const run: { name: string; state: string; url?: string; log?: string } = { name: r.name, state: r.state };
      if (r.url !== undefined) run.url = r.url;
      if (r.state === "failed" && r.job !== undefined) {
        const path = ctx.paths.ciLog(ctx.issue, pr.number, head, r.name);
        if (!existsSync(path)) {
          try {
            const text = ctx.forge.ciLog(pr.number, r);
            if (text !== undefined) writeFileAtomic(path, text);
          } catch {
            // a log read that fails leaves the file out; the tick goes on, and the next one tries again
          }
        }
        run.log = path;
      }
      return run;
    });
  return { name: prCiPassed.watch, key: String(pr.number), value: { head, runs } };
};
