import type { ProducerRules } from "../types.ts";

/** The env var a check's command runs with (its name as value): the CLI refuses every command from it (SPEC §10.5). */
export const CHECK_ENV = "FLAIWHEEL_CHECK";

/** A check (`run: <name>`): any name in repo.yaml `checks`; the command is repo config (SPEC §5, §9). */
export const check: ProducerRules = {
  product: "decision",
  reads: { code: "tree" },
};
