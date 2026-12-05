/** Files to flat goal graphs (SPEC §4.2): parse, extends/without, overlays, refusals, warnings, order, precedence. Pure. */
import type { CrewFile, RepoFile, TeamFile } from "../schema/index.ts";
import { FlatGraph, formatZodError } from "../schema/index.ts";
import { TRIGGERS } from "../vocab/triggers/index.ts";
import { applyCrewOverride, crewRefusals } from "./crew.ts";
import { parseIf } from "./expr.ts";
import { toFlatGraph } from "./flat.ts";
import { applyOverlay, type PreparedOverlay } from "./overlay.ts";
import { parseCrew, parseCrewOverride, parsePolicy, parseRepo, parseTeam } from "./parse.ts";
import { type PolicySource, resolvePolicy } from "./resolve.ts";
import type { LoadedPolicy, LoadInput, LoadResult, Refusal, SourceText, Warning } from "./types.ts";
import { knownSkills, skillRefusals, writeDefaultSkills } from "./skills.ts";
import { validateWork } from "./validate.ts";

function baseName(label: string): string {
  return label.split("/").pop() ?? label;
}

export function prepareOverlays(team: TeamFile, src: SourceText, refusals: Refusal[]): PreparedOverlay[] {
  return team.overlays.map((overlay, index) => {
    const label = `${baseName(src.label)}#${index + 1}`;
    const header = `${src.label} overlay ${index + 1}`;
    let conds: PreparedOverlay["conds"] = [];
    if (overlay.if !== undefined) {
      const r = parseIf(overlay.if);
      if (r.ok) conds = r.conds;
      else {
        conds = null;
        refusals.push({ code: "if", file: src.label, message: `${label}: if: ${r.error}` });
      }
    }
    return { overlay, index, label, header, conds };
  });
}

export function loadPolicies(input: LoadInput): LoadResult {
  const refusals: Refusal[] = [];
  const warnings: Warning[] = [];

  let repo: RepoFile | undefined;
  const rp = parseRepo(input.repo);
  if (rp.ok) repo = rp.value;
  else refusals.push(...rp.refusals);
  const checks = repo ? Object.keys(repo.checks) : [];
  const skills = knownSkills(input.skills);

  let crew: CrewFile | undefined;
  if (input.crew) {
    const cp = parseCrew(input.crew);
    if (cp.ok) {
      crew = cp.value;
      if (input.crewOverride) {
        const op = parseCrewOverride(input.crewOverride);
        if (op.ok) {
          const applied = applyCrewOverride(crew, op.value, input.crewOverride.label);
          crew = applied.crew;
          refusals.push(...applied.refusals);
        } else refusals.push(...op.refusals);
      }
    } else refusals.push(...cp.refusals);
  }

  let overlays: PreparedOverlay[] = [];
  if (input.team) {
    const tp = parseTeam(input.team);
    if (tp.ok) overlays = prepareOverlays(tp.value, input.team, refusals);
    else refusals.push(...tp.refusals);
  }

  const files = new Map<string, PolicySource>();
  for (const src of [...input.builtins, ...(input.policies ?? [])]) {
    const pp = parsePolicy(src);
    if (!pp.ok) {
      refusals.push(...pp.refusals);
      continue;
    }
    const name = pp.value.policy;
    const prev = files.get(name);
    if (prev) {
      refusals.push({ code: "duplicate", policy: name, file: src.label, message: `${name}: defined twice (${prev.label}, ${src.label})` });
      continue;
    }
    files.set(name, { file: pp.value, label: src.label });
  }

  const policies: LoadedPolicy[] = [];
  const chains = new Map<string, string[]>();
  for (const [name, src] of files) {
    const r: Refusal[] = [];
    const w: Warning[] = [];
    const loaded: LoadedPolicy = { name, file: src.label, base: src.file.starts === undefined, refused: false, limitsText: {}, overlays: [] };
    const work = resolvePolicy(name, files, r, w);
    if (work) {
      chains.set(name, work.chain);
      // the default skill goes in before overlays, so an overlay's skills add to it (SPEC §4.2)
      writeDefaultSkills(work);
      for (const p of overlays) work.overlays.push(applyOverlay(work, p, r));
      writeDefaultSkills(work); // a by: goal an overlay added
      const v = validateWork(work, { checks });
      r.push(...v.refusals);
      if (!v.refusals.some((x) => x.code === "unknown-with")) r.push(...skillRefusals(work, skills));
      w.push(...v.warnings);
      loaded.limitsText = work.limits;
      loaded.overlays = work.overlays;
      if (v.order) {
        const graph = toFlatGraph(work, v.order);
        const check = FlatGraph.safeParse(graph);
        if (check.success) loaded.graph = check.data;
        else r.push({ code: "parse", policy: name, message: `${name}: the flattened graph is invalid: ${formatZodError(check.error)}` });
      }
    }
    loaded.refused = r.length > 0;
    refusals.push(...r);
    warnings.push(...w);
    policies.push(loaded);
  }

  // a child of a refused policy is refused too
  for (const p of policies) {
    const bad = (chains.get(p.name) ?? []).find((a) => policies.find((q) => q.name === a)?.refused);
    if (bad && !p.refused) {
      p.refused = true;
      refusals.push({ code: "extends", policy: p.name, file: p.file, message: `${p.name}: its parent ${bad} is refused` });
    }
  }

  // an overlay that applies to no policy
  const starting = policies.filter((p) => !p.base && p.overlays.length > 0);
  for (const o of overlays) {
    const statuses = starting.map((p) => ({ p, s: p.overlays[o.index]! }));
    if (o.conds !== null && !statuses.some(({ s }) => s.state === "applied")) {
      const why = statuses.map(({ p, s }) => `${p.name}: ${s.state === "skipped" ? `missing hook ${s.missing.join(", ")}` : "off"}`);
      warnings.push({ code: "overlay-unused", file: o.header, message: `${o.label} applies to no policy${why.length ? ` (${why.join("; ")})` : ""}` });
    }
  }

  // crew: every capability a policy names, as a producer or a rework, is staffed
  if (crew) {
    const used = new Map<string, string[]>();
    for (const p of policies) {
      for (const g of p.graph?.goals ?? []) {
        for (const ref of [g.producer.kind === "by" ? g.producer.name : undefined, g.rework]) {
          if (ref === undefined) continue;
          used.set(ref, [...(used.get(ref) ?? []), `${p.name}.${g.name}`]);
        }
      }
    }
    refusals.push(...crewRefusals(crew, used));
  }

  // precedence: two starts that can match one issue with the same specificity is a load error
  const live = policies.filter((p) => !p.base && !p.refused && p.graph?.starts);
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i]!;
      const b = live[j]!;
      const [ta, pa] = Object.entries(a.graph!.starts!)[0]! as [string, Record<string, unknown>];
      const [tb, pb] = Object.entries(b.graph!.starts!)[0]! as [string, Record<string, unknown>];
      const t = TRIGGERS[ta];
      if (ta !== tb || !t) continue;
      if (t.overlaps(pa, pb) && t.specificity(pa) === t.specificity(pb)) {
        refusals.push({
          code: "precedence",
          policy: a.name,
          message: `${a.name} and ${b.name} can start on the same ${ta} with the same specificity (${t.describe(pa)} vs ${t.describe(pb)})`,
        });
      }
    }
  }

  const result: LoadResult = { ok: refusals.length === 0, refusals, warnings, policies };
  if (repo) result.repo = repo;
  if (crew) result.crew = crew;
  return result;
}

export function getPolicy(result: LoadResult, name: string): LoadedPolicy | undefined {
  return result.policies.find((p) => p.name === name);
}
