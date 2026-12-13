/**
 * Findings (SPEC §7.4): open blocking findings are those raised and not resolved on this issue, by any goal that
 * makes `$findings`. Only `flaiwheel end ok` of such a goal's run writes either kind. Pure.
 */
import type { EntryOf } from "../schema/index.ts";
import type { History } from "./history.ts";

/** Findings raised and not resolved, in the order raised, up to and including `uptoSeq`. */
export function openFindings(h: History, uptoSeq = Infinity): EntryOf<"finding.raised">[] {
  const resolved = new Set(h.resolved.filter((r) => r.seq <= uptoSeq).map((r) => r.data.fid));
  return h.raised.filter((f) => f.seq <= uptoSeq && !resolved.has(f.data.fid));
}

/** The fids of the open blocking findings. */
export function openBlocking(h: History, uptoSeq = Infinity): string[] {
  return openFindings(h, uptoSeq)
    .filter((f) => f.data.blocking)
    .map((f) => f.data.fid);
}
