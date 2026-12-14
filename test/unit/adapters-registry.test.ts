/**
 * The adapter registry (src/adapters/registry.ts): repo.yaml accepts exactly the tracker and forge kinds it has a
 * line for, and each line builds an adapter with the interface the runtime and the vocab IO halves call.
 */
import { describe, expect, test } from "bun:test";
import { FORGES, forgeOf, repoAdapters, trackerOf, TRACKERS } from "../../src/adapters/registry.ts";
import { FORGE_KINDS, RepoFile, TRACKER_KINDS } from "../../src/schema/index.ts";

const TRACKER_METHODS = ["list", "read", "get", "comment"];
const FORGE_METHODS = ["read", "forIssue", "open", "addKey", "markReady", "merge", "comment", "resolve", "ci", "ciHead", "ciLog"];
const REMOTE_METHODS = ["trackingRef", "fetch", "fetchBase", "head", "pushCommit", "contains", "commitOnBase"];

const site = { repo: "/nowhere/repo", state: "/nowhere/state" };
const config = RepoFile.parse({ owner: "you" });

function hasMethods(o: object, names: string[]): string[] {
  return names.filter((n) => typeof (o as Record<string, unknown>)[n] !== "function");
}

describe("adapter registry", () => {
  test("the schema's tracker and forge kinds are the registry's keys", () => {
    expect<string[]>([...TRACKER_KINDS].sort()).toEqual(Object.keys(TRACKERS).sort());
    expect<string[]>([...FORGE_KINDS].sort()).toEqual(Object.keys(FORGES).sort());
  });

  // each kind with the fields it needs
  const trackerEntry = { local: { kind: "local", dir: "issues" }, github: { kind: "github", repo: "you/home" } } as const;
  const forgeEntry = { local: { kind: "local" }, github: { kind: "github", repo: "you/home" } } as const;

  test("repo.yaml refuses a kind the registry has no line for", () => {
    expect(RepoFile.safeParse({ owner: "you", tracker: { kind: "gitlab" } }).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", forge: { kind: "gitlab" } }).success).toBe(false);
    for (const kind of TRACKER_KINDS) expect(RepoFile.safeParse({ owner: "you", tracker: trackerEntry[kind] }).success).toBe(true);
    for (const kind of FORGE_KINDS) expect(RepoFile.safeParse({ owner: "you", forge: forgeEntry[kind] }).success).toBe(true);
  });

  test("each registry line builds an adapter with the interface's methods", () => {
    for (const kind of TRACKER_KINDS) expect(hasMethods(trackerOf(site, { owner: "you", tracker: trackerEntry[kind] }), TRACKER_METHODS)).toEqual([]);
    for (const kind of FORGE_KINDS) expect(hasMethods(forgeOf(site, { forge: forgeEntry[kind] }), FORGE_METHODS)).toEqual([]);
    expect(Object.keys(TRACKERS).sort()).toEqual(Object.keys(FORGES).sort());
  });

  test("a repo's adapters: tracker and forge by kind, and the remote", () => {
    const a = repoAdapters(site, config);
    expect(hasMethods(a.tracker, TRACKER_METHODS)).toEqual([]);
    expect(hasMethods(a.forge, FORGE_METHODS)).toEqual([]);
    expect(hasMethods(a.remote, REMOTE_METHODS)).toEqual([]);
    expect(a.remote.trackingRef("main")).toBe("refs/remotes/origin/main");
  });
});
