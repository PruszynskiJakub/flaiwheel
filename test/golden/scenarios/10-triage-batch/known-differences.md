# Known differences: 10-triage-batch

No output line differs from GOLDENS.md scenario 10; nothing is tolerated.

## notes

The paper's gap line `…  answer text H2; comment issue-2/comment/1 ok · 1 comment` is kept as written: it stands for
issue-2-r1's output and issue-2:5 to issue-2:7. The scripts are keyed by goal (`answer`), and the k-th run of a goal
counted over the whole state plays script k, so issue #2's run plays script 2 (61 bytes). A finished policy writes no
entry: both triage issues stay open, finished and idle.

## facts

Asserted: each issue has one comment holding its run's `comment.md` text, labels unchanged (`flaiwheel`,
`policy:triage`); `comment.md` kept in each `runs/<run>/out/`; issue #3's journal holds one entry, its `observed`; no
journal for issue #4; runs `answer` once per issue; both copies gone and no `worktrees/`; no `finding.raised`; one
`action.finished` per issue; the triage brief has no skill line, says `a throwaway copy at the base`, reads `issue.md`
first and has an Outputs line for `comment.md`; no `issue.closed` in any journal; `waiting.md` empty.
