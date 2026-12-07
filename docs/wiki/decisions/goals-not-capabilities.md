# Goals, not capabilities: a goal names its executor and what it delivers

Status: decided 2026-12-07 by the owner, in a grilling (Q4 to Q17), and a second round the same day ("Round 2" below). [SPEC.md](../../SPEC.md) and [GOLDENS.md](../../GOLDENS.md) amended 2026-12-07, both rounds. **Not built:** main still has the capability model ([NOTES.md](../../../NOTES.md), "Code behind SPEC"). The home-repo rulings it touches are in [home-repo.md](home-repo.md).

## Context

A capability (`writer`, `builder`, `judge`, `decider`) bundles eight things: an executor, a workspace, a grant, a product kind, outcome detail, a journal protocol, a method (its default skill) and a tool policy. An exploration (capability-axes, 2026-12-06, in git history with its simulator `sim/capabilities.mjs`) showed that the product kind fixes the grant: only 13 of 108 combinations of writes, sees, shell and product are valid, in 6 shapes. The owner's view was simpler still. An issue is processed by policies. Each issue works in its own worktree, so many issues can run at once. Agent goals deliver commits and/or files (a handoff, findings, a spec); some goals are programmatic (checks). Whoever operates a goal either writes or only reads.

Two things were tested in the grilling and refuted:

- **"read" checked after the run in a shared worktree.** A scratch repo showed a "read" goal in issue-1's worktree could move issue-2's branch, see `origin` (so push), and plant a hook that ran in the owner's own clone, while its head and tree stayed clean. A git worktree shares `.git` (refs, remote, config, hooks) with the owner's clone; gitignored files also escape `git status`. So `read` must be prevented by placement, not detected.
- **one `findings.json` per issue, overwritten each round.** It loses the findings ledger: history, the "resolve it, don't raise it again" continuity, the rule that only a judge resolves, and two reviewers in parallel.

## Decision

| Call | Ruling |
|---|---|
| **Q4** what `read` means | A goal that only reads runs in a **throwaway copy** of the issue's worktree: same commit, its own refs, no remote, no hooks, no path back to the owner's clone. Only its declared files come back; everything else is deleted. Enforced by where it runs. |
| **Q5** who decides write or read | Nobody declares it. **`commits: true`** runs in the issue's worktree and its commits are taken into the issue's branch; any other agent goal runs in a copy. No `access:` field; the executor never changes access. |
| **Q6** what `by:` names | **An executor**, defined per project in `repo.yaml` `executors:`. Built-in policies name `coder`, `reviewer`, `writer`; a name the project doesn't define falls back to `default`; no `default` is refused by `policy check` (SPEC reads it as: refused when a `by:` name is undefined and there is no `default`). A per-policy override is a policy that `extends` the built-in and sets `by:`. |
| **Q7** delivered files over rounds | **Per run, never overwritten.** A run's file says only what this run did (`findings.json`: what it raised and resolved, at which diff). flaiwheel validates it and turns it into the same journal entries as today (`finding.raised`, `finding.resolved`, `outcome.recorded`); views such as `findings.md` stay derived from the journal. The files replace the `flaiwheel finding`, `resolve` and `outcome` commands, not the ledger. *Round 2: `outcome.recorded` goes with the `outcome` reader; findings stay.* |
| **Q8** who reads a delivered file | **Each file names its reader**; the default is `text`. `files: [spec.md]` means every file is text; `files: { findings.json: findings }` names one. Readers: `text` (hash), `slices` (validated, hash), `findings` (journal entries; passes when no blocking finding is open), `outcome` (one of `with: { outcomes }`; triage branches on it); SPEC adds `spec` (hash plus the front matter `repos:` check), a reading. Code's evidence stays the branch's diff. A missing or invalid file is refused at the run's end with its path and shape (from norn); the brief lists every file the goal delivers and what it holds (from norn). Not taken from norn: an agent declaring its own pass, overwritten produced files, one fixed file per type. *Superseded in part 2026-12-07 round 2: no `outcome` reader and no `spec` reader; v1's readers are `text` and `findings` (`slices` for fan-out).* |
| **Q9** narrowing knobs | **None.** `shell`, `checks` and `mcp` per goal are dropped. Every run has any shell inside its checkout. The universal door denies stay for every run (`git push`, `git remote`, `gh`, `curl`, `wget`, `ssh`, `scp`, `rsync`, `nc`), with no writes outside the checkout except `$FLAIWHEEL_OUT` (Q16). MCP is one project setting, off by default (`--strict-mcp-config`). *Superseded 2026-12-07 round 2: no `mcp` setting and no credential stripping; every run gets the user's environment and harness configuration as is, plus flaiwheel's plugin, hooks, door denies and path denies.* |
| **Q10** `apart` | **Dropped.** Choosing executors is the owner's job. Trust no longer depends on who runs (Q4); `apart` was a quality preference. |
| **Q11** what `rework:` names | **A goal**: `rework: code`. The kernel plans a run of that goal with the failure in its brief. A rejected approval still reworks the producer of what it is `on:`. Load check: the rework goal has `commits: true` or produces what the failed goal is `on:`. |
| **Q12** checkout for every agent goal | **Yes, triage too.** Before an issue has a branch, the copy is taken at the base. No `repo: none`. |
| **Q13** fallback executors | An executor is a definition **or an ordered list** of other executor names. The first one available at launch runs; never switched mid-run; `run.started` records which (SPEC §3: the `by:` name, with the harness and model that ran). SPEC §1's "not in v1" changes. |
| **Q14** skills and `do` | Both **optional, at the goal level** (out of `with:`). A skill is **a hint in the brief**; the harness loads skills natively (Claude Code: `.claude/skills`, plugins). The load-time refusal of unknown skills, the skill hashes in `run.started`, and `.flaiwheel/skills/` go. No default skill. `judge/<area>` shorthand goes. |
| **Q15** flaiwheel's built-in skills | Still shipped, as a **plugin holding the method only**. Each file's shape (the protocol) moves into the brief, generated from its reader. A repo overrides a skill by hinting its own name from `.claude/skills`. |
| **Q16** where delivered files go | **`$FLAIWHEEL_OUT`** = `<state>/runs/<run>/out/`, outside the checkout, emptied before the run; the brief names it. Nothing there can be committed. |
| **Q17** how forward | This ADR first; then SPEC and GOLDENS; then a fresh build on a new branch from main, reusing what survives of `experiment/capability-axes`. |

### The shape

```yaml
# pr-delivery.yaml
goals:
  code:        { by: coder,    commits: true, skills: [flaiwheel-build] }
  tests:       { run: tests,   on: code, rework: code }
  review:      { by: reviewer, files: { findings.json: findings }, on: code, needs: [tests], rework: code, skills: [flaiwheel-review] }
  description: { by: writer,   files: [pr.md], on: code, needs: [review], skills: [flaiwheel-pr] }
  pr:          { door: open-pr, on: description, needs: [review], rework: code }
```

```yaml
# repo.yaml
executors:
  opus:    { harness: claude, model: opus }
  gpt:     { harness: codex,  model: gpt-5 }
  default: opus
  coder:   [opus, gpt]
```

```text
issue-7  worktree story/issue-7        ← code (commits: true) commits here
         ├─ copy @ head → review       → $FLAIWHEEL_OUT/findings.json → finding.raised / resolved
         ├─ copy @ head → description  → $FLAIWHEEL_OUT/pr.md         → text hash
         └─ checks, doors: run by flaiwheel at head
```

### Round 2 (2026-12-07)

A second grilling the same day. SPEC and GOLDENS amended; NOTES.md, Rulings.

| Call | Ruling |
|---|---|
| **Handoff** | Stays as SPEC §10.7 has it: `flaiwheel handoff`, `runs/<run>/handoff.md`, every run, not evidence. No longer open. |
| **Triage** | `answer: { by: writer, files: [comment.md] }` reads the issue and its comments and writes plain text; a new `comment` door posts it as one comment on the issue (keyed, receipt, replay finds the comment); `done: [comment]`. It answers once per new issue. Gone: the `outcome` reader, `outcome.json`, `with: { outcomes }`, `outcome.recorded`, the `label` door, the `flaiwheel-decide` skill (triage names no skill). Later: triage as a conversation on issue comments ([goal-policies.md](goal-policies.md)). |
| **No `spec` reader** | `spec.md` is a plain `text` file: `story`'s `spec` is `files: [spec.md]`. No `repos:` front matter and no check of it. |
| **Runs as the user** | No credential stripping and no `mcp:` setting: every run gets the user's environment and harness configuration (MCP servers, plugins, settings) as is. flaiwheel adds only its skills plugin, its hooks, the door-command denies and path denies for its state and the user's clones. It guarantees outside actions only through its doors and these denies. Supersedes Q9's MCP setting. |
| **`.flaiwheel/`** | The config folder is `.flaiwheel/`. `.agents/` is no longer open. |
| **Client repos later** | v1 changes only the home; nested repos are read-only copies at their base for every run. Stories that change a client repo are designed together in one future ADR ([home-repo.md](home-repo.md), "Later"). `access: write` stays declarable and is refused at load in v1. |

## Consequences

### Kernel (a grammar change)

- `run.planned { capability }` and `run.started { capability }` become `{ goal }` and `{ executor }`; `rework:` names a goal; evidence comes from readers, not capability modules. `src/kernel/history.ts`, `products.ts`, `step.ts`, `states.ts` stop reading capabilities.
- `finding.raised`, `finding.resolved` and `outcome.recorded` keep their shapes; their author becomes the runtime reading the run's file (`agent:<run>` attested through the run) instead of an agent command. The capability-only check on these kinds becomes "only a goal with that reader". *Round 2: only the two finding kinds remain.*
- The experiment's `outcome.recorded` grammar change (outcome as any name) is subsumed: the outcome reader validates against `with: { outcomes }`. *Round 2: `outcome.recorded` is removed from the journal kinds; triage answers with a comment.*

### SPEC changes (the 2026-12-07 amendment)

| Section | Change |
|---|---|
| §1 | Fallback executors are in v1. |
| §2 Words | Drop **capability**; add **executor**, **reader**, **delivered file**, **copy**. Skill: a hint, loaded by the harness. |
| §3 Files | `crew.yaml` goes: `executors:` (and `mcp:`, removed in round 2) in `repo.yaml`; no `staff`, no `apart`, no per-machine override ([home-repo.md](home-repo.md), H18). `.flaiwheel/skills/` goes. The runner paragraph becomes Q5 and Q12. |
| §4.1 Grammar | `by: <executor>`; new goal keys `commits`, `files`, `skills`, `do`; `rework: <goal>`; `with:` holds reader params only. |
| §4.2 Loading | Drop default skills and the unknown-skill refusal; rework check per Q11; executor resolution and the `default` refusal. |
| §4.3 Built-ins | Every built-in policy rewritten in the new shape. |
| §5 Vocabulary | Capabilities row replaced by readers; validators merge into readers. |
| §6 Journal | `run.planned`, `run.started` fields; finding and outcome kinds written from files. |
| §7.2 | Rework plans a run of the named goal. |
| §10.1 | Capabilities table replaced by: worktree for `commits: true`, copy otherwise; files to `$FLAIWHEEL_OUT`. |
| §10.2 Brief | "Outputs": each delivered file, its reader's shape; skills as hints; the finding/resolve/outcome commands leave How to end. |
| §10.3 | One tool policy for every run plus universal denies; restricted mode goes; `mcp` per project (round 2: no `mcp`; runs as the user). |
| §10.5, §11 | Agent commands lose `finding`, `resolve`, `outcome`. |
| §10.6 | Skills as hints; the plugin holds methods only. |
| §13 | `runs/<run>/out/`. |

### GOLDENS changes (done 2026-12-07)

- Every transcript (17): run lines name the goal and executor instead of the capability (`run.started issue-1-r3 review by reviewer (scripted, copy at T1)`).
- `agents.json` (17): scripts keyed by goal, not capability; review and triage scripts write `$FLAIWHEEL_OUT/findings.json` or `outcome.json` instead of calling `flaiwheel finding|resolve|outcome` (round 2: triage writes `comment.md`).
- 07 (agent cannot forge): the coder's forged `resolve` is refused, and the coder writing a `findings.json` its goal doesn't deliver is ignored: the finding stays open.
- 03, 04 (review rework): findings arrive from files; the ledger lines stay.
- 10 (triage): `outcome` (`by: reviewer`, a SPEC reading) writes `outcome.json` in a copy at the base. *Round 2: `answer` by `writer` writes `comment.md` in a copy at the base; the `comment` door posts it.*
- Briefs in snapshots: Outputs section, no skills mode, no restricted wording.

### What survives from `experiment/capability-axes`

Executors and fallback (`pickExecutor`, harness `holds`, `unavailable()`), declared nested repos and their disk checks ([home-repo.md](home-repo.md) H2, H3, H8), state per home (H4, H17), base-only read-only snapshots of nested repos (H5, H12; now the same copy mechanism), the `repos` validator (dropped in round 2: `spec.md` is plain text, no front matter), `derivedWall` (H9), the validators vocabulary (becomes readers). Dropped: grant checks and narrowing (`grant.ts`, `params.ts` knobs), `staff`, crew fit by capability.

### Resolved against the home-repo rulings (2026-12-06)

Newest wins. Each is recorded in [home-repo.md](home-repo.md).

- **Repo config loads natively.** Every run loads the checkout's `CLAUDE.md` and `.claude/skills` (Q9, Q14: no restricted mode). Home ruling 14's "no repo's `CLAUDE.md` loads automatically" is superseded.
- **`init` writes** `repo.yaml` (repos, tracker, executors), the home's `.gitignore` lines and an empty policies folder. No crew file, no skill folder (home ruling 13, amended).
- **Executors only at home level** (home ruling 18): `executors:` in the home's `repo.yaml`, no per-machine override.
- **Read goals get copies** (Q4 answers home ruling 12 for them).

### Open

- **Copies of a large repo:** SPEC §10.1 makes a copy a fresh `git init` fetching the head (and base) by sha, not a `git clone --shared` (whose alternates point back into the owner's `.git`); a copy per run per round may cost disk. Measure on a live run.
- **Deny rules under `--dangerously-skip-permissions`** are still untested ([runs-skills-briefs.md](runs-skills-briefs.md)). Every run now has any shell, so the universal door denies rest on them, plus the copy having no remote.

Decided in round 2: **the handoff** stays every run's notes (SPEC §10.7), not a delivered file. Moved to the client-repo ADR: whether a `commits: true` goal in the home's worktree may reach the nested clones through the home's path (home ruling 12; [home-repo.md](home-repo.md), "Later").
