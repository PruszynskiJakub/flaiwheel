import { z } from "zod";
import type { WaitModule } from "../types.ts";

const Run = z.strictObject({
  name: z.string().min(1),
  state: z.enum(["pending", "passed", "failed"]),
  url: z.string().min(1).optional(),
  /** The state file for a failed GitHub Actions job's log, read once when it can be (ruling C6). */
  log: z.string().min(1).optional(),
});

/** The CI runs at the PR's head commit, sorted by name (ruling C2). */
const Value = z.strictObject({ head: z.string().min(1), runs: z.array(Run) });

/** Failed once any run failed; else pending while there are none or any is pending; else holds (rulings C2, C4). */
export const prCiPassed: WaitModule = {
  name: "pr-ci-passed",
  watch: "pr-ci",
  wake: "forge PR CI",
  value: Value,
  state(value) {
    const { runs } = Value.parse(value);
    if (runs.some((r) => r.state === "failed")) return "failed";
    if (runs.length === 0 || runs.some((r) => r.state === "pending")) return "pending";
    return "holds";
  },
  describe(key, value) {
    const { head, runs } = Value.parse(value);
    const at = `PR #${key} at ${head.slice(0, 12)}`;
    const named = (s: string) => runs.filter((r) => r.state === s).map((r) => r.name).join(", ");
    if (runs.some((r) => r.state === "failed")) return `${at}: ${named("failed")} failed`;
    if (runs.length === 0) return `${at}: no CI yet`;
    if (runs.some((r) => r.state === "pending")) return `${at}: ${named("pending")} pending`;
    return `${at}: ${runs.length} passed`;
  },
  makes: "value",
};
