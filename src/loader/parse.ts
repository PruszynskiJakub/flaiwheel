/** Files to typed values: YAML through Bun's parser, then the zod schemas of src/schema. Pure. */
import type { z } from "zod";
import { formatZodError, POLICY_LABEL_PREFIX, PolicyFile, RepoFile, VERBS } from "../schema/index.ts";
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

const POLICY_KEYS: readonly string[] = ["policy", "goals", "done", "limits"];
const GOAL_KEYS: readonly string[] = [...VERBS, "by", "requires", "redo-when", "if-fails", "description", "do", "skills", "with"];

/** Keys a policy file or a goal doesn't take, refused in flaiwheel's words with the keys allowed (SPEC §4.2). */
function unknownKeys(src: Labelled, raw: unknown): Refusal[] {
  const out: Refusal[] = [];
  if (!isRecord(raw)) return out;
  const bad = (where: string, keys: string[], allowed: readonly string[], goal?: string): void => {
    for (const k of keys) {
      out.push({
        code: "unknown-key",
        file: src.label,
        ...(goal !== undefined ? { goal } : {}),
        message: `${src.label}: ${where} has unknown key ${k} (allowed: ${allowed.join(", ")})`,
      });
    }
  };
  if ("starts" in raw) {
    out.push({ code: "starts", file: src.label, message: `${src.label}: starts: is gone; label the issue ${POLICY_LABEL_PREFIX}<name>` });
  }
  bad("the policy", Object.keys(raw).filter((k) => k !== "starts" && !POLICY_KEYS.includes(k)), POLICY_KEYS);
  if (!isRecord(raw.goals)) return out;
  for (const [name, g] of Object.entries(raw.goals)) {
    if (isRecord(g)) bad(`goal ${name}`, Object.keys(g).filter((k) => !GOAL_KEYS.includes(k)), GOAL_KEYS, name);
  }
  return out;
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

/** A policy file. */
export function parsePolicy(src: Labelled): Parsed<PolicyFile> {
  const y = yaml(src);
  if (!y.ok) return { ok: false, refusals: [y.refusal] };
  const unknown = unknownKeys(src, y.value);
  if (unknown.length > 0) return { ok: false, refusals: unknown };
  const verbs = verbProblems(src, y.value);
  if (verbs.length > 0) return { ok: false, refusals: verbs };
  return withSchema(src, y.value, PolicyFile);
}

export function parseRepo(src: Labelled): Parsed<RepoFile> {
  const y = yaml(src);
  return y.ok ? withSchema(src, y.value ?? {}, RepoFile) : { ok: false, refusals: [y.refusal] };
}
