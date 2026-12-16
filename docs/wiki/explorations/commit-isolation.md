# The code run and the shared `.git`

Status: proposed, not built. Written in [GLOSSARY.md](../../../GLOSSARY.md)'s words, after the goal-syntax ruling of 2026-12-13 and SPEC's retirement (docs-layout, 2026-12-15). It is what is left of a conversation of 2026-12-06 about always-on policies and "profiles", after [goals-and-executors.md](../decisions/goals-and-executors.md) settled the rest. Evidence: [../../evidence/git-isolation-probe/](../../evidence/git-isolation-probe/) (`run.sh`, `out.txt`, git 2.43).

## Question

goals-and-executors moves every AI goal that doesn't make `$code` into a throwaway copy (Q4), because a git worktree shares refs, remote, config and hooks with the owner's clone. The `make: $code` run still works in the issue's worktree. The retired SPEC (§10.3) said only that the worktree "shares the home clone's remote; its guards are the deny list and the brief", and GLOSSARY's **worktree** says nothing about what it shares. What else does that run share, and does it matter?

## Short answer

- **It also shares config, hooks and refs, and that matters.** A code run can write repo config or a hook into the shared `.git`:
  - The probe shows such config running inside the observer's own `git status` and `git diff`.
  - Such a hook runs at a push from the home clone, which is where actions such as `open-pr` push from. It also runs in the owner's own git sessions.
  - The run can move other issues' `story/*` branches.
  - Nothing hostile is needed: `npm install` with husky sets `core.hooksPath` by itself.
- **The same goes for a check's command.** It runs in a `git worktree add --detach` of the home clone (`withCheckout`), so a test the run wrote can do the same.
- **Main covers one case.** It turns off hooks while creating a check's checkout (`NO_HOOKS`, `src/util/worktree.ts:71`). It doesn't cover the actions' pushes, planted config, or the check's own command.
- **The fix is Q4's own technique, applied to the code run.** Give each issue its own repository instead of a worktree: `git init`, the base fetched by sha, the branch `story/<issue>` living there. After each run, flaiwheel **fetches** the commits by sha into the home clone and never runs git inside the issue's repository again. Actions and checks work from what was fetched. In the probe, fetching from such a repository ran none of the planted config or hooks.
- **Distill's file limit can be a check.** This is always-on's open row "distill editing product code" (Q9: no narrowing knob). With `if:` out of v1, a home check over the branch's changed files is the grammar-free way. It needs one thing SPEC doesn't promise yet: the check can see the base commit.

## 1. What the probe shows

[`run.sh`](../../evidence/git-isolation-probe/run.sh) builds a home clone, a bare origin and a worktree the way `ensureWorktree` does, with flaiwheel's git env (system and global config off). An agent run in the worktree, meant to change only `docs/**`, works and then plants things. From [`out.txt`](../../evidence/git-isolation-probe/out.txt):

| # | Seen |
|---|---|
| 1 | The worktree's hooks dir and config are the home clone's (`--git-path hooks` → `repo/.git/hooks`). |
| 5 | The observer's own `git status` ran the agent's `core.fsmonitor` command. |
| 7 | The agent created `refs/heads/other` in the shared repo. Moving the checked-out `main` was refused; any other branch could be moved. |
| 8 | A push from the home clone ran a `pre-push` hook the agent planted. `-c core.hooksPath=/dev/null` on that push would stop the hook, but not 5 or 9. |
| 9 | A clean filter the agent configured ran during the observer's `git diff --name-only`. |
| 3, 4 | `--name-only` with renames on hides a rename's source; `--no-renames` shows both sides. flaiwheel's `changedPaths` (`src/util/git.ts`) and the forbid scan already pass `--no-renames`. |
| 6 | Ignored files (`node_modules/`) are invisible to `git status`. They never reach the branch: only commits do. |
| 10 | The agent worked in its **own** repository and planted `core.fsmonitor`, `uploadpack.packObjectsHook`, a clean filter and four hooks. The observer fetched its branch into another repository: nothing ran, and `diff --name-status --no-renames` listed exactly the changed files. |

These are the same facts goals-and-executors found when it refuted the design of a read-only goal in the shared worktree ("could move issue-2's branch, see `origin`, and plant a hook that ran in the owner's own clone"). Q4 fixed them for copies; the code run still has all of them.

## 2. Proposal: one repository per issue, fetched from

```text
home clone (owner's)        ← actions push from here, by sha; check checkouts are made from here
   ▲ fetch by sha, after each run (flaiwheel's git, in the home clone)
<state>/issues/<issue>/     its own repo: git init, base fetched by sha,
                            branch story/<issue>, no remote, core.hooksPath empty
   └─ the make: $code run works here, across rounds
copies                      as today (Q4): fetched from the home clone
```

1. **At the first code run:** `git init` the issue's repository, fetch the base commit by sha from the home clone, and create `story/<issue>` there. No remote, no alternates, `core.hooksPath` empty, as a copy (GLOSSARY, **copy**; `src/runtime/workspace.ts`). Unlike a copy, it is kept across runs and rounds, because the branch lives in it.
2. **After the run ends,** once `flaiwheel end` has killed the tree: flaiwheel fetches `story/<issue>` from the issue's repository into the home clone under a private ref (`refs/flaiwheel/<issue>`) and moves `story/<issue>` there. Git runs only in the home clone, so nothing the run wrote into its own `.git` is read as config. The code's versions (`$change`, `$files`, `$branch`) are taken there.
3. **Actions** (`open-pr`, `update-branch`) work from the home clone. `update-branch` merges the base in a fresh checkout and is fetched back into the issue's repository before the next run.
4. **Checks** run in a copy, not a worktree of the home clone. Their command is the home's, but it runs code the run wrote (its tests).
5. **Cleanup** follows rebuild ruling R17: the issue's repository is removed when the worktree would be.

What it costs:
- one repository per open issue instead of one worktree, plus a copy per check: disk, as in goals-and-executors' open item "Copies of a large repo";
- a fetch per run.

What it does not hold, as today ([runs-skills-briefs.md](../decisions/runs-skills-briefs.md): a guard against mistakes, not a security boundary):
- writes outside the repository (`~`, `/tmp`);
- the network;
- a run that adds a remote and pushes, where only the deny list stands in its way.

The code run still runs as the user, with the user's credentials and harness configuration ([runs-skills-briefs.md](../decisions/runs-skills-briefs.md) U1).

**Alternative: detect, as norn does.** norn-next fingerprints `git config --local`, the common hooks dir and the refs before a run, compares them at its end, and refuses the run on a change (`packages/vcs-git/src/snapshot.ts`, `packages/runtime/src/detect.ts`). That is cheaper on disk. But the comparison must read the config files without letting git interpret them, or finding 5 repeats inside the check itself. And a check's command runs between the run's end and that comparison. Placement holds by construction, which is why Q4 chose it.

**Smaller step:** pass `-c core.hooksPath=/dev/null` on every git call flaiwheel makes, as `withCheckout` already does. That stops finding 8 in flaiwheel's own calls only. It doesn't stop 5, 7 or 9, the owner's own git sessions, or a check's command.

## 3. Distill's file limit as a check

Always-on's `learn-distill` may change only AGENTS.md, skills and checks; its guard table says "open: no narrowing knob exists (Q9), so it must be a check or reader on the diff". Without `if:`, a check is the way that needs no grammar:

```yaml
# .flaiwheel/repo.yaml
checks:
  distill-scope: >-
    git diff --name-only --no-renames "$FLAIWHEEL_BASE"...HEAD
    | grep -v -E '^(AGENTS\.md|\.claude/skills/|\.flaiwheel/)' && exit 1 || exit 0
```

```yaml
# learn-distill goals, after code:
  scope: { run: distill-scope, requires: [code], if-fails: code }
```

A distill that strays fails `scope` and is sent back to `code` with the log in `rework.md`, as any failed check is. What flaiwheel doesn't give yet: a base the check can name. A check gets a detached checkout of the branch head and its `TMPDIR`, nothing else (`test/integration/checks.test.ts`). The smallest addition is the base sha in the check's env (`$FLAIWHEEL_BASE`), plus the commits up to it in the checkout. Under §2 the checkout is a copy fetched by sha, so the base must be fetched into it as well, as a copy already does for a run.

Its evidence is keyed by `$files` like every check. A base move that changes the merge base without changing the tree wouldn't redo it. For a scope check that is harmless: the files the branch changes are what it judges.

## 4. Calls for the owner

1. **The code run in its own repository** (§2), or detection (norn's way), or the smaller step (no hooks on flaiwheel's own git calls), or accept it and record in goals-and-executors that the worktree shares config, hooks and refs, not only the remote.
2. **Checks in a copy,** not a worktree of the home clone (§2 step 4).
3. **Distill's limit as a home check** (§3), with the base sha in a check's env, or leave it to the review.

## History

The first version of this file (`run-profiles.md`, 2026-12-06) proposed "profiles" (write paths, output, executor, skill) in place of the four capabilities, and compared norn's roles and grants. goals-and-executors settled the same ground: `by:` names an executor (Q6); a goal hands back code, findings or files (Q8); placement follows from making `$code` (Q5); a goal that doesn't commit runs in a copy (Q4); the spec is a delivered file (T2).

Points from that version not in the ADR:
- norn's roles come only from a pack, never from a repo's config (`docs/limitations.md:33` in norn-next).
- Of norn's grants, only the three code levels are held; `exec:*`, `out:*` and `tracker:*` are the brief's word (`limitations.md:34`).
- A norn spec approval is bound to the gate's visit, not to the spec's content.

The second version proposed the limit as `approve` with `if: not only-paths(...)`; the goal-syntax ruling took `if:` out of v1. Both are in git history.
