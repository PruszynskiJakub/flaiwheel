# Run profiles: what a run may do, who runs it, and how it is held

Status: exploring, not built, not in v1. Nothing here is decided. It came out of a conversation about [always-on-policies.md](always-on-policies.md) (2026-12-06): learning needs a read-only run that records *lessons*, and the four fixed capabilities have no such thing. The question grew into whether capabilities should be fixed at all.

Sources:
- flaiwheel at 964456d (code read in full for every consumer of `CapabilityModule`).
- norn-next (`github.com/PruszynskiJakub/norn-next`, shallow clone of its default branch, read only). Only technique is taken from it, never names.
- A git probe run for this doc: [../../evidence/git-isolation-probe/](../../evidence/git-isolation-probe/) (`run.sh`, `out.txt`, git 2.43).

## Question

Can "who does a step" be configuration instead of code? The proposal on the table:

- **profile** = write paths + output + executor + skill, declared in config;
- **executor** = harness + model + runner (the process host: headless now, attended later);
- the workspace (snapshot or worktree) follows from the write paths;
- enforcement is a git diff check after the run, not a list of tools.

Under it, `analyst` would be one config line: `{ write: [], output: lessons, executor: fast, skill: learn }`.

## Short answer

- **Mostly yes.** Today a capability bundles four different things: grants, a workspace, an output contract and brief text. Only the **output contract** has to be code. Grants become write paths, the workspace follows from the output and the paths, and the text follows from the output.
- **Outputs are the closed core.** There would be five: `commits`, `text`, `findings`, `outcome`, and later `lessons`. Each one is a journal entry kind, a set of agent commands, an evidence rule and a view of `on:`. The kernel has to interpret each of them deterministically, so each needs code and a SPEC line.
- **The git-diff check works, but not where flaiwheel runs git today.** A builder's `git worktree` shares `.git` (config and hooks) with the repo. The probe shows an agent can plant config that runs inside the observer's own `git status` and `git diff`, and a hook that runs at the door's push (§5). The check is sound only if the builder works in **its own clone** and flaiwheel judges the commits it **fetches** into a clean repo. That holds for flaiwheel today, profiles or not: a finding, not a proposal.
- **Keep the spec in the home.** A spec in the home bound by its hash is stronger than norn's specs, which have no hash binding. The `text` output says where it goes.
- **norn does not do what we assumed.** Its roles can't be declared in a repo's config, only in a pack (code). Of its grants, only the three code levels are held; `exec:*`, `out:*` and `tracker:*` are the brief's word alone. Its useful part is the detection: a snapshot at launch, a check at `done`, and a re-check after killing the run.

## 1. What a capability is in flaiwheel today

`CapabilityModule` (`src/vocab/types.ts:56-108`) has about 25 fields. Sorted by what they really are:

| Kind | Fields | Who reads them |
|---|---|---|
| **grants** | `toolPolicy` | `harness-claude.ts:99-158` maps it to flags; `brief.ts:103` |
| | `readOnly` | **no one** (only `test/unit/vocab.test.ts:51`) |
| **workspace** | `runner` (`worktree`, `snapshot`, `subject-folder`), `readsRepoAt` | `launch.ts:175-190` builds the cwd; `:246` keeps credentials only for `worktree`; `inputs.ts` and `brief.ts` describe it |
| **output contract** | `product`, `reads`, `evidence(run)`, `raisesFindings` | kernel `products.ts`, `step.ts:124`; loader `validate.ts:62-121`; `inputs.ts:171,250` |
| | capability-only entry kinds | `schema/entries.ts:154-158`: `finding.*` → judge, `outcome.recorded` → decider; checked on every append and every parse |
| | agent commands | `runtime/agent.ts:25`, a separate hard-coded map `{ finding: judge, resolve: judge, outcome: decider }` |
| | end checks | `capabilities/ends/index.ts:20`, keyed by ref (`writer/slice`) |
| | head at end | `runtime/ended.ts:79`: `capabilityOf(r.capability) !== "builder"`, a name test in the runtime |
| **skill choice** | `defaultSkill`, `refSkillPrefix` | `defaultSkillOf` (`judge/x` → `review-x`, others → `flaiwheel-x`) |
| **text** | `mayChange`, `endsWith`, `yourPart`, `readingOrder`, `finishLines`, `stopHow`, `ownCommands`, `checkCommand`, `*Text` | brief, why, status, summary, Stop hook |
| **dead** | `productIds`, `endsWith` | no consumer |

The kernel depends on capability identity in two places:
- `producedGoalOf` (`kernel/step.ts:92-108`) finds a run's goal by `producer.name === run.capability`, matching the ref string exactly.
- `rejectionRework` (`kernel/states.ts:144-150`) returns the ref that rework runs as.

Both treat the ref as an opaque name, so they work unchanged if a profile name stands in its place.

The crew file has gaps between SPEC and code:
- SPEC §3 says a crew line may set `runner` "only to one that gives the same guarantees". `StaffLine.runner` is parsed (`schema/files.ts:33`) and never read: the workspace always comes from the module (`launch.ts:175`).
- `Harness.guarantees` (`adapters/harness.ts:72`) is declared by both harnesses and read by no one.
- So the "a harness that can't enforce a capability refuses to staff it" rule of SPEC §10.3 has no code behind it.

**Reading:** a capability is not a grant. It is a grant (tool policy) stuck to an output (the contract), with a workspace that follows from both. The decisions so far (D3: "what a capability may change, read and produce stays in its module"; plugin-architecture: "adding a fifth is a SPEC change") protect the output and the grant together, because they were never separated.

## 2. How norn does it

From norn-next. Paths are relative to that repo.

- **Roles are named bundles of capabilities plus a purpose**: `RoleDefinition { purpose, allow, supervises? }` (`packages/plugin-api/src/role.ts:13-20`). The shipped ones are builder, reviewer, qa, investigator, writer and supervisor (`packages/pack-sdlc/src/roles.ts:7-14`).
- **Roles come only from a pack, never from a repo's config.** `docs/limitations.md:33`: "A repo adds no roles of its own." The config schema has no `roles:` key, and a config may name at most one pack (`packages/cli/src/config/schema.ts:166`).
- **A step's grant = role ∩ the step's `allow:` ∩ the person's `policy.allow`** (`packages/kernel/src/model/grant.ts:35-39`), recomputed every tick. `allow:` naming something the role lacks is refused at load.
- **What is actually held:**
  - only the code level: `code:write`, `code:scratch` or `code:read`. A snapshot at launch covers HEAD, the tree, refs, `git config --local` and the common hooks dir (`packages/vcs-git/src/snapshot.ts:115-127`). `norn done` compares against it, and on the next tick the run's processes are killed and it is compared again (`packages/runtime/src/detect.ts:130-150`). A changed config, a changed hook or a moved remote branch is always refused.
  - a "docs-only guard": a hook denies file-tool writes outside the spec folder and `out/`, on harnesses that can deny a tool.
  - `exec:*`, `out:*` and `tracker:*` are "only stated in the brief" (`docs/limitations.md:34`). `docs/reference.md:342-352` sorts every grant into prevented, detected or advisory, and says a grant may be widened only over what is prevented or detected.
- **Outputs are a closed list in code**: `REPORT_TYPES` = criteria, findings, evidence (`packages/schema/src/report-types.ts:21-41`). A new report type needs code. Free-form produced files (`produces:`) are checked only for being present.
- **Executor** = `{ harness, runner?, model?, args? }` (`schema.ts:42`). `bind:` maps a role, or one step, to an executor or an ordered list. The runner (headless, herdr) follows the step's `attended:`. An executor whose harness can't deny a tool can't run a guarded step: the unit parks with `agent.unguarded` before any agent starts.
- **Specs** live in `.agents/specs/<story>/`, gitignored by default and kept in norn's store. A spec approval (`gate.decided`) is bound to the gate's visit, **not to the spec's content**. flaiwheel's `decided`, bound to the spec's hash, is stronger.
- **Learning** is `norn-retro`, a skill a person runs. Nothing runs it automatically.

**Reading:** norn's split between roles (names) and grants (closed set) is the right shape, but in norn both live in code. Its grants are wider than what it can hold, and its docs say so honestly. What flaiwheel should take from it is the detection, not the grant list.

## 3. The proposal

### Words

| Word | Means | Where it lives |
|---|---|---|
| **output** | what a run hands back and what it means to the kernel: `commits`, `text`, `findings`, `outcome` (later `lessons`) | code: a closed list, a SPEC change to add one |
| **workspace** | where the run sits: own clone, read-only snapshot, subject folder | derived; never configured |
| **executor** | harness + model + runner (process host) | config, per repo, overridable per machine |
| **profile** | a name for write paths + output + executor + skill | config, per repo |

"Workspace" is SPEC §10.1's "runner" renamed, so that "runner" can mean the process host as in norn. "Profile" replaces "capability" as the word a goal's `by:` names. Both are SPEC §2 changes.

### A profile

```yaml
# .flaiwheel/crew.yaml
executors:
  deep: { harness: claude, model: opus,   runner: headless }
  fast: { harness: claude, model: sonnet, runner: headless }

profiles:
  writer:   { output: text,     write: [spec.md],                           executor: fast, skill: flaiwheel-spec }
  builder:  { output: commits,  write: ["**"],                              executor: deep, skill: flaiwheel-build }
  judge:    { output: findings, write: [],                                  executor: fast, skill: flaiwheel-review }
  security: { output: findings, write: [],                                  executor: deep, skill: review-security }
  decider:  { output: outcome,  write: [],                                  executor: fast, skill: flaiwheel-decide }
  distill:  { output: commits,  write: [AGENTS.md, .claude/skills/**],      executor: deep, skill: distill }
  analyst:  { output: lessons,  write: [],                                  executor: fast, skill: learn }
apart:
  - [builder, judge]
```

The four built-in profiles keep today's names and behaviour, so a repo that writes no `profiles:` sees no change. `judge/security` stops being a shorthand and becomes the profile `security`.

### What follows from the output

| Output | Workspace | `write:` means | Entry kinds and commands | Evidence holds when | Reads `on:` as |
|---|---|---|---|---|---|
| `commits` | own clone of the repo on `story/<s>` | repo paths its commits may touch | — | the commit range passes the path check (§5) | decision / text |
| `text` | subject folder in the home | file names in the subject folder | — | the files exist (and their end check passes) | — |
| `findings` | read-only snapshot at the code's head | must be empty | `finding.raised`, `finding.resolved`; `finding`, `resolve` | no blocking finding is open | diff |
| `outcome` | subject folder, no repo | must be empty | `outcome.recorded`; `outcome` | an outcome is recorded | — |
| `lessons` (later) | read-only snapshot at the merged head | must be empty | `lesson.recorded`; `lesson` | at least one lesson recorded, or "none" stated | — |

Everything in today's module that isn't the grant hangs off the output: the product kind, the evidence rule, `raisesFindings`, the capability-only kinds (keyed by output instead of capability), the agent commands, the reading order and the end lines of the brief. So the module becomes an **output module**: one file per output, the same vocabulary shape as today. It just loses its name as the thing `by:` names.

The tool policy follows from output and workspace:
- a snapshot workspace denies write tools, as the judge does today;
- `commits` runs in `bypass` inside its own clone;
- `text` gets write tools limited by path to the subject folder.

A profile never writes tool lists. That keeps D9 ("steer or limit tools at harness level, never by parsing shell text") and makes the tool policy derived, not configured.

### Load checks

- `write:` must be empty for `findings`, `outcome` and `lessons`, and non-empty for `commits` and `text`.
- `write:` for `text` names only files in the subject folder: no `/`, no `..`.
- The executor's harness must give what the workspace needs. For a read-only workspace, it must be able to deny write tools. This is the `Harness.guarantees` check SPEC §10.3 promises and nothing does yet. A failure refuses the load; norn parks at launch instead, but a load error is earlier and costs no run.
- `apart:` keeps working on profile names.

## 4. What stays code, and why

| Stays code | Why |
|---|---|
| the list of outputs | the kernel must decide when a goal holds, deterministically and without IO; a profile can't define what a finding *means* |
| the path check (§5) | one function; every profile's paths are data passed to it |
| the workspaces | the guarantees live here (no remote, separate `.git`, read-only snapshot) |
| the doors list denied to every run | D9 |

What moves to config: names, write paths, executor and skill. That is exactly the part norn keeps in a pack and flaiwheel keeps in a module.

## 5. Holding write paths: the git check

### What the probe shows

[`run.sh`](../../evidence/git-isolation-probe/run.sh) builds a repo, a bare origin and a `git worktree` the way `ensureWorktree` does (`src/util/worktree.ts:19`), with flaiwheel's `GIT_ENV` (system and global config off). An agent granted `docs/**` then works and plants things. Results ([`out.txt`](../../evidence/git-isolation-probe/out.txt)):

| # | Finding |
|---|---|
| 1 | A worktree's hooks dir and config are the main repo's: `--git-path hooks` → `repo/.git/hooks`. |
| 3, 4 | `git diff --name-only` with renames on shows `docs/d.md → src/moved.md` only as `src/moved.md`. The path check must use `--name-status --no-renames`, as the wall already does (`open-pr.io.ts:22`). |
| 5 | **The observer's own `git status` ran the agent's `core.fsmonitor` command.** The check that should catch the agent executes it. |
| 6 | Ignored files (`node_modules/`) are invisible unless asked. They can't reach a PR, since doors push commits only. |
| 7 | The agent created `refs/heads/other` in the shared repo. Moving the checked-out `main` was refused, but any other branch could be moved, including another subject's `story/*`. |
| 8 | **A push from the main checkout ran a `pre-push` hook the agent planted.** The open-pr door pushes with `cwd: repo` (`open-pr.io.ts:24`). |
| 9 | **A clean filter the agent configured ran during the observer's `git diff --name-only`.** |
| 10 | The agent works in its **own clone** and plants `core.fsmonitor`, `uploadpack.packObjectsHook`, a clean filter and four hooks. The observer **fetches** its branch into a separate repo: nothing planted ran, and `diff --name-status --no-renames` there lists exactly the two files changed. |

Also noted:
- The snapshot's read-only state is a `chmod`. The agent runs as the same user as the files' owner, and an owner can always `chmod` back. The snapshot's real guarantee is that writes in it are harmless (no remote, thrown away), not that they are impossible. (The probe container runs as root, so this was reasoned, not observed.)
- A committed symlink inside an allowed path shows as an ordinary `A` with mode 120000. The path check passes it. Whether a door or check later follows it is a separate question; the wall could refuse links that point outside the repo.

### What this means for flaiwheel today, profiles aside

The builder's worktree, the check checkouts (`withCheckout`, `worktree.ts:37`) and the door pushes all share one `.git`: the one in the repo flaiwheel is pointed at, which is the person's own checkout. A builder (in `bypass`) can therefore:
- plant a hook that runs at the next door push;
- plant config that runs inside any flaiwheel git call;
- plant hooks that run in the person's own git sessions;
- move other subjects' branches.

`GIT_ENV` does not help, because it only switches off system and global config. NOTES.md (top section, the diff-id bullet) says no user config "changes a run"; repo config still can. SPEC §10.5 calls authority a guard against mistakes, not a hostile agent. But a builder that runs `git config` or installs a hook manager (husky does this on `npm install`) does it by accident. This is written in NOTES.md under "Spec questions".

### The check, done safely

1. **The `commits` workspace is its own clone**: its own `.git`, config and hooks, and its `origin` removed. Use a plain local clone (hardlinked objects), not `--shared` as the short-lived snapshot does: the clone lives as long as the subject, and a `gc` in the repo could prune objects a `--shared` clone still borrows. Credentials still stay in the builder's env (`launch.ts:246`) for package installs; no remote is configured, but a builder can add one. That is D9's deny list and best effort as today.
2. **At the end of the run:** kill the process tree (`flaiwheel end` already does), then **fetch** `story/<s>` from the clone into flaiwheel's repo under `refs/flaiwheel/<s>`. Never run git *inside* the clone after the agent touched it.
3. **In flaiwheel's repo:** `git diff --name-status --no-renames <start>..refs/flaiwheel/<s>`. Every path, both sides of a rename and a deletion count. A path outside `write:` makes the evidence fail with the paths named, as the wall does. Rework, escalation and the brief already handle a failure.
4. **Uncommitted changes don't count.** Doors push only commits, so a dirty clone is reported, as `flaiwheel check` already lists them, and never judged.
5. **Doors push from flaiwheel's repo,** the commit fetched in step 2, never from the agent's clone. `open-pr` already pushes "by sha, never the branch by name" (`open-pr.io.ts:49`).

Steps 2 and 3 are one IO function with a pure judgement, so the kernel stays pure. Read-only workspaces need no check: their writes are thrown away with the snapshot.

What this does not hold:
- writes outside the repo (the home, `~`, `/tmp`): the workspace and the home layout hold what they can (§10.3, "a run that can write never gets its run folder");
- the network;
- a builder that adds a remote and pushes: D9's deny list, best effort.

These are the same limits as today, stated in SPEC §10.5.

### Read-only and git

A judge's snapshot is already a separate clone with no remote (`launch.ts:102-112`), so findings 5, 8 and 9 don't reach the main repo from a judge. A judge runs the repo's checks in the snapshot. A check that writes fails, which SPEC §10.3 accepts.

## 6. The spec stays in the home

Moving the spec into the branch would make the writer's paths ordinary repo paths. It loses more than it gains:

- The approval binds to `sha256(spec.md)` (SPEC §5 products; `decided.versions`). On the branch, the builder could edit the spec unless every builder's paths excluded it. That puts a guarantee into each repo's config.
- SPEC §13: "Nothing is written into the repo except through a door." A spec on the branch would ride into the PR, a content decision no door makes today.
- norn keeps its specs out of the branch too (gitignored, kept in its store), and has no hash binding. flaiwheel's is the stronger design.

So the `text` output names files in the subject folder. `writer/slice`'s `spec.md` + `slices.json` (fan-out, open ruling F1) becomes `write: [spec.md, slices.json]` plus the end check, which answers the "a skill that changes what its capability does" question in NOTES: the profile declares its files.

## 7. Learning under this model

The learner is `analyst: { output: lessons, write: [], executor: fast, skill: learn }`. What is left to build for always-on is unchanged by profiles, and is now the only thing in the way:

- the `lessons` output: a `lesson.recorded` entry kind, a `flaiwheel lesson` command and an evidence rule;
- the cross-subject index of lessons and fingerprints (open, rejected, published), which `lessons(recurring: 2)` and `skip: [rejected]` query (always-on-policies §"What the model needs", items 4, 6 and 10);
- `reads: source` in the brief.

The distill step is `distill: { output: commits, write: [AGENTS.md, .claude/skills/**] }`. Today goal-policies §8 has it as `builder/distill` with `with: { paths }`, and nothing holds the paths. Under this model the path check holds them.

## 8. Cost

- **SPEC:** §2 (capability → profile, output, workspace, executor), §3 (crew file), §5 (output modules replace capability modules), §10.1 (workspaces), §10.3 (tool policy derived), §13 (`refs/flaiwheel/*`, own clones instead of worktrees). An ADR.
- **Code:**
  - the four modules split into output modules plus the four built-in profiles;
  - `CAPABILITY_ONLY` and `agent.ts:25` keyed by output;
  - `ended.ts:79`'s name test becomes "output is `commits`";
  - `ensureWorktree` becomes a clone for the builder;
  - doors fetch, then push from flaiwheel's repo;
  - the path check;
  - crew schema and loader;
  - `Harness.guarantees` read at load.

  The kernel changes nothing in its logic: it already treats the ref as a name.
- **Tests:** 106 of 134 test files name a capability. The goldens' transcripts print `writer (scripted, subject folder)`. The built-in profiles keep their names, so most of these survive. The workspace word in transcripts changes for the builder (worktree → clone).
- **What doesn't change:** the goal grammar, the journal's other kinds, the kernel's steps, the doors list, D9.

## 9. Calls for the owner

1. **Profiles in config, outputs in code.** Adopt the split? It reverses D3's "capability module stays code" for the grant half only.
2. **Own clone instead of a worktree for the builder,** with doors fetching and pushing from flaiwheel's repo. Needed for a sound path check, and wanted anyway (§5). Do it before profiles?
3. **Spec stays in the home** (§6).
4. **Where profiles live:** the repo's crew file only, or also team overlays? The crew is not pinned (call K). A profile's write paths *are* a guarantee. Should a subject pin its profiles' write paths and outputs in `subject.started`, as it pins the graph?
5. **Names:** `profile`, `output`, `workspace`, `executor`, `runner` as the process host. All are SPEC §2 changes; none is a prototype name.
6. **Order with always-on:** profiles first (analyst is then config), or the `lessons` output first (needed either way)?
