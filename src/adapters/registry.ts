/**
 * Registry of repo adapters: one line per repo.yaml `kind`, for the tracker and the forge. repo.yaml accepts
 * exactly these kinds (`TRACKER_KINDS`, `FORGE_KINDS` in src/schema/files.ts; a test keeps them equal).
 * The remote has no kind in repo.yaml (`remote: <name>`), so it is built directly.
 */
import type { ForgeKind, RepoFile, TrackerKind } from "../schema/index.ts";
import type { Forge } from "./forge.ts";
import { LocalForge } from "./forge-local.ts";
import type { Remote } from "./remote.ts";
import { LocalRemote } from "./remote-local.ts";
import type { Tracker } from "./tracker.ts";
import { LocalTracker } from "./tracker-local.ts";

/** Where a repo's adapters live: its main checkout and flaiwheel's home. */
export interface AdapterSite {
  repo: string;
  home: string;
}

export const TRACKERS: Readonly<Record<TrackerKind, (site: AdapterSite, tracker: RepoFile["tracker"]) => Tracker>> = {
  local: (site, tracker) => LocalTracker.of(site.repo, tracker),
};

export const FORGES: Readonly<Record<ForgeKind, (site: AdapterSite, forge: RepoFile["forge"]) => Forge>> = {
  local: (site) => new LocalForge(site.home),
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
