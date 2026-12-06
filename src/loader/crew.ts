/** Crew checks of SPEC §4.2 step 3: every capability a policy names is staffed; `apart` holds. Pure. */
import type { CrewFile, CrewOverrideFile, StaffLine } from "../schema/index.ts";
import { capabilityOf } from "../schema/index.ts";
import type { Refusal } from "./types.ts";

/**
 * The per-machine override may change harness and model per line, nothing else (SPEC §3).
 * A ref with no line of its own (`judge/security`) gets one: the override on top of its capability's line.
 * A ref that crew.yaml doesn't staff at all is refused: an override can't staff a capability.
 */
export function applyCrewOverride(
  crew: CrewFile,
  override: CrewOverrideFile | undefined,
  label = "~/.config/flaiwheel/crew.yaml",
): { crew: CrewFile; refusals: Refusal[] } {
  if (!override) return { crew, refusals: [] };
  const refusals: Refusal[] = [];
  const staff: Record<string, StaffLine> = { ...crew.staff };
  for (const [ref, o] of Object.entries(override.staff)) {
    const line = staffLine(crew, ref);
    if (!line) {
      refusals.push({ code: "crew-override", file: label, message: `${label} overrides ${ref}, which crew.yaml doesn't staff` });
      continue;
    }
    staff[ref] = { ...line, ...(o.harness ? { harness: o.harness } : {}), ...(o.model ? { model: o.model } : {}) };
  }
  return { crew: { ...crew, staff }, refusals };
}

/**
 * A capability ref is staffed by its own line if one exists, else by its capability's line; a goal's own line
 * (`goals:`, experiment) wins over both.
 */
export function staffLine(crew: CrewFile, ref: string, goal?: string): StaffLine | undefined {
  return (goal !== undefined ? crew.goals?.[goal] : undefined) ?? crew.staff[ref] ?? crew.staff[capabilityOf(ref)];
}

/** The model family: `opus`, `sonnet`, `haiku` inside a model name, else the name without its version. */
export function modelFamily(model: string): string {
  const m = model.toLowerCase();
  const known = /(opus|sonnet|haiku)/.exec(m);
  if (known) return known[1]!;
  return m.replace(/[-_.:@]?[0-9][0-9a-z.\-_]*$/, "");
}

export function crewRefusals(crew: CrewFile, used: ReadonlyMap<string, string[]>): Refusal[] {
  const out: Refusal[] = [];
  for (const [ref, where] of used) {
    if (!staffLine(crew, ref)) {
      out.push({ code: "crew-staff", message: `crew.yaml staffs no ${ref} (needed by ${where.join(", ")})` });
    }
  }
  for (const [a, b] of crew.apart) {
    const la = staffLine(crew, a);
    const lb = staffLine(crew, b);
    if (!la?.model || !lb?.model) continue;
    if (modelFamily(la.model) === modelFamily(lb.model)) {
      out.push({
        code: "crew-apart",
        message: `crew.yaml apart [${a}, ${b}] is broken: both are staffed by the ${modelFamily(la.model)} family (${la.model}, ${lb.model})`,
      });
    }
  }
  return out;
}
