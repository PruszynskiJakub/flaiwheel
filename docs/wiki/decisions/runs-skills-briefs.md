# Runs: skills, briefs, handoffs, hooks

Status: decided 2026-12-04 and 2026-12-05 by the owner, on questions raised while building v1 and after live runs 1 to 5. Built on main. Several calls were redecided on 2026-12-07 by [goals-not-capabilities.md](goals-not-capabilities.md) (Q4–Q16); each superseded call below names its replacement and keeps no old detail. The probes and live run 5 behind D7–D10 are in [docs/evidence/](../../evidence/).

## Rulings of 2026-12-04 (questions from the build)

| Call | Ruling |
|---|---|
| **R1** open-pr's implied version | open-pr tracks the **head commit** it pushed, not the tree. A conflict resolution whose tree equals an earlier tree is still pushed. Checks still read the tree; reading goals and approvals the diff. |
| **R2** owner authority | A best-effort guard against mistakes, **not a security boundary** against a hostile agent running as the same user. The process-tree guard and `FLAIWHEEL_CHECK` stay. |
| **R3** the spec run reads the repo | *Superseded by Q12:* every agent goal gets a checkout (a copy at the base before the issue has a branch). |
| **R4** text fixes | Spec wording aligned with what the program did (diff id by `patch-id --stable`, check versions keyed by `on:` target, tick boundaries, id numbering). |

## Rulings of 2026-12-05 (how runs are told what to do)

| Call | Ruling |
|---|---|
| **D1** skills | A skill is a **Claude Code skill folder** (`SKILL.md` with `name`, `description`, a short procedure, a `Done when:` line). *Where skills come from and how they load: superseded by Q14, Q15.* |
| **D2** a goal names its skills | *Superseded by Q14:* `skills:` and `do:` are optional goal keys; a skill is a hint; no default skill. |
| **D3** capabilities stay code | *Superseded by goals-not-capabilities:* there are no capabilities; what a goal may change follows from `commits:` (Q5), what it delivers from its readers (Q8). |
| **D4** the brief's sections | *Superseded by D8.* |
| **D5** the handoff | Six sections (Goal, Proof, Easy to miss, Not proven yet, Notes, Resume), at most 8 KB. The next run of the same goal is seeded from it; a stopped or crashed run's handoff still reaches the next run. SPEC §10.7 keeps it as every run's notes (`flaiwheel handoff`), not a delivered file; decided 2026-12-07, round 2 (goals-not-capabilities). |
| **D6** hooks for claude runs | Through `--settings`: a `Stop` hook blocks ending a turn without `run.ended` (at most 2 blocks per run); `SessionStart` and `UserPromptSubmit` remind the run who it is. No hook on tool calls. |
| **D7** skill modes | *Superseded by Q9, Q14:* no restricted mode; every run loads the checkout's `CLAUDE.md`, `.claude/skills` and settings natively. |
| **D8** pass by reference | *"Instead of passing huge chunks of text, pass by reference using progressive disclosure with file paths."* The brief is a **short map, not a container**: every sizable input is a file in `runs/<run>/inputs/` (`issue.md`, `rework.md`, `findings.md`, `answers.md`, `repo.md`, `status.md`, ...), named by path with one line on what it is and when to read it. Target 4 KB, refusal at 8 KB, no cut order. |
| **D9** tool policy at the harness | *"Limiting Bash only to flaiwheel is killing agent productivity. Instead we should steer or limit tools at harness level."* Authority is the harness's and the runner's, **never a parse of shell text**. A shared doors list (`git push`, `git remote`, `gh`, `curl`, `wget`, `ssh`, `scp`, `rsync`, `nc`) is denied for every run. *The per-capability tool policy is superseded by Q9:* one tool policy for every run, any shell inside its checkout. *Round 2 (2026-12-07):* runs get the user's environment and harness configuration (MCP servers included) as is. |
| **D10** skills by name | *"Avoid loading SKILL.md content into the brief, just signal the agent to use it via its name."* The brief names a skill and never quotes it. *The per-run skill plugin (`runs/<run>/plugin/`, `--plugin-dir`) is superseded by Q14, Q15:* the harness loads skills natively; flaiwheel's methods ship as one plugin. |
| **skills: agnostic or specific** (owner, 2026-12-05) | A skill is either process-agnostic (how to do the work, no `flaiwheel` command) or process-specific (how to use flaiwheel), nothing in between. *Realised by Q15:* flaiwheel's plugin holds methods only; each delivered file's shape moves into the brief. Config lives in `.flaiwheel/` (decided 2026-12-07, round 2; [home-repo.md](home-repo.md)). |

## Why D8

Live run 5 showed the inlined brief failing three ways: the second reviewer's brief hit the 8 KB cut and lost the issue and half its rules; the rework run never loaded its skill and skipped test-first; the reviewer never saw the PR comment that caused the change. Briefs by reference measured 3.0 to 3.8 KB in the same scenarios (4.7 to 7.2 KB before).

## Why D9 and D10

The Bash guard parsed shell text, which both blocked honest work (read-only `git`, tests) and could be routed around (`sh -c`, `git -C . push`). A probe of 37 runs showed Claude Code's own permission flags do the job. A skill named exactly was loaded 12 of 12 times; one named in prose was ignored.

## Open

- **Deny rules under `--dangerously-skip-permissions`** were never confirmed live. Every run now has any shell (Q9), so the universal door denies rest on them, plus the checkout having no remote.

## Decided by simplest reading (no ruling needed)

`--add-dir` only for folders a run reads; a goal `on:` an off goal stays blocked; `run.cost` is tokens only, no USD; `watch` prints only what each tick appends; `world merge` exists for tests and merges nothing on the remote.
