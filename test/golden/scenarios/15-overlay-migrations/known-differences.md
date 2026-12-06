# Known differences: 15-overlay-migrations

No output line differs from GOLDENS.md scenario 15; nothing is tolerated.

## notes

The paper's `…  as story-happy up to the judge` is kept as written. It is not literally story-happy: `subject.started` pins 13 goals (the overlay's `migration-approved`) and the builder also writes `migrations/001.sql`. That is consistent with the scenario, so the gap line covers it.

## facts

"migration-approved was not asked before the review held": after the builder's tick the journal has one `waiting` (spec-approved) and waiting.md lacks migration-approved; the transcript shows its `waiting` at issue-1:26, after the review at issue-1:19 and the PR body at issue-1:23 (people last: `description` is an agent goal on code too). "waiting.md lists both approvals": a fact after the PR body's writer's tick. "with --paths src/x.ts explain shows migration-approved as off and ready without it": an owner `policy explain story --paths src/x.ts` at the end, compared with explain-src.txt (`…off…` on row 11; row 12's needs wrap to `comments` alone).
