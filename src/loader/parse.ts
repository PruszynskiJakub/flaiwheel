/** Files to typed values: YAML through Bun's parser, then the zod schemas of src/schema. Pure. */
import type { z } from "zod";
import {
  CrewFile,
  CrewOverrideFile,
  formatZodError,
  PolicyFile,
  PRODUCER_KEYS,
  RepoFile,
  TeamFile,
} from "../schema/index.ts";
import type { Refusal, SourceText } from "./types.ts";

type Parsed<T> = { ok: true; value: T } | { ok: false; refusals: Refusal[] };

function yaml(src: SourceText): { ok: true; value: unknown } | { ok: false; refusal: Refusal } {
  try {
    return { ok: true, value: Bun.YAML.parse(src.text) };
  } catch (err) {
    return { ok: false, refusal: { code: "parse", file: src.label, message: `${src.label}: ${(err as Error).message}` } };
  }
}

function withSchema<T>(src: SourceText, raw: unknown, schema: z.ZodType<T>): Parsed<T> {
  const r = schema.safeParse(raw);
  if (r.success) return { ok: true, value: r.data };
  return { ok: false, refusals: [{ code: "parse", file: src.label, message: `${src.label}: ${formatZodError(r.error)}` }] };
}

/** Producer count per goal, so that "zero or two producers" is its own refusal (SPEC §4.2 step 3). */
function producerProblems(src: SourceText, raw: unknown, overlay: boolean, where: string): Refusal[] {
  const out: Refusal[] = [];
  if (raw === null || typeof raw !== "object") return out;
  const goals = (raw as { goals?: unknown }).goals;
  if (goals === null || typeof goals !== "object" || Array.isArray(goals)) return out;
  for (const [name, g] of Object.entries(goals as Record<string, unknown>)) {
    if (g === null || typeof g !== "object") continue;
    const keys = PRODUCER_KEYS.filter((k) => (g as Record<string, unknown>)[k] !== undefined);
    if (keys.length > 1 || (!overlay && keys.length === 0)) {
      const what = keys.length === 0 ? "no producer" : `${keys.length} producers (${keys.join(", ")})`;
      out.push({ code: "producers", file: src.label, goal: name, message: `${where}goal ${name} has ${what}; a goal has exactly one` });
    }
  }
  return out;
}

export function parsePolicy(src: SourceText): Parsed<PolicyFile> {
  const y = yaml(src);
  if (!y.ok) return { ok: false, refusals: [y.refusal] };
  const prod = producerProblems(src, y.value, false, `${src.label}: `);
  if (prod.length > 0) return { ok: false, refusals: prod };
  return withSchema(src, y.value, PolicyFile);
}

export function parseTeam(src: SourceText): Parsed<TeamFile> {
  const y = yaml(src);
  if (!y.ok) return { ok: false, refusals: [y.refusal] };
  if (y.value === null) return { ok: true, value: { overlays: [] } };
  const overlays = (y.value as { overlays?: unknown }).overlays;
  if (Array.isArray(overlays)) {
    const prod = overlays.flatMap((o, i) => producerProblems(src, o, true, `${src.label} overlay ${i + 1}: `));
    if (prod.length > 0) return { ok: false, refusals: prod };
  }
  return withSchema(src, y.value, TeamFile);
}

export function parseRepo(src: SourceText): Parsed<RepoFile> {
  const y = yaml(src);
  return y.ok ? withSchema(src, y.value, RepoFile) : { ok: false, refusals: [y.refusal] };
}

export function parseCrew(src: SourceText): Parsed<CrewFile> {
  const y = yaml(src);
  return y.ok ? withSchema(src, y.value, CrewFile) : { ok: false, refusals: [y.refusal] };
}

export function parseCrewOverride(src: SourceText): Parsed<CrewOverrideFile> {
  const y = yaml(src);
  if (!y.ok) return { ok: false, refusals: [y.refusal] };
  if (y.value === null) return { ok: true, value: { staff: {} } };
  return withSchema(src, y.value, CrewOverrideFile);
}
