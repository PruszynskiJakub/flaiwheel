/** What the capabilities' evidence text views share. Pure. */
import type { EvidenceView } from "../types.ts";

/** A failed evidence's summary, else `failed`. */
export function failedSummary(ev: EvidenceView): string {
  return typeof ev.detail.summary === "string" ? ev.detail.summary : "failed";
}

/** The open blocking findings a judge's evidence lists; none if it lists none. */
export function openOf(ev: EvidenceView | undefined): string[] {
  return Array.isArray(ev?.detail.open) ? (ev.detail.open as string[]) : [];
}
