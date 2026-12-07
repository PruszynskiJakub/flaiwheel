# Evidence behind the rulings

Raw material that NOTES.md cites as "in the session scratchpad", copied here so it survives. Throwaway git repos (`repo/`, `*.git`, the probe's `w/` work folders) are left out; the scripts recreate them.

- `skill-probe/`: the probe before ruling D7 (skills under `--restricted`, `--plugin-dir`, the Stop hook). NOTES.md, "Rulings (2026-12-05)".
- `tool-probe/`: the 37-run probe before D9 and D10 (Bash in default mode, deny and path rules, skills by name). NOTES.md, "Rulings (2026-12-05, D9-D10)".
- `git-isolation-probe/`: what a post-run git check sees and misses, and what an agent in a `git worktree` can plant in the shared `.git` (git 2.43). `sh run.sh <empty dir>` rewrites `out.txt`. Behind docs/wiki/explorations/commit-isolation.md and the NOTES.md spec question on the committing run's worktree.
- `live-5/`: live run 5 with real claude: briefs, handoffs and transcripts of `issue-1-r1`…`r5` in `home/runs/`, and `watch.log`. The run behind ruling D8.
