/**
 * A goal's module (experiment: docs/wiki/explorations/capabilities-decomposed.md): its capability's module with the
 * goal's `with:` applied: `may` to the grants, the product's own params (`files`/`check`, `of`) through the module's
 * `shape`. The workspace, tool policy, check command and write scope are derived again from the result. Pure.
 *
 * Product kind, evidence rule and text views don't depend on params, so the kernel still reads them by capability.
 */
import { capabilityOf, type Json } from "../../schema/common.ts";
import { capabilityModule, declOf, grantRefusals, mergeGrants, type Grants } from "../grants.ts";
import type { CapabilityModule } from "../types.ts";
import { END_CHECKS } from "./ends/index.ts";
import { CAPABILITY_MODULES } from "./index.ts";

type Params = Readonly<Record<string, Json>> | undefined;

function parts(ref: string, params: Params) {
  const base = CAPABILITY_MODULES[capabilityOf(ref)] as CapabilityModule | undefined;
  if (!base) return undefined;
  const p = params ?? {};
  const grants = mergeGrants(base.grants, p.may as Partial<Grants> | undefined);
  return { base, grants, shaped: base.shape ? base.shape(p) : {} };
}

/** Every reason a goal's `with:` can't be run (I2-I5, I7, an unknown end check), each one line; [] when it can. */
export function goalModuleRefusals(ref: string, params: Params): string[] {
  const x = parts(ref, params);
  if (!x) return [];
  const out = grantRefusals(x.grants, x.base.needs);
  const check = x.shaped.endCheck;
  if (check !== undefined) {
    const entry = END_CHECKS[check];
    if (!entry) out.push(`no end check ${check}`);
    else if (!(x.shaped.textFiles ?? ["spec.md"]).includes(entry.table)) out.push(`end check ${check} reads ${entry.table}, which files doesn't name`);
  }
  return out;
}

/** The module a run of `ref` for a goal with these params uses; throws on a refused one (the loader refuses it first). */
export function goalModule(ref: string, params: Params): CapabilityModule {
  const x = parts(ref, params);
  if (!x) throw new Error(`unknown capability ${ref}`);
  if (!params || Object.keys(params).every((k) => k === "skills" || k === "do")) return x.base;
  return capabilityModule({ ...declOf(x.base), ...x.shaped, grants: x.grants });
}
