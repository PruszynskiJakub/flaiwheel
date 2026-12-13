/** Files to typed values: YAML through Bun's parser, then the zod schemas of src/schema. Pure. */
import type { z } from "zod";
import { formatZodError, PolicyFile, RepoFile, VERBS } from "../schema/index.ts";
import type { Labelled, Refusal } from "./types.ts";

type Parsed<T> = { ok: true; value: T } | { ok: false; refusals: Refusal[] };

function yaml(src: Labelled): { ok: true; value: unknown } | { ok: false; refusal: Refusal } {
  try {
    return { ok: true, value: Bun.YAML.parse(src.text) };
  } catch (err) {
    return { ok: false, refusal: { code: "parse", file: src.label, message: `${src.label}: ${(err as Error).message}` } };
  }
}

function withSchema<T>(src: Labelled, raw: unknown, schema: z.ZodType<T>): Parsed<T> {
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  return { ok: false, refusals: [{ code: "parse", file: src.label, message: `${src.label}: ${formatZodError(r.error)}` }] };
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Policy-level keys of the old syntax. */
const OLD_POLICY_KEYS: readonly string[] = ["extends", "without", "if"];
/** Goal-level keys of the old syntax (`by:` without `make:` is checked on its own). */
const OLD_GOAL_KEYS: readonly string[] = ["if", "on", "needs", "rework", "check", "door", "observe", "approve", "commits", "findings", "files"];

/**
 * The old-syntax keys a raw policy file writes, in the order SPEC §4.2 step 2 searches them: the policy level first,
 * then the goals in file order, each goal's keys in file order; a goal's key is `<goal>.<key>`, and a `by:` without
 * `make:` is `<goal>.by`.
 */
export function oldSyntaxKeys(raw: unknown): string[] {
  if (!isRecord(raw)) return [];
  const out: string[] = Object.keys(raw).filter((k) => OLD_POLICY_KEYS.includes(k) && raw[k] !== undefined);
  const goals = raw.goals;
  if (!isRecord(goals)) return out;
  for (const [name, g] of Object.entries(goals)) {
    if (!isRecord(g)) continue;
    for (const k of Object.keys(g)) {
      if (g[k] === undefined) continue;
      if (OLD_GOAL_KEYS.includes(k) || (k === "by" && g.make === undefined)) out.push(`${name}.${k}`);
    }
  }
  return out;
}

/**
 * An old-style file (SPEC §4.2 step 2) is refused whole, pointing at `policy copy`: the built-in it extends, else its
 * own name when that is a built-in's, else `story`; the refusal names the first old key found.
 */
function oldSyntax(src: Labelled, raw: unknown, builtins: readonly string[]): Refusal | null {
  const keys = oldSyntaxKeys(raw);
  if (keys.length === 0) return null;
  const r = raw as Record<string, unknown>;
  const named = [r.extends, r.policy].find((x): x is string => typeof x === "string" && builtins.includes(x));
  const from = named ?? "story";
  return {
    code: "old-syntax",
    file: src.label,
    ...(typeof r.policy === "string" ? { policy: r.policy } : {}),
    message: `${src.label}: written in the old policy syntax; start from flaiwheel policy copy ${from} (old key: ${keys[0]})`,
  };
}

/** Verb count per goal, so that "none or two verbs" is its own refusal (SPEC §4.2 step 4). */
function verbProblems(src: Labelled, raw: unknown): Refusal[] {
  const out: Refusal[] = [];
  if (!isRecord(raw) || !isRecord(raw.goals)) return out;
  for (const [name, g] of Object.entries(raw.goals)) {
    if (!isRecord(g)) continue;
    const verbs = VERBS.filter((k) => g[k] !== undefined);
    if (verbs.length !== 1) {
      const what = verbs.length === 0 ? "no verb" : `${verbs.length} verbs (${verbs.join(", ")})`;
      out.push({
        code: "verbs",
        file: src.label,
        goal: name,
        message: `${src.label}: goal ${name} has ${what}; a goal has exactly one of ${VERBS.join(", ")}`,
      });
    }
  }
  return out;
}

/** A policy file; `builtins` names the built-ins, for the old-syntax refusal's pointer. */
export function parsePolicy(src: Labelled, builtins: readonly string[] = []): Parsed<PolicyFile> {
  const y = yaml(src);
  if (!y.ok) return { ok: false, refusals: [y.refusal] };
  const old = oldSyntax(src, y.value, builtins);
  if (old) return { ok: false, refusals: [old] };
  const verbs = verbProblems(src, y.value);
  if (verbs.length > 0) return { ok: false, refusals: verbs };
  return withSchema(src, y.value, PolicyFile);
}

export function parseRepo(src: Labelled): Parsed<RepoFile> {
  const y = yaml(src);
  return y.ok ? withSchema(src, y.value ?? {}, RepoFile) : { ok: false, refusals: [y.refusal] };
}
