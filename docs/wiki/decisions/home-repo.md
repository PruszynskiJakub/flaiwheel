# The home repo: flaiwheel across a home and its client repos

Status: decided 2026-12-06 by the owner, in a grilling (H1 to H18); amended 2026-12-07 by [goals-not-capabilities.md](goals-not-capabilities.md) where they conflict (newest wins), and on 2026-12-07 in its round 2: v1 changes the home only, and the rulings for stories that change client repos are grouped below as the starting point of one future ADR. [SPEC.md](../../SPEC.md) amended 2026-12-07. **Not built on main.**

## Context

v1 works in one repo with its config committed in it. The work flaiwheel is meant to take over looks like `~/Projects/softnet`: a **home** repo holds our layer (standards, ADRs, skills, specs, learnings), and the client's repos are separate clones on the client's forge, sitting inside the home folder and gitignored by it; some are read-only references. A story is an issue on the home and may change several repos. Today a person runs each step (`/pc-triage`, `/pc-refine`, `/pc-implement`, `/pc-push`), a script cuts worktrees in each client repo, and the wall ("client commits never mention the home") is a sentence in skill text. flaiwheel's job is to take over both the scheduling and the wall, with one model that covers a single repo and a home with client repos.

## Decision

### In v1

| Call | Ruling |
|---|---|
| **H1** one model | `flaiwheel init` runs in a **home**. The home is always a repo stories may change; nested client repos are optional. No nested repos is v1 as it stands. No separate in-product mode (rejected: two modes, two code paths, two golden suites for one idea with an empty list). |
| **H2** clones | **The owner clones.** A nested repo is declared by path; flaiwheel checks it is a git repo with the declared remote and base, and that it excludes flaiwheel's files, and refuses to tick otherwise. flaiwheel learns no forge's auth to clone. |
| **H3** where | Nested repos live **inside the home root** and must be gitignored by it (`policy check` refuses otherwise). |
| **H4** state | **Outside every repo**, per home: `~/.local/state/flaiwheel/<home-id>/` (journals, worktrees, copies, runs, logs). Never committed, never in the home folder. |
| **H8** per repo | **One tracker per home**; forge, remote, base, checks, `access: read \| write` and `visibility` per repo. *Round 2: `access` defaults to `read`; `write` is refused at load in v1 (SPEC §3.1), reserved for the later ADR.* |
| **H9** the wall | **Derived** for `private` repos (nested repos default `private`, the home `open`): the home's name and remote URL, the tracker URL and story-key forms, flaiwheel's paths, AI attribution trailers, plus listed terms. Scans commit messages as well as the diff, PR title, body and comments. |
| **H12** read repos | Reach runs only as **read-only copies** with no remote, at their base. No run gets a path into the owner's clones, write repos included. For read goals Q4 settles it (they run in copies); for `commits: true` goals see Later. |
| **H13** init | Writes config only: `repo.yaml` (repos, tracker, executors), the home's `.gitignore` lines, an empty policies folder. Built-ins stay in flaiwheel and are customised by `extends`, overlays and skills the repo hints by name. *Amended by Q6, Q14: no crew file, no skill folder.* |
| **H15** what a client sees (v1 part) | A `private` repo's PR body is `pr.md` alone, no footer. (v1's branch is `story/<subject>`.) The client part is under Later. |
| **H17** words | **home** (the repo `init` ran in), **repo** (any declared repo, the home included; no "member"), **state** (v1's "home" folder, renamed; `FLAIWHEEL_STATE`). |
| **H18** executors | Set **at home level only**, as `executors:` in the home's `repo.yaml` (Q6). No per-machine override: it is where a person would quietly swap in an unapproved model. The reviewed file is the client's model allowlist. |

The config folder is **`.flaiwheel/`** (round 2, 2026-12-07; `.agents/` is no longer open).

### Later: stories that change client repos (one future ADR)

Not in v1 (round 2, 2026-12-07): in v1 every story changes the home only, and nested repos are read-only copies at their base for every run. These rulings are where that ADR starts; it designs them together, with a kernel change (versions per repo) that is a grammar change.

| Call | Ruling |
|---|---|
| **H5** which repos | **The spec decides**, through a typed `repos:` field in its front matter, approved with the spec's hash. No label fallback. An undeclared or read-only name is refused. The spec goal's run gets read-only copies of every declared repo. *v1 has no `repos:` front matter: `spec.md` is plain text (round 2).* |
| **H6** home only | No spec, or `repos: [home]`, means the home only. A policy that must reach a client repo has a `spec` goal. |
| **H7** the spec | Committed in the home on the story's home branch; the home PR is where it is accepted. A story that changes the home adds its code to the same PR. Who commits it is not ruled (under Q5, a `spec` goal with `commits: true`). Specs would go in `.flaiwheel/specs/<N>-<slug>/`. |
| **H10** one graph | Policies unchanged; **per-repo products**: `code` is a map `{ <repo>: diff+tree }`, one `code` run sees every worktree, `tests` runs each repo's checks and holds when all pass, one `review` run reads every diff, `pr` crosses once per repo (keys `<subject>/pr/<repo>/<n>`), staleness per repo. **A grammar change.** Rejected: goals expanded per repo (`code@cezar`). |
| **H11** landing | **No landing order.** Each repo's PR opens, is marked ready and is observed on its own; `merged` holds when all have merged. People choose the order. |
| **H12** for `commits: true` goals | Whether a `commits: true` run in the home's worktree may reach the nested clones through the home's path (H3 puts them inside it). If not, runs need another way to find the config, and `repo.md` stops naming the home's checkout. |
| **H14** story folder | A `commits: true` run works in `state/worktrees/<subject>/{home,<repo>,…}`, all on one branch. *Its "no repo's `CLAUDE.md` loads automatically" is superseded by Q14: runs load repo config natively.* Depends on H10. |
| **H15** what a client sees (client part) | Branch `<N>-<slug>` in every repo. The home PR carries the footer and links each client PR; the home issue gets one comment linking every PR. Open: where the slug comes from (the issue title or the spec); one `pr.md` per repo or one shared. |
| **H16** spec approval | `spec-approved` stays `approve: owner`. The target is an observation of the home PR's approval at the spec's hash, once a GitHub forge adapter exists. Open: which sensor, and how a push that dismisses approvals reads. Depends on H7. |

### The shape

```yaml
# repo.yaml in the home (sketch; `access: write` waits for the later ADR)
owner: you
tracker: { kind: github, repo: acme/home }
repos:
  cezar:       { path: ./cezar, forge: gitlab, base: main, access: write, checks: { … } }
  drukbanknet: { path: ./drukbanknet, access: read }
executors: { opus: { harness: claude, model: opus }, default: opus }
```

```text
home/                    the home (a repo; its own forge)
  .flaiwheel/repo.yaml   tracker, repos, executors, checks
  .flaiwheel/policies/   optional
  cezar/  drukbanknet/   the owner's clones, gitignored by the home
~/.local/state/flaiwheel/<home-id>/   journals, runs, worktrees/<subject>/{home,cezar}/
```

## What `experiment/capability-axes` proved

Built without a kernel change (worktree `../flaiwheel-capability-axes`, its NOTES.md "Track home"): declared nested repos with disk checks that refuse the tick (H2, H3, H8), state per home with `FLAIWHEEL_STATE` (H4, H17), base-only read-only snapshots holding none of the owner's refs (H5, H12), the `repos` spec check (H5, H6), `derivedWall` and a private PR body with no footer (H9, H15). All 17 goldens match in a nested-repos mode. It also showed H12 can't hold while every run gets the home's path, and that H9's home-derived terms refuse ordinary changes on the home's own PR.

## Consequences

- `FLAIWHEEL_HOME` becomes `FLAIWHEEL_STATE`; the brief's "no edits to flaiwheel's home" rule and every brief snapshot change.
- `repo.yaml` gains `repos:`, `visibility` and `executors:`; the tick may refuse to start; `policy check` reports the disk.
- Later (the future ADR): committing the spec (H7) means the spec goal commits to the home branch, and every story opens a home PR before any client code exists; per-repo products (H10) change the kernel's version comparison: versions become maps keyed by repo.

## Open

- **H9 on the home's own PR:** leave the home-derived terms out when the private repo is the home?
- **Adapters:** GitHub and GitLab tracker and forge adapters (v1 has `local` only) before a softnet story can run.
- Everything about stories that change client repos is under Later, for its one ADR.
