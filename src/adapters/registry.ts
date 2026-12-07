/**
 * Registry of adapters. Repo adapters: one line per repo.yaml `kind`, for the tracker and the forge. repo.yaml
 * accepts exactly these kinds (`TRACKER_KINDS`, `FORGE_KINDS` in src/schema/files.ts; a test keeps them equal).
 * The remote has no kind in repo.yaml (`remote: <name>`), so it is built directly: on a github home too it is the
 * plain git remote (ruling R10). The github lines talk through `gh` (src/adapters/gh.ts) with the runtime's env. Harnesses: one line per executor
 * `harness` (SPEC §3), adding how it is built to its traits (`HARNESS_TRAITS` in src/adapters/harness.ts).
 */
import { join } from "node:path";
import type { ForgeConfig, ForgeKind, RepoFile, TrackerConfig, TrackerKind } from "../schema/index.ts";
import type { Forge } from "./forge.ts";
import { GithubForge } from "./forge-github.ts";
import { LocalForge } from "./forge-local.ts";
import { makeGh, type GhEnv } from "./gh.ts";
import { HARNESS_TRAITS, type Harness, type HarnessName, type HarnessTraits } from "./harness.ts";
import { ClaudeHarness } from "./harness-claude.ts";
import { ScriptedHarness } from "./harness-scripted.ts";
import type { Remote } from "./remote.ts";
import { LocalRemote } from "./remote-local.ts";
import type { Tracker } from "./tracker.ts";
import { GithubTracker } from "./tracker-github.ts";
import { LocalTracker } from "./tracker-local.ts";

/**
 * Where a home's adapters live: its main checkout, its state folder, and the runtime's env (the github lines hand it
 * to `gh`: its auth, `FLAIWHEEL_GH`, PATH; absent: this process's env).
 */
export interface AdapterSite {
  repo: string;
  state: string;
  env?: GhEnv;
}

const siteEnv = (site: AdapterSite): GhEnv => site.env ?? process.env;

/** How each tracker kind is built from its repo.yaml entry; `owner` is repo.yaml `owner`. */
export const TRACKERS: { readonly [K in TrackerKind]: (site: AdapterSite, tracker: Extract<TrackerConfig, { kind: K }>, owner: string) => Tracker } = {
  local: (site, tracker) => LocalTracker.of(site.repo, tracker),
  github: (site, tracker, owner) => new GithubTracker(tracker.repo, makeGh(siteEnv(site)), owner),
};

/** How each forge kind is built from its repo.yaml entry. */
export const FORGES: { readonly [K in ForgeKind]: (site: AdapterSite, forge: Extract<ForgeConfig, { kind: K }>) => Forge } = {
  local: (site) => new LocalForge(site.state),
  github: (site, forge) => new GithubForge(forge.repo, makeGh(siteEnv(site)), site.state),
};

/** The tracker repo.yaml names. */
export function trackerOf(site: AdapterSite, config: Pick<RepoFile, "tracker" | "owner">): Tracker {
  const t = config.tracker;
  return t.kind === "local" ? TRACKERS.local(site, t, config.owner) : TRACKERS.github(site, t, config.owner);
}

/** The forge repo.yaml names. */
export function forgeOf(site: AdapterSite, config: Pick<RepoFile, "forge">): Forge {
  const f = config.forge;
  return f.kind === "local" ? FORGES.local(site, f) : FORGES.github(site, f);
}

/** The adapters a repo context carries. */
export interface RepoAdapters {
  tracker: Tracker;
  forge: Forge;
  remote: Remote;
}

/** A repo's tracker, forge and remote, from its repo.yaml. */
export function repoAdapters(site: AdapterSite, config: RepoFile): RepoAdapters {
  return {
    tracker: trackerOf(site, config),
    forge: forgeOf(site, config),
    remote: new LocalRemote(site.repo, config.remote),
  };
}

/** Where a harness is built: the repo's main checkout and the runtime's env. */
export interface HarnessSite {
  repo: string;
  env: Readonly<Record<string, string | undefined>>;
}

/** Where the scripted harness reads its scripts: `FLAIWHEEL_AGENTS`, else `.flaiwheel/agents.json` in the repo. */
export function agentsPath(site: HarnessSite): string {
  return site.env.FLAIWHEEL_AGENTS || join(site.repo, ".flaiwheel", "agents.json");
}

/** How each harness is built. `FLAIWHEEL_CLAUDE` names the claude binary (default `claude` on PATH). */
export const HARNESS_FACTORIES: Readonly<Record<HarnessName, (site: HarnessSite, model?: string) => Harness>> = {
  scripted: (site) => new ScriptedHarness(agentsPath(site)),
  claude: (site, model) => new ClaudeHarness(model, site.env.FLAIWHEEL_CLAUDE || "claude", site.env.PATH),
};

/** A harness's registry entry: its traits and how it is built. */
export interface HarnessEntry extends HarnessTraits {
  build(site: HarnessSite, model?: string): Harness;
}

/** The harness registry, in `HARNESS_TRAITS` order. */
export const HARNESS_REGISTRY: readonly HarnessEntry[] = HARNESS_TRAITS.map((t) => ({ ...t, build: HARNESS_FACTORIES[t.name as HarnessName] }));

/** The registry entry of the harness an executor definition names; undefined for a name no line has. */
export function harnessEntry(name: string): HarnessEntry | undefined {
  return HARNESS_REGISTRY.find((e) => e.name === name);
}
