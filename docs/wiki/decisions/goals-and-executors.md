# Goals and executors: an AI goal names its executor and what it delivers, from a home

Status: decided by the owner; the keys are superseded by [goal-syntax.md](goal-syntax.md) (Q6's override, Q8's keys, Q11's key, H13's "customised by home policies"), the rulings' substance stands. T1's close is superseded by [policy-labels.md](policy-labels.md) L4. What is still open: [NOTES.md](../../../NOTES.md). The policy model: [goal-policies.md](goal-policies.md). How a run is told what to do and what it may touch: [runs-skills-briefs.md](runs-skills-briefs.md).

## Context

An issue is processed by a policy. Each issue works in its own worktree, so many issues can run at once. An AI goal delivers commits, findings or files; checks, actions, waits and approvals are flaiwheel's own (words of goal-syntax.md S14). A goal that commits writes; any other AI goal only reads.

Two designs were tested and refuted:

- **A goal that only reads, checked after the run, in the shared worktree.** A scratch repo showed such a goal in issue-1's worktree could move issue-2's branch, see `origin` (so push), and plant a hook that ran in the owner's own clone, while its head and tree stayed clean. A git worktree shares `.git` (refs, remote, config, hooks) with the owner's clone; gitignored files also escape `git status`. So reading only must be enforced by where the run is placed, not detected.
- **One `findings.json` per issue, overwritten each round.** It loses the findings ledger: history, the "resolve it, don't raise it again" continuity, the rule that only a findings goal resolves, and two reviewers in parallel.

## Rulings

| Call | Ruling |
|---|---|
| **Q4** reading only | An AI goal that doesn't commit runs in a **throwaway copy** of the issue's worktree: same commit, its own refs, no remote, no hooks, no path back to the owner's clone. Only its delivered files come back; everything else is deleted. Enforced by where it runs. |
| **Q5** who decides write or read | Nobody declares it. A goal that makes **`$code`** (was `commits: true`, goal-syntax.md S2) runs in the issue's worktree and its commits are taken into the issue's branch `story/<issue>`; any other AI goal runs in a copy. The executor never changes this. |
| **Q6** what `by:` names | **An executor**, defined in the home's `repo.yaml` `executors:`. Built-in policies name `coder`, `reviewer`, `writer`; a name the home doesn't define falls back to `default`; `policy check` refuses a `by:` name that is undefined when there is no `default`. A per-policy override is a home copy of the built-in that sets `by:` (superseded: was a home policy that `extends` the built-in; goal-syntax.md S12). |
| **Q7** findings over rounds | **Per run, never overwritten.** A run's `findings.json` says only what this run did: what it raised and resolved, at which diff. flaiwheel validates it and writes `finding.raised` and `finding.resolved` to the journal; `findings.md` is written from the journal. The file replaces agent commands for findings, not the ledger. |
| **Q8** what an AI goal delivers | Keys superseded by goal-syntax.md S2: `make: $code`, `make: $findings`, file names, or a list; `with:` is refused on an AI goal. The rules stand. Was: some of: **`commits: true`** (code, in the worktree; its evidence is the branch's diff), **`findings: true`** (always the file `findings.json`; a verdict: the goal fails while a blocking finding is open) and **`files: [list]`** (a plain list of any files, text or binary; each checked to exist and be non-empty, then hashed; the hashes are in the evidence). `commits` and `findings` are never on one goal. `with:` on a `by:` goal is refused. A missing or invalid file refuses the run's end, naming its path and shape; the brief lists every file the goal delivers and what it holds. Not taken from norn: an agent declaring its own pass, overwritten files, one fixed file per type. |
| **Q10** who reviews whom | Choosing executors is the owner's job; flaiwheel doesn't compare model families. Trust doesn't depend on who runs (Q4). |
| **Q11** what `rework:` names | Now `if-fails:` (goal-syntax.md S7, S8: the target makes `$code` or is named in the failing goal's `redo-when:`). **A goal**: `rework: code`. flaiwheel plans a run of that goal with the failure in its brief. A rejected approval reworks the goal that made what it is `on:`. Load check: the rework goal has `commits: true` or makes what the failed goal is `on:`. |
| **Q12** a checkout for every AI goal | **Triage too.** Before an issue has a branch, the copy is taken at the base. |
| **Q13** fallback executors | An executor is a definition **or an ordered list** of other executor names. The first one available at launch runs; never switched mid-run; `run.started` records the `by:` name with the harness and model that ran. |
| **Q16** where delivered files go | **`$FLAIWHEEL_OUT`** = `<state>/runs/<run>/out/`, outside the checkout, emptied before the run; the brief names it. Nothing there can be committed. |
| **T1** triage | `answer: { make: comment.md, by: writer }` (was `by: writer, files: [comment.md]`; goal-syntax.md S15) reads the issue and its comments and writes plain text; the `comment` action posts it as one comment on the issue (keyed, with a receipt; replay finds the comment); `done: [comment]` (*its close superseded by [policy-labels.md](policy-labels.md) L4*: `comment` holding finishes the policy and the issue stays open, idle, until a swap or until it leaves the list). It answers once per new issue and names no skill. |
| **T2** the spec | `spec.md` is a plain file: `story`'s `spec` is `make: spec.md` (was `files: [spec.md]`). |

### The shape

In the syntax of [goal-syntax.md](goal-syntax.md) (`story`'s goals from `code` to `pr`):

```yaml
goals:
  code:        { make: $code, by: coder, requires: [spec-approved], redo-when: spec-approved, skills: [flaiwheel-build] }
  tests:       { run: tests, requires: [code], if-fails: code }
  review:      { make: $findings, by: reviewer, requires: [tests], redo-when: $change, if-fails: code, skills: [flaiwheel-review] }
  description: { make: pr.md, by: writer, requires: [review], redo-when: $change, skills: [flaiwheel-pr] }
  pr:          { act: $open-pr, requires: [description], redo-when: [description, $branch], if-fails: code }
```

```yaml
# .flaiwheel/repo.yaml
executors:
  opus:    { harness: claude, model: opus }
  gpt:     { harness: codex,  model: gpt-5 }   # illustrative: v1's harnesses are scripted and claude
  default: opus
  coder:   [opus, gpt]
```

```text
issue-7  worktree story/issue-7        ← code (make: $code) commits here
         ├─ copy @ head → review       → $FLAIWHEEL_OUT/findings.json → finding.raised / resolved
         ├─ copy @ head → description  → $FLAIWHEEL_OUT/pr.md         → hash in the evidence
         └─ checks, actions: run by flaiwheel at head
```

`policy explain` shows what each AI goal makes: `make $code by coder`, `make $findings by reviewer`, `make pr.md by writer`.

## The home

| Call | Ruling |
|---|---|
| **H1** one home | `flaiwheel init` runs in a **home**: the repo stories change. Its config is in **`.flaiwheel/`**. |
| **H4** state | **Outside every repo**, per home: `~/.local/state/flaiwheel/<home-id>/` (journals, worktrees, copies, runs, logs), overridden by `FLAIWHEEL_STATE`. Never committed, never in the home folder. |
| **H13** init | Writes config only: `.flaiwheel/repo.yaml` (owner, tracker, executors, checks) and an empty `.flaiwheel/policies/`; no `.gitignore` line ([rebuild-rulings.md](rebuild-rulings.md) R2). Built-in policies stay in flaiwheel; a home changes one by copying it with `flaiwheel policy copy` (superseded: was "customised by home policies", goal-policies X; goal-syntax.md S12), and by the skills a goal hints by name. |
| **H17** words | **home** is the repo `init` ran in; **state** is flaiwheel's folder outside it. |
| **H18** executors | Set **only in the home's `repo.yaml`**. No per-machine override: it is where a person would quietly swap in an unapproved model. The reviewed file is the model allowlist. |

```text
home/                    the home (a repo; its own forge)
  .flaiwheel/repo.yaml   owner, tracker, executors, checks
  .flaiwheel/policies/   optional home policies
~/.local/state/flaiwheel/<home-id>/   journals, runs, worktrees/<issue>/, copies
```

## Consequences

- The journal: `run.planned { goal }`; `run.started { executor, harness, model }`; `finding.raised` and `finding.resolved` are written by flaiwheel from the run's `findings.json`, authored `agent:<run>`. Only a goal that makes `$findings` produces them. Changing these is a grammar change.

## Open

- **Copies of a large repo.** A copy is a fresh `git init` fetching the head (and base) by sha, not a `git clone --shared` (whose alternates point back into the owner's `.git`); a copy per run per round may cost disk. Measure on a live run.
