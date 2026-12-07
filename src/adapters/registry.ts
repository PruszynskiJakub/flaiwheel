/**
 * Registry of adapters. Repo adapters: one line per repo.yaml `kind`, for the tracker and the forge. repo.yaml
 * accepts exactly these kinds (`TRACKER_KINDS`, `FORGE_KINDS` in src/schema/files.ts; a test keeps them equal).
 * The remote has no kind in repo.yaml (`remote: <name>`), so it is built directly. Harnesses: one line per executor
 * `harness` (SPEC §3), adding how it is built to its traits (`HARNESS_TRAITS` in src/adapters/harness.ts).
 */
import { join } from "node:path";
import type { ForgeKind, RepoFile, TrackerKind } from "../schema/index.ts";
import type { Forge } from "./forge.ts";
import { LocalForge } from "./forge-local.ts";
import { HARNESS_TRAITS, type Harness, type HarnessName, type HarnessTraits } from "./harness.ts";
import { ClaudeHarness } from "./harness-claude.ts";
import { ScriptedHarness } from "./harness-scripted.ts";
import type { Remote } from "./remote.ts";
import { LocalRemote } from "./remote-local.ts";
import type { Tracker } from "./tracker.ts";
import { LocalTracker } from "./tracker-local.ts";

/** Where a home's adapters live: its main checkout and its state folder. */
export interface AdapterSite {
  repo: string;
  state: string;
}

export const TRACKERS: Readonly<Record<TrackerKind, (site: AdapterSite, tracker: RepoFile["tracker"]) => Tracker>> = {
  local: (site, tracker) => LocalTracker.of(site.repo, tracker),
};

export const FORGES: Readonly<Record<ForgeKind, (site: AdapterSite, forge: RepoFile["forge"]) => Forge>> = {
  local: (site) => new LocalForge(site.state),
};

/** The adapters a repo context carries. */
export interface RepoAdapters {
  tracker: Tracker;
  forge: Forge;
  remote: Remote;
}

/** A repo's tracker, forge and remote, from its repo.yaml. */
export function repoAdapters(site: AdapterSite, config: RepoFile): RepoAdapters {
  return {
    tracker: TRACKERS[config.tracker.kind](site, config.tracker),
    forge: FORGES[config.forge.kind](site, config.forge),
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
