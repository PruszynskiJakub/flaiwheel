/** Files to typed values: YAML through Bun's parser, then the zod schemas of src/schema. Pure. */
import type { z } from "zod";
import { formatZodError, KEYWORDS, PolicyFile, RepoFile } from "../schema/index.ts";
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

/** Keyword count per goal, so that "none or two keywords" is its own refusal (SPEC §4.2 step 3). */
function keywordProblems(src: Labelled, raw: unknown): Refusal[] {
  const out: Refusal[] = [];
  if (raw === null || typeof raw !== "object") return out;
  const goals = (raw as { goals?: unknown }).goals;
  if (goals === null || typeof goals !== "object" || Array.isArray(goals)) return out;
  for (const [name, g] of Object.entries(goals as Record<string, unknown>)) {
    if (g === null || typeof g !== "object") continue;
    const keys = KEYWORDS.filter((k) => (g as Record<string, unknown>)[k] !== undefined);
    if (keys.length !== 1) {
      const what = keys.length === 0 ? "no keyword" : `${keys.length} keywords (${keys.join(", ")})`;
      out.push({
        code: "keywords",
        file: src.label,
        goal: name,
        message: `${src.label}: goal ${name} has ${what}; a goal has exactly one of ${KEYWORDS.join(", ")}`,
      });
    }
  }
  return out;
}

export function parsePolicy(src: Labelled): Parsed<PolicyFile> {
  const y = yaml(src);
  if (!y.ok) return { ok: false, refusals: [y.refusal] };
  const kw = keywordProblems(src, y.value);
  if (kw.length > 0) return { ok: false, refusals: kw };
  return withSchema(src, y.value, PolicyFile);
}

export function parseRepo(src: Labelled): Parsed<RepoFile> {
  const y = yaml(src);
  return y.ok ? withSchema(src, y.value ?? {}, RepoFile) : { ok: false, refusals: [y.refusal] };
}
