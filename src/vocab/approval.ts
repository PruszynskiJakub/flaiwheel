/**
 * An approval (`ask: $owner`, SPEC §5): a `decided` entry. Its `redo-when:` names `$change` and/or goals that make
 * files (an approval is of a change or a text); `$files` is refused. Pure.
 */
import type { Makes, RedoRule } from "./types.ts";

export const APPROVAL_MAKES: Makes = "decision";

export const APPROVAL_REDO: RedoRule = { tokens: ["$change"], goals: ["files"], nonEmpty: true, allowed: "$change and/or goals that make files ($files refused: an approval is of a change or a text)" };
