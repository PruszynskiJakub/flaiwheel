# The home repo: flaiwheel across a home and its client repos

Status: owner rulings taken (NOTES.md, "Rulings (2026-12-06, the home repo)"); not built. SPEC is unchanged. Per-repo products (§5 below) change the kernel's version comparison, so they need an ADR before code. This page gives the reasons; NOTES.md has the rulings as one bullet each.

## Question

flaiwheel v1 works in one repo with its config committed in that repo. The work it is meant to take over doesn't look like that. In `~/Projects/softnet` a **home repo** holds our layer: standards, ADRs, skills, specs and learnings. The client's repos (`cezar`, `eurobanknet-api`) are separate clones on the client's GitLab, sitting inside the home folder and gitignored by it. Two more (`drukbanknet`, `manager`) are read-only references. A story is a GitHub issue on the home, and it may change several repos. How should flaiwheel be set up and configured so that one model covers both a single repo and a home with client repos?

## Short answer

- `flaiwheel init` runs in a **home**. The home is always a **repo** that stories may change; client repos are optional extra repos declared in its config. A home with no nested repos is v1 as it stands.
- The **spec** decides which repos a story touches, and it is committed in the home and accepted there.
- One goal graph serves any number of repos, through **per-repo products**: one builder run sees every worktree, and one PR is opened per repo.
- Runtime **state** lives outside every repo. Client repos sit behind a **wall** that flaiwheel derives from the home's config.
- The words are **home**, **repo** and **state**.

## 1. What softnet does by hand

| Step | softnet today | What it costs |
|---|---|---|
| intake | `/pc-triage N` | a person starts it |
| spec | `/pc-refine` → `/pc-clarify` (repeated) → `/pc-plan`; the spec in `.agents/specs/<N>-<slug>/`; the team approves the home PR | a person runs each step and keeps track of where the story stands |
| distribute | `/pc-distribute N` → `story.sh` cuts `<N>-<slug>` worktrees in each client repo and copies the spec in (local only) | a script that must know every repo |
| build | `/pc-implement N`: per repo, tdd → code-review → commit, reading each repo's `CLAUDE.md` as files | one long session; rework after review comments is restarted by hand |
| deliver | `/pc-push`, `glab mr create --draft --reviewer …`, `/pc-pr`, a comment on the home issue | MR scripts and reviewer lists in skill text |
| wall | "client commits never mention softnet-home" in skill text; `.agents/` added to each clone's `info/exclude` by `just setup` | a rule nothing checks at the moment of pushing |

The person is the scheduler, and the wall is a sentence. flaiwheel's job is to take both over. That was also the flywheel PRD's pilot goal (`~/Projects/flywheel-proto-private-home/PRD.md` §2.3): "make the pilot's hand-built flow unnecessary".

## 2. The home is always a repo

**Ruled:** one model. The home is a repo stories may change, and nested repos are optional. **Rejected:** two modes, one with flaiwheel inside a product repo and one with a home that is never changed by stories.

Softnet already treats the home as a repo stories change. A spec's Repos can be just `home` ("home-only stories": prototypes, `parity/`, docs, skills; commit `ad3a672` in softnet). Two modes would mean two code paths and two golden suites for one idea with an empty list.

## 3. Layout and state

```
softnet/                          the home (a repo; its own forge, e.g. GitHub)
  <config>/repo.yaml              tracker, repos, checks per repo
  <config>/crew.yaml              models, harness, runner: home level only
  <config>/policies/ team.yaml skills/  optional, as in v1
  <config>/specs/<N>-<slug>/      committed specs (accepted in the home PR)
  cezar/  eurobanknet-api/        nested write repos: the owner's clones, gitignored by the home
  drukbanknet/  manager/          nested read repos

~/.local/state/flaiwheel/<home-id>/      state (v1's "home", renamed)
  journals/  runs/  logs/
  worktrees/<subject>/{home,cezar,eurobanknet-api}/   one story folder, one branch <N>-<slug>
  snapshots/<run>/<repo>/                             read-only, no remote
```

`<config>` is still open: `.flaiwheel/` (SPEC §3) or `.agents/` (Ruling 2026-12-05, skills).

- **The owner clones the repos** (ruling 2). Cloning softnet's repos needs `glab`, a VPN, GitLab paths and cache warming. That is client-specific setup the home's Justfile already does well, and flaiwheel shouldn't learn every forge's auth to clone. The wall check stays flaiwheel's, though: it refuses to tick when a nested repo doesn't exclude flaiwheel's paths, because a leak is flaiwheel's failure.
- **Nested repos live inside the home root and are gitignored there** (ruling 3), as softnet's are.
- **State is outside every repo** (ruling 4). Committing journals means a commit every tick, merge conflicts, and issue text and transcripts in history. Keeping them in the home folder puts them in reach of every run that reads the home, and one bad `.gitignore` line commits them. Outside, the home stays pure config and knowledge, which is what a reviewed PR should change.

## 4. Which repos a story touches

- **The spec decides** (ruling 5). Its frontmatter has `repos: [cezar, eurobanknet-api]`, read as a typed field, never from prose.
  - `spec-approved` is bound to the spec's hash, so it approves the list too, and a writer rework that adds a repo needs approving again.
  - A name that isn't declared, or is declared `access: read`, is refused.
  - The writer gets a read-only snapshot of every declared repo, because deciding which repos change means reading them.
- **No spec, or `repos: [home]`, means the home only** (ruling 6). Labels as a fallback were rejected, to keep one source. So were repos fixed by the policy: a policy shouldn't know a story's repos.
- **The spec is committed in the home** (ruling 7), as softnet commits it. Specs become reviewed knowledge in git, and a home-only story's spec and code arrive in one home PR. Until a GitHub adapter exists, `spec-approved` stays `approve: owner` (ruling 16): the owner reads the home PR's reviews and approves. The target is an `observe` of the PR's approval at the spec's hash.

Committing the spec costs two things. A writer must commit to the home branch, so it no longer changes "its files in the subject folder only" (SPEC §10.1). And every story opens a home PR before any client code exists.

## 5. One graph, per-repo products

**Ruled (10):** policies are unchanged, and the products become per-repo. **Rejected:** expanding goals per repo (`code@cezar`, `pr@cezar`, …), which is close to the fan-out experiment's slices.

| Goal | With several repos |
|---|---|
| `code` | `{ cezar: diff+tree, eurobanknet-api: diff+tree }`; one builder run in the story folder |
| `tests` | each repo's checks, in a fresh checkout of that repo's head; holds when all pass |
| `review` | one judge over every diff, so the contract between repos is reviewed (softnet's `pc-implement` step 3) |
| `description` | one `pr.md`? Or one per repo? Not yet ruled; one per repo is likely, since each client PR is read on its own |
| `pr` | crosses once per repo, keys `<subject>/pr/<repo>/<n>` |
| `merged` | holds when every repo's PR has merged (ruling 11: no landing order) |

Why not separate runs: in softnet a story is built in one session because the repos share a contract, and a builder per repo would see half the change. Keeping goal names fixed also keeps `pr-delivery`'s names the public API overlays hook into.

What it costs: a version becomes a map keyed by repo, and staleness is computed per repo. A rework in cezar makes cezar's evidence stale and leaves eurobanknet-api's alone. That is a change in `src/kernel/`, a grammar change under AGENTS.md, and it needs an ADR.

**No landing order** (ruling 11). flaiwheel never merges. An order it could enforce only through `mark-ready` would slow the story without guaranteeing anything, because a reviewer can still merge in the wrong order. If an order turns out to matter, a `lands:` spec field can be added later. The flywheel PRD's STORY-7 (no build on the second repo until the first MR's pipeline passes) breaks the one-builder-run model.

## 6. Runs across repos

- **Story folder** (ruling 14). The builder starts in `state/worktrees/<subject>/`, with one worktree per repo. No repo's `CLAUDE.md` loads automatically, which would favour whichever repo came first. `repo.md` (SPEC §10.2) lists each repo's orientation docs, to be read as files. Softnet already works this way (`pc-implement` step 2.1).
- **Read repos are snapshots only** (ruling 12). The builder runs in `bypass` mode, so deny rules are its only fence, and whether they hold under `--dangerously-skip-permissions` is unconfirmed (SPEC §10.3). A snapshot with no remote and read-only files holds even when a rule doesn't. No run gets a path into any of the owner's clones; `pc-implement` already insists on that ("never in the main clones").

## 7. The wall

**Ruled (9):** a per-repo `visibility: private | open`. Nested repos are `private` by default, and the home is `open`. A `private` repo's wall is **derived** from the home, plus any listed terms:

- the home's name and remote URL;
- the tracker's URL and its story-key forms (`softnet-home#42`);
- flaiwheel's paths (the config folder, `.agents/`);
- AI attribution trailers (`Co-Authored-By: Claude`).

It scans **commit messages** as well as the diff, the PR title, body and comments. v1's wall is a hand-written term list on `open-pr` that sees no commits. Softnet's rule is about commits, and a hand list goes stale when the home is renamed or gets a new tracker.

**What a client repo sees** (ruling 15). The branch is `<N>-<slug>`, the same in every repo: softnet already pushes such branches, and a bare number tells nothing. A `private` repo's PR body is `pr.md` alone, with no `Closes #N` or subject line. The home PR carries the footer and links to each client PR, and the home issue gets one comment linking them all, as `pc-implement` step 5 does by hand.

## 8. Config

```yaml
# <config>/repo.yaml in the home (sketch)
owner: you
tracker: { kind: github, repo: pragmaticcoders/softnet-home }
repos:
  home:            { forge: github, base: main, checks: { … } }
  cezar:           { path: ./cezar, forge: gitlab, base: main, access: write, checks: { … } }
  eurobanknet-api: { path: ./eurobanknet-api, forge: gitlab, base: main, access: write }
  drukbanknet:     { path: ./drukbanknet, access: read }
```

- **One tracker per home; forge, remote, base, checks, `access`, `visibility` per repo** (ruling 8). A story is keyed by one issue. Several trackers would mean several subject-id spaces and doubled intake. Forges really do differ per repo, and the wall applies per forge.
- **`init` writes config only** (ruling 13). Copied built-ins fork on the first upgrade, and you can no longer tell your lines from an old flaiwheel's. `init` asks for nested repos and checks each path is gitignored.
- **Crew at home level only** (ruling 18). Models, harnesses and runners are set in the home's crew file, reviewed through home PRs, and that file is the client's model allowlist. v1's per-machine override is dropped, because it is where a person would quietly swap in an unapproved model.

## 9. Words

| Word | Means |
|---|---|
| **home** | the repo `flaiwheel init` ran in; always a repo stories may change |
| **repo** | any repo declared under `repos:`, the home included. A client repo is a repo that isn't the home. "Member" (flywheel PRD) is not used. |
| **state** | the local folder of journals, worktrees, snapshots and runs: v1's "home", renamed, `FLAIWHEEL_STATE` |

## 10. What it takes

| Change | Where | Kind |
|---|---|---|
| rename home → state | SPEC §2, §10.2 (Rules), §13; `FLAIWHEEL_HOME`; brief snapshots | mechanical |
| `repos:` in repo.yaml; per-repo forge, checks, access, visibility | SPEC §3, `src/schema/files.ts`, `src/config/read.ts` | schema |
| spec's `repos:` field, approved with the spec | writer's end check, loader | vocabulary |
| per-repo products and staleness | `src/kernel/` | **grammar: ADR** |
| story folder, per-repo worktrees and snapshots | `src/runtime/launch.ts`, runners | runtime |
| derived wall, commit scan | `open-pr` door | vocabulary |
| `private` PR body without footer; home PR and issue links | `open-pr`, a home-side door | vocabulary |
| writer commits the spec on the home branch; home PR | writer capability, a door | capability (SPEC §10.1) |
| drop `~/.config/flaiwheel/crew.yaml` | SPEC §3, `readLoadInput` | removal |
| GitHub and GitLab tracker and forge adapters | `src/adapters/` | new adapters |

## Open

- **The config folder:** is it `.flaiwheel/` or `.agents/`? (Ruling 2026-12-05, skills, conflicts with SPEC §3.)
- **The slug:** does `<N>-<slug>`'s slug come from the issue title or the spec?
- **The PR body:** one `pr.md` per repo, or one shared?
- **Who writes the home's spec commit:** the writer, through a new grant, or a door that commits `spec.md` after the writer's run.
- **`spec-approved` as an observation:** which sensor, and how a push that dismisses GitHub approvals reads.
