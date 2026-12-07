# The committing run and the shared `.git`

Status: proposed, not built. Written in the words of [goals-and-executors.md](../decisions/goals-and-executors.md). It is what is left of a conversation of 2026-12-06 about always-on policies and "profiles", after that ADR settled the rest. Evidence: [../../evidence/git-isolation-probe/](../../evidence/git-isolation-probe/) (`run.sh`, `out.txt`, git 2.43).

## Question

The ADR moves every AI goal that doesn't commit into a throwaway copy (Q4), because a git worktree shares refs, remote, config and hooks with the owner's clone. The `commits: true` run still works in the issue's worktree. SPEC §10.3 says only that the worktree "shares the home clone's remote; its doors are the deny list and the brief." What else does a committing run share, and does it matter?

## Short answer

- **It shares config and hooks too, and that does matter.** A committing run can write repo config or a hook into the shared `.git`. The probe shows such config running inside the observer's own `git status` and `git diff`, and such a hook running at a push from the main clone, which is where the `open-pr` door pushes from. It runs in the owner's own git sessions too. It can also move other issues' `story/*` branches. Nothing hostile is needed: `npm install` with husky sets `core.hooksPath` by itself.
- **The fix is Q4's own technique, applied to the committing run.** Give each issue its own repository instead of a worktree: `git init`, the base fetched by sha, the branch `story/<issue>` living there. After each run, flaiwheel **fetches** the commits by sha into the home's clone and never runs git inside the issue's repository again. Doors push from the home's clone. In the probe, fetching from such a repository ran none of the planted config or hooks.
- **The same fetch is where a path limit on commits could live** (always-on's "distill editing product code", left open under Q9). It needs no new grammar: an `approve` goal with `if: not only-paths(...)` puts any wider change in front of the owner.

## 1. What the probe shows

[`run.sh`](../../evidence/git-isolation-probe/run.sh) builds a home clone, a bare origin and a worktree the way main's `ensureWorktree` does, with flaiwheel's git env (system and global config off). An agent run in the worktree, meant to change only `docs/**`, works and then plants things. From [`out.txt`](../../evidence/git-isolation-probe/out.txt):

| # | Seen |
|---|---|
| 1 | The worktree's hooks dir and config are the home clone's (`--git-path hooks` → `repo/.git/hooks`). |
| 5 | The observer's own `git status` ran the agent's `core.fsmonitor` command. |
| 7 | The agent created `refs/heads/other` in the shared repo. Moving the checked-out `main` was refused; any other branch could be moved. |
| 8 | A push from the home clone ran a `pre-push` hook the agent planted. |
| 9 | A clean filter the agent configured ran during the observer's `git diff --name-only`. |
| 3, 4 | `--name-only` with renames on hides a rename's source; `--no-renames` shows both sides. Main's `changedPaths` (`src/util/git.ts:106`) and the forbid scan already pass `--no-renames`, so `paths`/`only-paths` are not fooled. |
| 6 | Ignored files (`node_modules/`) are invisible to `git status`. They never reach the branch: only commits do. |
| 10 | The agent worked in its **own** repository and planted `core.fsmonitor`, `uploadpack.packObjectsHook`, a clean filter and four hooks. The observer fetched its branch into another repository: nothing ran, and `diff --name-status --no-renames` listed exactly the changed files. |

These are the same facts the ADR's refuted design found for a reading-only goal ("could move issue-2's branch, see `origin`, and plant a hook that ran in the owner's own clone"). Q4 fixed them for copies; the committing run still has all of them.

## 2. Proposal: one repository per issue, fetched from

```text
home clone (owner's)        ← doors push from here, by sha
   ▲ fetch by sha, after each run (flaiwheel's git, in the home clone)
<state>/issues/<issue>/     its own repo: git init, base fetched by sha,
                            branch story/<issue>, no remote, core.hooksPath empty
   └─ the commits: true run works here, across rounds
copies                      as today (Q4): fetched from the home clone
```

1. **At the first committing run:** `git init` the issue's repository, fetch the base commit by sha from the home clone, and create `story/<issue>` there. No remote, no alternates, `core.hooksPath` empty, as a copy (SPEC §10.1). Unlike a copy it is kept across runs and rounds, because the branch lives in it.
2. **After the run ends,** once `flaiwheel end` has killed the tree: flaiwheel fetches `story/<issue>` from the issue's repository into the home clone under a private ref (`refs/flaiwheel/<issue>`) and moves `story/<issue>` there. Git runs only in the home clone; nothing the run wrote into its own `.git` is read as config. The branch's diff, tree and head (SPEC §5) are taken there.
3. **Doors** (`open-pr`, `update-branch`) work from the home clone. `update-branch` merges the base in a fresh checkout and is fetched back into the issue's repository before the next run.
4. **Copies** for reading goals keep fetching from the home clone, so they see exactly what the doors push.

What it costs:
- one repository per open issue instead of one worktree: disk, as in the ADR's open item "Copies of a large repo";
- a fetch per run;
- the issue's repository can't use the owner's local config (`user.name`, signing). That is already true: flaiwheel's git env drops global config.

What it does not hold, as today (SPEC §10.4): writes outside the repository (`~`, `/tmp`); the network; a run that adds a remote and pushes, where only the deny list stands in its way. The committing run still runs as the user with the user's credentials (§10.3, "AI steps run as the user").

**Alternative: detect, as norn does.** norn-next fingerprints `git config --local`, the common hooks dir and the refs before a run, compares them at its end, and refuses the run on a change (`packages/vcs-git/src/snapshot.ts`, `packages/runtime/src/detect.ts`). That is cheaper on disk. But the comparison must read the config files without letting git interpret them, or finding 5 repeats inside the check itself. A run can also plant config that only takes effect later, between ticks, before the check reads it. Placement holds by construction, which is why Q4 chose it.

## 3. A path limit on commits, with the grammar as it is

Always-on's `learn-distill` may change only AGENTS.md, skills and checks; its guard table says "open: no narrowing knob exists (Q9)". `only-paths` already exists as an `if` condition, pure over the journal, fed by `changedPaths` with `--no-renames`. So:

```yaml
goals:
  code:   { by: coder, commits: true, skills: [distill] }
  scope:  { approve: owner, on: code, if: not only-paths(AGENTS.md, .claude/skills/**, .flaiwheel/**) }
  # pr-delivery's tail follows; pr needs scope
```

A distill that stays inside its paths never asks. One that strays waits for the owner, as SPEC's own `migration-approved` example does for `paths(migrations/**)`. It is a person's decision, not a refusal, which fits Q9's single tool policy. The paths come from the branch's diff in the home clone, so under §2 they are computed where the run can't reach.

## 4. Calls for the owner

1. **The committing run in its own repository** (§2), or detection (norn's way), or accept and say in SPEC §10.3 that the worktree shares config and hooks, not only the remote.
2. **Distill's narrowing as an owner approval** (§3), or a refusal (a new check-like entry), or leave it to the review.

## History

The first version of this file (`run-profiles.md`, 2026-12-06) proposed "profiles" (write paths, output, executor, skill) in place of the four capabilities, and compared norn's roles and grants. goals-and-executors settled the same ground: `by:` names an executor (Q6); a goal delivers `commits`, `findings` or `files` (Q8); placement follows from `commits: true` (Q5); reading-only runs in a copy (Q4); the spec is a delivered file (T2). Points from that version not in the ADR:
- norn's roles come only from a pack, never from a repo's config (`docs/limitations.md:33` in norn-next).
- Of norn's grants, only the three code levels are held; `exec:*`, `out:*` and `tracker:*` are the brief's word (`limitations.md:34`).
- A norn spec approval is bound to the gate's visit, not to the spec's content.

It is in git history.
