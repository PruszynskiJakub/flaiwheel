# Known differences: 15-home-policy-migrations

No output line differs from GOLDENS.md scenario 15; nothing is tolerated.

## notes

The transcript is GOLDENS 15's block as written, the `explain` table byte for byte, with its `…` lines kept: `…  as
story-happy` and `…  code issue-1-r2 as story-happy` stand for the lines GOLDENS 1 prints there, and a bare `…`
for the agent output the paper leaves out. `flaiwheel …` in the `policy copy` line stands for the package's version.

The edit step writes `.flaiwheel/policies/story.yaml` as the copy `policy copy story` wrote (header line included)
with the paper's two changed lines: `migration-approved` after `ready-approved`, and `ready`'s new `requires`.

One block is not in the paper's steps: a last `flaiwheel policy check`, for the paper's assertion that the edited copy
gets no warning (its header's hash is the built-in's). Its first line (`0 warnings`) and last (`ok`) are written; the
policy list between them is `…`.

## facts

"After the first command, `.flaiwheel/policies/story.yaml` is the header line, then the built-in file byte for byte":
a `path` fact with `copyOf: story` (the runner builds the expected text with `policy copy`'s own header function and
the package's version), after the copy and again after the refused second copy ("left it unchanged").
"`migration-approved` was asked on a story whose diff has no migration": the remote branch changes only `ok.txt`.
"It was not asked before the review and the PR body held": after the review's tick one `waiting` (spec-approved) and
`waiting.md` lacks it. "`waiting.md` lists both approvals after the fourth tick": a `waiting-md` fact. "`ready` is
taken only once both are approved": three `action.requested` (open-pr, update-branch, mark-ready) and three `decided`.
Also: runs spec, code, review, description; one PR, open.
