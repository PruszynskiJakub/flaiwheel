/**
 * src/adapters/gh.ts over the fake gh (test/helpers/fake-gh.ts): runs the binary `FLAIWHEEL_GH` names with the
 * runtime's env, parses JSON, passes GraphQL variables typed, and fails with gh's stderr, tokens masked. Also its
 * users outside the adapters: `init --github` (the owner is gh's login) and `world` refusing on a github home.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadRepo } from "../../src/config/read.ts";
import { init, repoYaml } from "../../src/runtime/init.ts";
import { WORLD_ON_GITHUB, worldCommand } from "../../src/runtime/world.ts";
import { openRuntime } from "../../src/runtime/repo.ts";
import type { GithubForge } from "../../src/adapters/forge-github.ts";
import type { GithubTracker } from "../../src/adapters/tracker-github.ts";
import type { RepoContext } from "../../src/runtime/context.ts";
import { RepoFile } from "../../src/schema/index.ts";
import { git } from "../../src/util/git.ts";
import { afterEach, beforeEach, describe, expect, test, setDefaultTimeout } from "bun:test";
import { GhError, ghBin, makeGh, maskTokens } from "../../src/adapters/gh.ts";
import { fakeGh, fakeIssue, fakePr, type FakeGh } from "../helpers/fake-gh.ts";
import { SPAWNING } from "../helpers/spawning.ts";

setDefaultTimeout(SPAWNING);

let fake: FakeGh;

beforeEach(() => {
  fake = fakeGh({
    issues: [
      fakeIssue(1, { title: "Mine", assignees: ["you"], labels: ["flaiwheel"], comments: [{ author: "bob", body: "hi" }] }),
      fakeIssue(2, { title: "Not mine", assignees: ["bob"] }),
      fakeIssue(3, { title: "Closed", assignees: ["you"], state: "CLOSED" }),
    ],
    prs: [fakePr(4, { body: "text\n<!-- flaiwheel: issue=issue-1 keys=issue-1/pr/1 -->", headRefName: "story/issue-1", threads: [{ id: "PRRT_kwDOa1", isResolved: false, comments: [{ author: "bob", body: "fix this" }] }] })],
  });
});
afterEach(() => fake.cleanup());

describe("gh", () => {
  test("the binary is FLAIWHEEL_GH, else gh", () => {
    expect(ghBin({})).toBe("gh");
    expect(ghBin({ FLAIWHEEL_GH: "/x/gh" })).toBe("/x/gh");
    expect(makeGh(fake.env).bin).toBe(fake.bin);
  });

  test("run returns stdout and records the call with its stdin", () => {
    const gh = makeGh(fake.env);
    const out = gh.run(["issue", "comment", "1", "--repo", "you/home", "--body-file", "-"], { input: "done\n" });
    expect(out.trim()).toBe("https://github.com/you/home/issues/1#issuecomment-2");
    expect(fake.state().issues[0]!.comments.at(-1)).toEqual({ author: "you", body: "done\n" });
    expect(fake.calls().at(-1)).toEqual({ args: ["issue", "comment", "1", "--repo", "you/home", "--body-file", "-"], input: "done\n" });
  });

  test("json parses --json output: open issues assigned to a login", () => {
    const gh = makeGh(fake.env);
    const list = gh.json<{ number: number; title: string; labels: { name: string }[] }[]>([
      "issue", "list", "--repo", "you/home", "--state", "open", "--assignee", "you", "--json", "number,title,labels", "--limit", "100",
    ]);
    expect(list).toEqual([{ number: 1, title: "Mine", labels: [{ name: "flaiwheel" }] }]);
  });

  test("a PR's lifecycle: create a draft, edit the body, ready and back", () => {
    const gh = makeGh(fake.env);
    const url = gh.run(["pr", "create", "--repo", "you/home", "--draft", "--head", "story/issue-2", "--base", "main", "--title", "T", "--body-file", "-"], { input: "B" });
    expect(url.trim()).toBe("https://github.com/you/home/pull/5");
    gh.run(["pr", "edit", "5", "--repo", "you/home", "--body-file", "-"], { input: "B2" });
    gh.run(["pr", "ready", "5", "--repo", "you/home"]);
    expect(gh.json<{ isDraft: boolean; body: string }>(["pr", "view", "5", "--repo", "you/home", "--json", "isDraft,body"])).toEqual({ isDraft: false, body: "B2" });
    gh.run(["pr", "ready", "5", "--repo", "you/home", "--undo"]);
    expect(gh.json<{ isDraft: boolean }>(["pr", "view", "5", "--repo", "you/home", "--json", "isDraft"]).isDraft).toBe(true);
    expect(gh.json<{ number: number }[]>(["pr", "list", "--repo", "you/home", "--state", "all", "--head", "story/issue-2", "--json", "number"])).toEqual([{ number: 5 }]);
  });

  test("graphql passes strings raw and numbers typed, and returns data", () => {
    const gh = makeGh(fake.env);
    const q = "query($owner: String!, $name: String!, $number: Int!) { repository(owner: $owner, name: $name) { pullRequest(number: $number) { reviewThreads(first: 100) { nodes { id isResolved comments(first: 1) { nodes { author { login } body } } } } } } }";
    const data = gh.graphql<{ repository: { pullRequest: { reviewThreads: { nodes: unknown[] } } } }>(q, { owner: "you", name: "home", number: 4 });
    expect(data.repository.pullRequest.reviewThreads.nodes).toEqual([{ id: "PRRT_kwDOa1", isResolved: false, comments: { nodes: [{ author: { login: "bob" }, body: "fix this" }] } }]);
    const args = fake.calls().at(-1)!.args;
    expect(args.slice(0, 2)).toEqual(["api", "graphql"]);
    expect(args).toContain("owner=you");
    expect(args[args.indexOf("number=4") - 1]).toBe("-F");
    expect(args[args.indexOf("owner=you") - 1]).toBe("-f");
  });

  test("a GraphQL error throws with gh's message", () => {
    const gh = makeGh(fake.env);
    expect(() => gh.graphql("mutation($threadId: ID!) { resolveReviewThread(input: { threadId: $threadId }) { thread { id } } }", { threadId: "PRRT_none" })).toThrow(
      /gh api graphql failed \(1\): gh: Could not resolve to a node/,
    );
  });

  test("a non-zero exit throws GhError with stderr and the subcommand, not the arguments", () => {
    const gh = makeGh(fake.env);
    let err: unknown;
    try {
      gh.run(["issue", "view", "99", "--repo", "you/home", "--json", "title", "--body", "SECRET BODY"]);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(GhError);
    expect((err as GhError).message).toMatch(/^gh issue view failed \(1\): GraphQL: Could not resolve to an issue/);
    expect((err as GhError).message).not.toContain("SECRET");
  });

  test("tokens in gh's stderr are masked", () => {
    fake.update((s) => s.failures.push({ match: "api user", stderr: "HTTP 401: Bad credentials (token ghp_abcdefghijklmnopqrstuvwxyz0123)" }));
    expect(() => makeGh(fake.env).run(["api", "user"])).toThrow("HTTP 401: Bad credentials (token <token>)");
    expect(maskTokens("github_pat_11ABCDEFG0123456789_abcdef")).toBe("<token>");
  });

  test("a missing binary says how to fix it", () => {
    expect(() => makeGh({ FLAIWHEEL_GH: `${fake.dir}/nope` }).run(["api", "user"])).toThrow(/not found \(install the GitHub CLI or set FLAIWHEEL_GH\)/);
  });

  test("gh gets the env it is given (its auth), with prompts off", () => {
    const printEnv = `${fake.dir}/print-env`;
    writeFileSync(printEnv, `#!/bin/sh\necho "$GH_TOKEN $GH_PROMPT_DISABLED"\n`, { mode: 0o755 });
    expect(makeGh({ FLAIWHEEL_GH: printEnv, GH_TOKEN: "t0", PATH: process.env.PATH }).run([]).trim()).toBe("t0 1");
  });

  test("the fake refuses another repo and an unknown subcommand", () => {
    const gh = makeGh(fake.env);
    expect(() => gh.run(["issue", "list", "--repo", "other/repo"])).toThrow(/Could not resolve to a Repository/);
    expect(() => gh.run(["release", "list"])).toThrow(/fake gh: no handler for "release list"/);
    expect(gh.json<{ login: string }>(["api", "user"])).toEqual({ login: "you" });
  });
});

describe("init --github", () => {
  function home(): string {
    const dir = join(fake.dir, "home");
    mkdirSync(dir);
    git(["init", "-q", "-b", "main"], { cwd: dir });
    return dir;
  }

  test("writes the github tracker and forge, the owner gh's login; the file loads", () => {
    const dir = home();
    fake.update((s) => (s.user = "octocat"));
    const r = init({ ...fake.env, USER: "someone-else", GIT_CONFIG_GLOBAL: "/dev/null" }, dir, { github: "octo-org/home" });
    expect(r.code).toBe(0);
    expect(r.out).toEqual(["wrote .flaiwheel/repo.yaml (owner octocat, tracker and forge github octo-org/home, executors default: claude)", "made .flaiwheel/policies/"]);
    expect(readFileSync(join(dir, ".flaiwheel/repo.yaml"), "utf8")).toBe(repoYaml("octocat", "octo-org/home"));
    expect(loadRepo(dir).repo).toMatchObject({
      owner: "octocat",
      remote: "origin",
      tracker: { kind: "github", repo: "octo-org/home" },
      forge: { kind: "github", repo: "octo-org/home" },
    });
    expect(fake.calls().map((c) => c.args)).toEqual([["api", "user"]]);
  });

  test("a malformed repo is a usage error; no gh login fails; both write nothing", () => {
    const dir = home();
    expect(init({ ...fake.env }, dir, { github: "home" })).toMatchObject({ code: 2 });
    fake.update((s) => s.failures.push({ match: "api user", stderr: "To get started with GitHub CLI, please run:  gh auth login" }));
    const r = init({ ...fake.env }, dir, { github: "you/home" });
    expect(r.code).toBe(1);
    expect(r.err ?? r.out).toEqual([expect.stringContaining("init: no GitHub login (run `gh auth login`): gh api user failed (1): To get started")]);
    expect(() => readFileSync(join(dir, ".flaiwheel/repo.yaml"))).toThrow();
  });
});

describe("world on a github home", () => {
  test("every world command is refused before touching the forge or the remote", () => {
    const touch = () => {
      throw new Error("touched");
    };
    const ctx = {
      config: RepoFile.parse({ owner: "you", tracker: { kind: "github", repo: "you/home" }, forge: { kind: "github", repo: "you/home" } }),
      forge: { merge: touch, comment: touch, resolve: touch },
      remote: { commitOnBase: touch },
    } as unknown as RepoContext;
    for (const args of [["merge", "1"], ["comment", "1", "hi"], ["resolve", "1", "PRRT_x"], ["ci", "1", "e2e", "failed"], ["push-base", "a", "b"], []]) {
      const r = worldCommand(ctx, args);
      expect(r.code).toBe(3);
      expect([...r.out, ...(r.err ?? [])]).toEqual([WORLD_ON_GITHUB]);
    }
    expect(WORLD_ON_GITHUB).toBe("refused: world commands are for the local forge; on GitHub the world is GitHub");
  });
});

describe("the runtime's env reaches gh", () => {
  test("openRuntime builds the github tracker and forge with its env's FLAIWHEEL_GH, not this process's", () => {
    const dir = join(fake.dir, "home");
    mkdirSync(join(dir, ".flaiwheel"), { recursive: true });
    git(["init", "-q", "-b", "main"], { cwd: dir });
    writeFileSync(join(dir, ".flaiwheel/repo.yaml"), repoYaml("you", "you/home"));
    const rt = openRuntime({ FLAIWHEEL_REPO: dir, FLAIWHEEL_STATE: join(fake.dir, "state"), ...fake.env }, dir);
    expect(process.env.FLAIWHEEL_GH).not.toBe(fake.bin);
    expect((rt.tracker as GithubTracker).gh.bin).toBe(fake.bin);
    expect((rt.forge as GithubForge).gh.bin).toBe(fake.bin);
    expect(rt.tracker.list().map((r) => (r.ok ? r.issue.number : 0))).toEqual([1]);
  });
});
