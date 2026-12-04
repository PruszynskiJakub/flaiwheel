import { z } from "zod";

/** The four capabilities of SPEC §2. Fixed words of the grammar. */
export const CAPABILITIES = ["writer", "builder", "judge", "decider"] as const;
export type Capability = (typeof CAPABILITIES)[number];
export const Capability = z.enum(CAPABILITIES);

/** A kebab-case name: goals, checks, doors, observations, triggers, skills, policies. */
export const Name = z.string().regex(/^[a-z][a-z0-9-]*$/, "must be a lower-case kebab name");

/** A capability, optionally with a skill: `judge` or `judge/security` (SPEC §3). */
export const CapabilityRef = z
  .string()
  .regex(/^(writer|builder|judge|decider)(\/[a-z][a-z0-9-]*)?$/, "must be writer|builder|judge|decider, optionally /<skill>");
export type CapabilityRef = z.infer<typeof CapabilityRef>;

/** The capability part of a capability ref. */
export function capabilityOf(ref: string): Capability {
  return ref.split("/")[0] as Capability;
}

/** `issue-<n>` (SPEC §2). */
export const SubjectId = z.string().regex(/^issue-[1-9][0-9]*$/, "must be issue-<n>");
/** `<subject>-r<k>` (SPEC §2). */
export const RunId = z.string().regex(/^issue-[1-9][0-9]*-r[1-9][0-9]*$/, "must be <subject>-r<k>");

/** The subject a run id belongs to. */
export function subjectOfRun(run: string): string {
  return run.replace(/-r[0-9]+$/, "");
}

/** Durations: `<n>s`, `<n>m`, `<n>h`, `<n>d`. */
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

/** A goal's versions: for each goal in its `on:` (or an implied key), the product id. */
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
