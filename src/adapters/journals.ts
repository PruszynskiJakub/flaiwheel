/** The issues with a journal in a state folder, by issue number (shared by adapters that read every journal). */
import { existsSync, readdirSync } from "node:fs";
import { compareIssues, isIssueId } from "../schema/index.ts";
import type { StatePaths } from "../util/fs.ts";

export function knownIssuesIn(paths: StatePaths): string[] {
  if (!existsSync(paths.journals)) return [];
  return readdirSync(paths.journals)
    .map((f) => (f.endsWith(".jsonl") ? f.slice(0, -".jsonl".length) : undefined))
    .filter((s): s is string => s !== undefined && isIssueId(s))
    .sort(compareIssues);
}
