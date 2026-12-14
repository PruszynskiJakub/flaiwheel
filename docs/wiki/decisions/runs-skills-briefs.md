# Runs: skills, briefs, hooks, tool policy

Status: decided by the owner, on questions raised while building v1 and after live runs 1 to 5. Where main is behind [SPEC.md](../../SPEC.md): [NOTES.md](../../../NOTES.md), "Code behind SPEC". The probes and live run 5 behind D7–D10 are in [docs/evidence/](../../evidence/). What a goal delivers and where it runs: [goals-and-executors.md](goals-and-executors.md).

## Rulings

| Call | Ruling |
|---|---|
| **R2** owner authority | A best-effort guard against mistakes, **not a security boundary** against a hostile agent running as the same user. The process-tree guard and `FLAIWHEEL_CHECK` stay. |
| **D1** skills | A skill is a **Claude Code skill folder** (`SKILL.md` with `name`, `description`, a short procedure, a `Done when:` line). |
| **Q14** skills and `do` | Both **optional goal keys**. A skill is **a hint in the brief**; the harness loads skills natively (Claude Code: `.claude/skills`, the user's skills, plugins). flaiwheel doesn't resolve, copy, hash or check a skill: an unknown name is not a load error, and `run.started` names no skill. No default skill. |
| **Q15** flaiwheel's own skills | Shipped as **one plugin holding the method only**. Each delivered file's shape is in the brief, which flaiwheel writes. A home overrides a skill by hinting its own name from `.claude/skills`. |
| **S1** agnostic or specific | A skill is either process-agnostic (how to do the work, no `flaiwheel` command) or process-specific (how to use flaiwheel), nothing in between. |
| **D6** hooks for claude runs | Through `--settings`: a `Stop` hook blocks ending a turn without `run.ended` (at most 2 blocks per run); `SessionStart` and `UserPromptSubmit` remind the run who it is. No hook on tool calls. |
| **D7** repo config loads natively | Every run loads the checkout's `CLAUDE.md`, `.claude/skills` and settings as the harness does. There is no restricted mode. |
| **D8** pass by reference | *"Instead of passing huge chunks of text, pass by reference using progressive disclosure with file paths."* The brief is a **short map, not a container**: every sizable input is a file in `runs/<run>/inputs/` (`issue.md`, `rework.md`, `findings.md`, `answers.md`, `history.md`, `repo.md`, `status.md`, ...), named by path with one line on what it is and when to read it. A run with earlier runs gets `history.md`: each earlier run's end and its `end --note`. Target 4 KB, refusal at 8 KB, no cut order. |
| **D9** tool policy at the harness | *"Limiting Bash only to flaiwheel is killing agent productivity. Instead we should steer or limit tools at harness level."* Authority is the harness's and the runner's, **never a parse of shell text**. One tool policy for every run, with any shell inside its checkout, no writes outside it except `$FLAIWHEEL_OUT`, and the outward commands denied (`git push`, `git remote`, `gh`, `curl`, `wget`, `ssh`, `scp`, `rsync`, `nc`). A goal has no tool settings of its own. |
| **D10** skills by name | *"Avoid loading SKILL.md content into the brief, just signal the agent to use it via its name."* The brief names a skill and never quotes it. |
| **U1** runs as the user | Every run gets the user's environment and harness configuration (MCP servers, plugins, settings) as is. flaiwheel adds only its skills plugin, its hooks, the outward-command denies, and path denies for its state and the owner's clone. It guarantees outward effects only through its actions (doors, in the words of the day) and these denies. |

## Why D8

Live run 5 showed the inlined brief failing three ways: the second reviewer's brief hit the 8 KB cut and lost the issue and half its rules; the rework run never loaded its skill and skipped test-first; the reviewer never saw the PR comment that caused the change. Briefs by reference measured 3.0 to 3.8 KB in the same scenarios (4.7 to 7.2 KB inlined).

## Why D9 and D10

A Bash guard that parses shell text both blocks honest work (read-only `git`, tests) and can be routed around (`sh -c`, `git -C . push`). A probe of 37 runs showed Claude Code's own permission flags do the job. A skill named exactly was loaded 12 of 12 times; one named in prose was ignored.

## Open

- **Deny rules under `--dangerously-skip-permissions`** were never confirmed live. Every run has any shell, so the outward-command denies rest on them, plus a copy having no remote.

## Decided by simplest reading

`--add-dir` only for folders a run reads; a goal `on:` an off goal stays blocked (moot since goal-syntax.md S10: no `on:`, no off state); `run.cost` is tokens only, no USD; `watch` prints only what each tick appends; `world merge` exists for tests and merges nothing on the remote.
