/**
 * A check (`run: <name>`, SPEC §5, §9): any name in repo.yaml `checks`; the command is repo config. It makes a
 * decision (its evidence entry) and is redone on the exact files: its `redo-when:` is `$files`, the code's tree. Pure.
 */
import type { Makes, RedoRule } from "./types.ts";

/** The env var a check's command runs with (its name as value): the CLI refuses every command from it (SPEC §10.4). */
export const CHECK_ENV = "FLAIWHEEL_CHECK";

export const CHECK_MAKES: Makes = "decision";

export const CHECK_REDO: RedoRule = { tokens: ["$files"], goals: [], exact: true, default: ["$files"], allowed: "$files (a check is run on the exact files: use $files)" };
