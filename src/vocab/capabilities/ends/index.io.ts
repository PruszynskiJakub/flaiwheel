/**
 * End checks, IO half: the declared files read from the subject folder, the sealed table from the subject's journal
 * (the latest ok split) and the abandoned slices from its children's journals.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { readJournal } from "../../../journal/index.ts";
import { closedReason, type SubjectContext } from "../../context.io.ts";
import { sha256 } from "../../../util/hash.ts";
import { latestSplitTable } from "../../triggers/child-of.ts";
import { END_CHECKS, parseSlicesText } from "./index.ts";

const fileOf = (ctx: SubjectContext, name: string) => join(ctx.paths.subjectDir(ctx.subject), name);

/**
 * The text product of a run: the hash of its goal's files. spec.md alone hashes as its bytes (SPEC §10.6);
 * several files hash as `<name>\n<bytes>\n<content>` each, in order. `missing` names the first file not written.
 */
export function textProduct(ctx: SubjectContext, files: readonly string[]): { text: string } | { missing: string } {
  const contents: Buffer[] = [];
  for (const f of files) {
    const p = fileOf(ctx, f);
    if (!existsSync(p)) return { missing: f };
    contents.push(readFileSync(p));
  }
  if (files.length === 1) return { text: sha256(contents[0]!) };
  const parts = files.flatMap((f, i) => [Buffer.from(`${f}\n${contents[i]!.length}\n`), contents[i]!]);
  return { text: sha256(Buffer.concat(parts)) };
}

/** The problems `end ok` refuses for a run whose goal names `check`: [] when it may end; undefined without a check. */
export function endCheckProblems(ctx: SubjectContext, files: readonly string[], check: string | undefined): string[] | undefined {
  const entry = check === undefined ? undefined : END_CHECKS[check];
  if (!entry) return undefined;
  const missing = files.filter((f) => !existsSync(fileOf(ctx, f))).map((f) => `${f} not written`);
  if (missing.length > 0) return missing;
  const parsed = parseSlicesText(readFileSync(fileOf(ctx, entry.table), "utf8"));
  if ("problems" in parsed) return parsed.problems;
  const sealed = latestSplitTable(ctx.journal.entries) ?? [];
  const abandoned = sealed
    .map((row) => row.id)
    .filter((id) => {
      const reason = closedReason(readJournal(ctx.paths, `${ctx.subject}-${id}`));
      return reason !== undefined && reason !== "landed";
    });
  return entry.check(parsed.table, sealed, abandoned);
}
