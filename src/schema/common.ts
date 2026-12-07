import { z } from "zod";

/** A kebab-case name: goals, checks, doors, observe entries, executors, policies. */
export const NAME_RE = /^[a-z][a-z0-9-]*$/;
export const Name = z.string().regex(NAME_RE, "must be a lower-case kebab name");

/**
 * A delivered file's name (SPEC §2, §10.1): a plain file name in `$FLAIWHEEL_OUT`, no folder, not `.` or `..`.
 * The SPEC names no rule; this one keeps a name from leaving the run's `out/` folder.
 */
export const FILE_NAME_RE = /^(?!\.\.?$)[A-Za-z0-9._-]+$/;
export const FileName = z.string().regex(FILE_NAME_RE, "must be a plain file name (letters, digits, . _ -)");

/** `issue-<n>` (SPEC §2). Unanchored source. */
export const ISSUE_SRC = "issue-[1-9][0-9]*";
/** `<issue>-r<k>` (SPEC §2). Unanchored source. */
export const RUN_SRC = `${ISSUE_SRC}-r[1-9][0-9]*`;
export const ISSUE_RE = new RegExp(`^${ISSUE_SRC}$`);
export const RUN_RE = new RegExp(`^${RUN_SRC}$`);

/** `issue-<n>` (SPEC §2). */
export const IssueId = z.string().regex(ISSUE_RE, "must be issue-<n>");
/** `<issue>-r<k>` (SPEC §2). */
export const RunId = z.string().regex(RUN_RE, "must be <issue>-r<k>");

/** Whether a string is an issue id. */
export function isIssueId(s: string): boolean {
  return ISSUE_RE.test(s);
}

/** Whether a string is a run id. */
export function isRunId(s: string): boolean {
  return RUN_RE.test(s);
}

/** The tracker number of an issue id: `issue-12` → 12. Throws on a string that is not an issue id. */
export function issueNumber(issue: string): number {
  if (!ISSUE_RE.test(issue)) throw new Error(`not an issue id: ${JSON.stringify(issue)}`);
  return Number(issue.slice("issue-".length));
}

/** The issue a run id belongs to: `issue-12-r3` → `issue-12`. Throws on a string that is not a run id. */
export function runIssue(run: string): string {
  if (!RUN_RE.test(run)) throw new Error(`not a run id: ${JSON.stringify(run)}`);
  return run.replace(/-r[0-9]+$/, "");
}

/** The ordinal of a run id: `issue-12-r3` → 3. Throws on a string that is not a run id. */
export function runOrdinal(run: string): number {
  if (!RUN_RE.test(run)) throw new Error(`not a run id: ${JSON.stringify(run)}`);
  return Number(run.slice(run.lastIndexOf("-r") + 2));
}

/** The order of issues: by issue number. Strings that are not issue ids go last, in string order. */
export function compareIssues(a: string, b: string): number {
  const na = ISSUE_RE.test(a) ? Number(a.slice(6)) : Number.MAX_SAFE_INTEGER;
  const nb = ISSUE_RE.test(b) ? Number(b.slice(6)) : Number.MAX_SAFE_INTEGER;
  if (na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Durations: `<n>s`, `<n>m`, `<n>h`, `<n>d`, n ≥ 1, no leading zero. */
export const DURATION_RE = /^([1-9][0-9]*)(s|m|h|d)$/;
export const Duration = z.string().regex(DURATION_RE, "must be a duration like 2s, 60m, 1h or 3d");
const UNIT_MS = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 } as const;

/** Milliseconds in a duration string. Throws on a malformed one. */
export function parseDuration(text: string): number {
  const m = DURATION_RE.exec(text);
  if (!m) throw new Error(`not a duration: ${JSON.stringify(text)}`);
  return Number(m[1]) * UNIT_MS[m[2] as keyof typeof UNIT_MS];
}

/** Any JSON value. */
export const Json = z.json();
export type Json = z.infer<typeof Json>;

/** A goal's versions (SPEC §5, §6): for each goal in its `on:` (and a door's own key), the version it was made at. */
export const Versions = z.record(z.string().min(1), z.string().min(1));
export type Versions = z.infer<typeof Versions>;

/** `if:` expression: one atom string, or a non-empty list (AND). Parsed by the loader. */
export const Expr = z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]);
export type Expr = z.infer<typeof Expr>;

/** Format a zod error as one line: `path: message; path: message`. */
export function formatZodError(err: z.ZodError): string {
  return err.issues
    .map((i) => {
      const path = i.path.map(String).join(".");
      return path ? `${path}: ${i.message}` : i.message;
    })
    .join("; ");
}
