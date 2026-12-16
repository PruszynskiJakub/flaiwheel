# Known differences: 23-policy-label-mistakes

No output line differs from GOLDENS.md scenario 23; nothing is tolerated.

## notes

Each issue's body is `Please add ok.txt.` (the paper names none). `agents.json` is story-happy's, so hotfix's `code`
run after the relabel works as there; the paper shows none of it. The `$ issue: #1 labels …` block is the runner's
step: it sets the issue file's labels.

## facts

Asserted: after the first tick `waiting.md` lists `- issue-1 two policy labels: keep one` and `- issue-2 policy:stroy
is no policy: hotfix, story, triage` under `# Waiting for you`, and nothing of issue-3; after the second only
issue-2's line; no `run.planned` and no `issue.started` in issue #2's and #3's journals.
