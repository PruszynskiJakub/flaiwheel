/**
 * A check (`check: <name>`, SPEC §5, §9): any name in repo.yaml `checks`; the command is repo config. It makes a
 * decision (its evidence entry) and records its `on:` at the code's tree. Pure.
 */
import type { VersionRules } from "./types.ts";

/** The env var a check's command runs with (its name as value): the CLI refuses every command from it (SPEC §10.4). */
export const CHECK_ENV = "FLAIWHEEL_CHECK";

export const CHECK_RULES: VersionRules = {
  makes: "decision",
  reads: { code: "tree" },
};
