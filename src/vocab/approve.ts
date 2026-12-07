/** An approval (`approve: owner`, SPEC §5): a `decided` entry, recorded at the code's diff or a text's hash. Pure. */
import type { VersionRules } from "./types.ts";

export const APPROVE_RULES: VersionRules = {
  makes: "decision",
  reads: { code: "diff", text: "hash" },
};
