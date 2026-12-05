# Runs: skills, briefs, handoffs, hooks

Status: decided 2026-12-04 and 2026-12-05, by the owner, on questions raised while building v1 and after live runs 1 to 5. [SPEC.md](../../SPEC.md) and [GOLDENS.md](../../GOLDENS.md) are amended to match. All of it is built. **Still to confirm for D9 and D10:** a live run in which every run calls the Skill tool for `flaiwheel:<name>` before its first edit, and the builder's deny rules hold under `--dangerously-skip-permissions`. **Open:** the builder still loads the user's and the repo's MCP servers, outward effects that go through no door (NOTES.md, "Spec questions").

This ADR records the calls. The full rulings, the probe that informed D7, the readings the code took and the measurements are in [NOTES.md](../../../NOTES.md) ("Rulings" sections). Where this ADR and the spec differ, the spec wins; where this ADR and NOTES differ, NOTES has the detail and this is the summary.

## Rulings of 2026-12-04 (questions from the build)

| Call | Ruling |
|---|---|
| **R1** open-pr's implied version | open-pr tracks the **head commit** it pushed, not the tree. A conflict resolution whose tree equals an earlier tree is still pushed. Checks still read the tree, judges and approvals the diff. |
| **R2** owner authority | A best-effort guard against mistakes, **not a security boundary** against a hostile agent running as the same user. The process-tree guard and `FLAIWHEEL_CHECK` stay. |
| **R3** the writer reads the repo | The writer gets a **read-only snapshot of the repo at the base**, as the judge does. It still writes only `spec.md`. |
| **R4** text fixes | Spec wording aligned with what the program already did (diff id by `patch-id --stable`, check versions keyed by `on:` target, tick boundaries, id numbering, golden renumbering). |

## Rulings of 2026-12-05 (how runs are told what to do)

| Call | Ruling |
|---|---|
| **D1** skills | *Install location superseded by D10.* A skill is a **Claude Code skill folder** (`SKILL.md` with `name`, `description`, a short procedure, a `Done when:` line). Built-ins: `flaiwheel-spec`, `flaiwheel-build`, `flaiwheel-review`, `flaiwheel-decide`, `review-security`. Installed into the run's folder under `.claude/skills/`, owner-marked and git-ignored, rewritten at every launch. A repo overrides one by committing `.flaiwheel/skills/<name>/`, read from the repo's checkout, never from the subject's branch, so a builder can't rewrite the judge's method. |
| **D2** a goal names its skills | `with: { skills: [...], do: "<text>" }` on a `by:` goal: producer params, **no grammar word**. A written list replaces the default; overlays add to it. |
| **D3** capabilities stay code | What a capability may change, read and produce stays in its module. Only the *method* moves into skills. |
| **D4** the brief | Deterministic, fixed sections. *Superseded in part by D8.* |
| **D5** the handoff | `runs/<run>/handoff.md`, six sections (Goal, Proof, Easy to miss, Not proven yet, Notes, Resume), at most 8 KB, written through `flaiwheel handoff <section> <text>`. The next run of the same goal is seeded from it. A stopped or crashed run's handoff still reaches the next run. |
| **D6** hooks for claude runs | *The Bash guard is superseded by D9.* Through `--settings`: a `Stop` hook blocks ending a turn without `run.ended` (at most 2 blocks per run); `SessionStart` and `UserPromptSubmit` remind the run who it is. |
| **D7** skill modes | *Superseded by D10.* The builder runs unrestricted and loads the repo's `CLAUDE.md`, skills and settings plus flaiwheel's installed skills. Writer, judge and decider stay `--restricted`, isolated from the repo's config; they read their skills by path. Not taken: `--plugin-dir`, which a probe showed loads skills under `--restricted`; revisit if reading by path proves weak. |
| **D8** pass by reference | *"Instead of passing huge chunks of text, pass by reference using progressive disclosure with file paths."* The brief is a **short map, not a container**: every sizable input is a file in `runs/<run>/inputs/` (`issue.md`, `rework.md`, `findings.md`, `answers.md`, `repo.md`, `status.md`, ...), named by path with one line on what it is and when to read it. Skills are referenced, never inlined (narrowed by D10). Target 4 KB, refusal at 8 KB, no cut order. The 4 KB skill-size refusal is dropped. |
| **D9** tool policy at the harness | *"Limiting Bash only to flaiwheel is killing agent productivity. Instead we should steer or limit tools at harness level."* Authority is the harness's and the runner's, **never a parse of shell text**: the Bash guard and the blanket `Bash(git:*)` deny go. Each capability module declares a **tool policy as data** (`restricted`, `mode`, `tools`, `allow`, `deny`, `reads`, `checks`), which the claude harness maps to flags. A shared doors list (`git push`, `gh`, `curl`, `ssh`, ...) is denied for every capability, the builder's too. The judge may run the repo's checks as written; the writer may not, because it can write the script a check would run. Snapshots have no remote; non-builders lose forge tokens and SSH agent from their env. Still a best-effort guard (R2). |
| **D10** skills by name | *"Avoid loading SKILL.md content into the brief, just signal the agent to use it via its name."* The brief says only `Use the flaiwheel:<name> skill.` No path, no description, no `Done when` echo. Every claude run gets the skills as a plugin named `flaiwheel` in `runs/<run>/plugin/` through `--plugin-dir`; nothing is installed into a worktree or snapshot. A probe had 12 of 12 restricted runs call the Skill tool from the name alone. |

## Why D8

Live run 5 showed the inlined brief failing in three ways: the second judge's brief hit the 8 KB cut and lost the issue and half its rules; the rework builder never loaded its skill and skipped test-first; the judge never saw the PR comment that caused the change. Briefs by reference measured 3.0 to 3.8 KB in the same scenarios (they were 4.7 to 7.2 KB before).

## Why D9 and D10

The Bash guard parsed shell text, which both blocked honest work (read-only `git`, tests) and could be routed around (`sh -c`, `git -C . push`). A probe of 37 runs showed Claude Code's own permission flags do the job: in default mode under `-p`, read-only commands run, anything else is refused at once. Live run 5's builder ignored a skill named in prose; a skill delivered as a plugin and named exactly is loaded. A live run must still confirm two things: a `Skill` call per run, and that deny rules hold for the builder under `--dangerously-skip-permissions`.

## Decided by simplest reading (no ruling needed)

`--add-dir` only for folders a run reads; a goal `on:` an off goal stays blocked; `run.cost` is tokens only, no USD; `watch` prints only what each tick appends; `world merge` exists for tests and merges nothing on the remote. See NOTES.md for the rest.
