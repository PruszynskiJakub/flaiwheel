/**
 * The adapter registry (src/adapters/registry.ts): repo.yaml accepts exactly the tracker and forge kinds it has a
 * line for, and each line builds an adapter with the interface the runtime and the vocab IO halves call.
 */
import { describe, expect, test } from "bun:test";
import { FORGES, repoAdapters, TRACKERS } from "../../src/adapters/registry.ts";
import { FORGE_KINDS, RepoFile, TRACKER_KINDS } from "../../src/schema/index.ts";

const TRACKER_METHODS = ["list", "read", "get", "addLabel", "addComment"];
const FORGE_METHODS = ["read", "forSubject", "open", "addKey", "markReady", "merge", "comment", "resolve"];
const REMOTE_METHODS = ["trackingRef", "fetch", "fetchBase", "head", "pushCommit", "contains", "commitOnBase"];

const site = { repo: "/nowhere/repo", home: "/nowhere/home" };
const config = RepoFile.parse({ owner: "you" });

function hasMethods(o: object, names: string[]): string[] {
  return names.filter((n) => typeof (o as Record<string, unknown>)[n] !== "function");
}

describe("adapter registry", () => {
  test("the schema's tracker and forge kinds are the registry's keys", () => {
    expect<string[]>([...TRACKER_KINDS].sort()).toEqual(Object.keys(TRACKERS).sort());
    expect<string[]>([...FORGE_KINDS].sort()).toEqual(Object.keys(FORGES).sort());
  });

  test("repo.yaml refuses a kind the registry has no line for", () => {
    expect(RepoFile.safeParse({ owner: "you", tracker: { kind: "github" } }).success).toBe(false);
    expect(RepoFile.safeParse({ owner: "you", forge: { kind: "github" } }).success).toBe(false);
    for (const kind of TRACKER_KINDS) expect(RepoFile.safeParse({ owner: "you", tracker: { kind } }).success).toBe(true);
    for (const kind of FORGE_KINDS) expect(RepoFile.safeParse({ owner: "you", forge: { kind } }).success).toBe(true);
  });

  test("each registry line builds an adapter with the interface's methods", () => {
    for (const kind of TRACKER_KINDS) expect(hasMethods(TRACKERS[kind](site, { ...config.tracker, kind }), TRACKER_METHODS)).toEqual([]);
    for (const kind of FORGE_KINDS) expect(hasMethods(FORGES[kind](site, { kind }), FORGE_METHODS)).toEqual([]);
  });

  test("a repo's adapters: tracker and forge by kind, and the remote", () => {
    const a = repoAdapters(site, config);
    expect(hasMethods(a.tracker, TRACKER_METHODS)).toEqual([]);
    expect(hasMethods(a.forge, FORGE_METHODS)).toEqual([]);
    expect(hasMethods(a.remote, REMOTE_METHODS)).toEqual([]);
    expect(a.remote.trackingRef("main")).toBe("refs/remotes/origin/main");
  });
});
