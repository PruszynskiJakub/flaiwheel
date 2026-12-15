# Evidence behind the rulings

Raw material behind the rulings, copied from session scratchpads so it survives. Throwaway git repos (`repo/`, `*.git`, the probe's `w/` work folders) are left out; the scripts recreate them.

- `skill-probe/`: the probe before ruling D7 (skills under `--restricted`, `--plugin-dir`, the Stop hook). Ruling in [runs-skills-briefs.md](../wiki/decisions/runs-skills-briefs.md). `run.sh` and `summ.py` replay and summarise it; `out/` holds each run's stream-json transcript.
- `tool-probe/`: the 37-run probe before D9 and D10 (Bash in default mode, deny and path rules, skills by name). What it showed (Claude Code's own permission flags do the job; a skill named exactly loaded 12 of 12 times, one named in prose was ignored) is in "Why D9 and D10" of [runs-skills-briefs.md](../wiki/decisions/runs-skills-briefs.md). `out/` holds each run's transcript, `bashsum.py` and `summ.py` summarise them.
- `live-5/`: live run 5 with real claude: briefs, handoffs and transcripts of `issue-1-r1`…`r5` in `home/runs/` (with each run's settings and, for the review runs, `diff.patch`), the journal, spec and PR in `home/`, and `watch.log`. The run behind ruling D8: the second reviewer's brief hit the 8 KB cut (`issue-1-r5/brief.md` is 8192 bytes), see "Why D8" in [runs-skills-briefs.md](../wiki/decisions/runs-skills-briefs.md).
- `live-6/findings.md`: what live run 6 (the SPEC v1 rebuild with real claude) found. [readings.md](../wiki/decisions/readings.md); rulings R8 and R9 in `docs/wiki/decisions/rebuild-rulings.md`.
- `git-isolation-probe/`: what a post-run git check sees and misses, and what an agent in a `git worktree` can plant in the shared `.git` (git 2.43). `sh run.sh <empty dir>` rewrites `out.txt`. Behind [commit-isolation.md](../wiki/explorations/commit-isolation.md) and the NOTES.md question on the code run's worktree.
- `live-7/`: live run 7, the GitHub tracker and forge on a private sandbox repo: what was verified (`README.md`) and the findings (`findings.md`). NOTES.md, "Live run 7".
- `live-8/`: live run 8, R14-R17 and batched reads re-verified on the GitHub sandbox (`README.md`).
