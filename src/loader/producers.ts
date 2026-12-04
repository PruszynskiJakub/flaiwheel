/** A goal's producer rules, looked up in the vocabulary registries. Pure. */
import { capabilityOf } from "../schema/index.ts";
import { CAPABILITY_MODULES } from "../vocab/capabilities/index.ts";
import { DOORS } from "../vocab/doors/index.ts";
import { OBSERVATIONS } from "../vocab/observations/index.ts";
import { approve } from "../vocab/producers/approve.ts";
import { check } from "../vocab/producers/check.ts";
import type { ProducerRules } from "../vocab/types.ts";
import type { WorkGoal } from "./work.ts";

type Producer = WorkGoal["producer"];

/** The rules of a producer, or null when its module is unknown. Checks are not checked here (see `checks`). */
export function producerRules(p: Producer): ProducerRules | null {
  switch (p.kind) {
    case "by":
      return CAPABILITY_MODULES[capabilityOf(p.name)] ?? null;
    case "run":
      return check;
    case "approve":
      return approve;
    case "door":
      return DOORS[p.name] ?? null;
    case "observe":
      return OBSERVATIONS[p.name] ?? null;
  }
}

/** How a producer reads like in `explain`: `by writer`, `door open-pr`. */
export function producerText(p: Producer): string {
  return `${p.kind} ${p.name}`;
}
