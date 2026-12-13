# Known differences: 10-triage-batch

No output line differs from GOLDENS.md scenario 10; nothing is tolerated.

## notes

The paper's gap line `…  answer text H2; comment issue-2/comment/1 ok · 1 comment` is kept as written: it stands for
issue-2-r1's output and issue-2:5 to issue-2:8. The scripts are keyed by goal (`answer`), and the k-th run of a goal
counted over the whole state plays script k, so issue #2's run plays script 2 (61 bytes).

## facts

Asserted: each issue has one comment holding its run's `comment.md` text, labels unchanged; `comment.md` kept in each
`runs/<run>/out/`; no journal for issue #3; runs `answer` once per issue; both copies gone and no `worktrees/`; no
`finding.raised`; one `action.finished` per issue; the triage brief has no skill line, says `a throwaway copy at the
base`, reads `issue.md` first and has an Outputs line for `comment.md`; `waiting.md` empty.
