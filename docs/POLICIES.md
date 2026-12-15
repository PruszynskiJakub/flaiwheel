# Writing a policy

A policy is a checklist flaiwheel keeps ticked for one issue. Each line of the checklist is a **goal**: a thing that must be true ("the tests pass", "the owner approved the spec", "the PR is open"). flaiwheel looks at the list, finds a goal that isn't ticked and whose prerequisites are, and does what makes it true. When something changes (new code, main moved), the goals that depended on it come unticked and are done again. When a `done` goal holds, the issue is closed.

This page is the how-to; the loader's tests (`test/unit/loader.test.ts`) are the exact contract, and [GLOSSARY](../GLOSSARY.md) defines the words.

## Where policies live

- **Built-ins** ship with flaiwheel: `story` (spec → code → review → PR → merged), `hotfix` (`story` without the spec), `triage` (answer an unlabelled issue with one comment). `flaiwheel policy explain story` prints one.
- **Your own** live in the home repo, `.flaiwheel/policies/<name>.yaml`, one complete policy per file.
- To change a built-in, copy it and edit the copy: `flaiwheel policy copy story` (same name: it replaces `story` in this repo) or `flaiwheel policy copy story --as docs` (a new policy beside it).

## The one rule about `$`

A word with a `$` is **flaiwheel's**; a bare word is **yours** (a file, a goal, a check, an executor, a login).

| `$` word | Where | Means |
|---|---|---|
| `$code` | `make:` | commits on the issue's branch |
| `$findings` | `make:` | a review's list of problems (`findings.json`) |
| `$open-pr` | `act:` | push the branch and open (or update) a draft PR |
| `$update-branch` | `act:` | merge main into the branch and push |
| `$mark-ready` | `act:` | mark the PR ready for review (undone back to draft when something under it stops holding) |
| `$comment` | `act:` | post one comment on the issue |
| `$pr-merged` | `wait-for:` | the PR is merged |
| `$pr-comments-resolved` | `wait-for:` | every review comment on the PR is resolved |
| `$pr-ci-passed` | `wait-for:` | every CI run on the PR's head commit passed (none yet: still waiting) |
| `$change` | `redo-when:` | the code's change (its diff) changed; a clean merge of main doesn't count |
| `$files` | `redo-when:` | the code's files changed, a merge of main included |
| `$main` | `redo-when:` | the base (`main`) moved |
| `$branch` | `redo-when:` | the branch got a new commit |
| `$owner` | `ask:`, `assignee:` | the repo owner from `repo.yaml` |

`act: open-pr` without the `$` is refused with `write act: $open-pr`.

## A policy file

```yaml
policy: docs                                          # its name
starts: { issue: { labels: [flaiwheel, docs, answer], assignee: $owner } }   # which issues it takes
goals:                                                # the checklist
  draft:    { make: draft.md, by: writer }
  approved: { ask: $owner, requires: [draft], redo-when: draft }
  posted:   { act: $comment, requires: [approved], redo-when: draft }
done: [posted]                                        # closes the issue when any of these holds
limits: { rework: 1, time: 30m, wait: 3d }            # optional
```

| Key | Required | Value |
|---|---|---|
| `policy` | yes | a kebab name (`docs`, `quick-fix`) |
| `starts` | yes | `{ issue: { labels: [...], assignee: $owner \| <login> } }`, or `{ issue: { unlabelled: true } }`. When several policies could match one issue, the one with more labels wins; two with as many labels are refused as a tie, even if no issue carries both yet. `story` has one label and `hotfix` two, so a policy of your own needs three to stand beside both. |
| `goals` | yes | the goals, by name; the order you write them only breaks ties |
| `done` | yes | goal names; the issue closes when one holds |
| `limits` | no | `rework` (how many times failures may send work back, then it escalates to you), `time` (per AI run: `30m`, `1h`), `wait` (how long to wait for you or the world before escalating: `3d`) |

Any other key is refused, with the list of allowed keys.

## A goal: one verb

Every goal has exactly one of these five.

| Verb | Kind | Who makes it true | Example |
|---|---|---|---|
| `make:` + `by:` | AI goal | an AI run, under the executor `by:` names | `code: { make: $code, by: coder }` |
| `run:` | check | flaiwheel runs a command from `repo.yaml` `checks:` | `tests: { run: tests }` |
| `act:` | action | flaiwheel does something outside | `pr: { act: $open-pr }` |
| `wait-for:` | wait | the world | `merged: { wait-for: $pr-merged }` |
| `ask:` | approval | you, with `flaiwheel approve` / `reject` | `spec-approved: { ask: $owner }` |

**`make:`** takes `$code`, `$findings`, file names, or a list (`make: [$code, notes.md]`); never `$code` with `$findings`. `by:` names an executor from `repo.yaml` (`coder`, `reviewer`, `writer` in the built-ins).

## A goal: the other fields

| Field | On | Says | Example |
|---|---|---|---|
| `requires` | any | which goals must hold first. Order only. | `requires: [tests]` |
| `redo-when` | any | when this goal stops counting and is done again (below) | `redo-when: $change` |
| `if-fails` | any | which AI goal is sent back to fix it when this one fails | `if-fails: code` |
| `description` | any | text for people, shown by `policy explain` and `status` | `description: "the owner reads the migrations"` |
| `skills` | AI goals | skills the run is pointed at | `skills: [flaiwheel-review]` |
| `do` | AI goals | extra instructions, quoted in the run's brief | `do: "keep the public API unchanged"` |
| `with` | actions | the action's parameters | `with: { forbid: [secret, internal] }` (`$open-pr` only) |

Nothing is inferred: if a goal is redone when another goal changes, it must also `require` it, and flaiwheel tells you what to add.

## `redo-when`: when a goal comes unticked

Each kind of goal allows only some values. Where it has one sensible answer you may leave the field out; `policy explain` prints what it means.

| Goal | `redo-when:` may be | Left out means |
|---|---|---|
| `run:` (check) | `$files` only | `$files`: tests rerun on any change of the files, a merge of main too |
| `act: $update-branch` | `[$main, $files]` only | `[$main, $files]` |
| `act: $open-pr` | `$branch`, plus at most one file goal (the PR body) | `$branch` |
| `act: $comment` | exactly one file goal (the text posted) | refused: say which |
| `act: $mark-ready` | goal names, or nothing | nothing |
| `wait-for:` | nothing | nothing |
| `ask:` | `$change` and/or file goals (not `$files`: you approve a change or a text) | refused: say what you approve |
| `make: $findings` | `$change` only | `$change`: a review is redone when the change changes |
| `make: <files>` | `$change` and/or file goals and approvals | nothing: never redone |
| `make: $code` | approvals and file goals | nothing |

`$change` vs `$files`: a clean merge of main keeps `$change` (your change is the same) but changes `$files` (the files are not). So the tests rerun after main moves, while the review and your approval of the change hold.

## What flaiwheel refuses

`flaiwheel policy check` runs every rule and prints each problem with its file and goal. Besides the tables above:

- a goal with no verb or two;
- a goal about the code (`redo-when:` with `$change`, `$files` or `$branch`, or `make: $findings`) that doesn't require a `make: $code` goal;
- a goal named in `redo-when:` that isn't required, directly or through others;
- an `if-fails:` that names anything but a `make: $code` goal or an AI goal named in the failing goal's `redo-when:`;
- a name that points nowhere, a cycle in `requires:`, a goal no `done` goal reaches;
- an unknown action, wait, check or `with:` key; a `by:` name `repo.yaml` doesn't define when it has no `default` executor either;
- an `ask:` other than `$owner`; a policy without `starts`.

## Recipes

Start each from a copy: `flaiwheel policy copy story`, then edit `.flaiwheel/policies/story.yaml` and run `flaiwheel policy check`.

**Ask yourself one more question before the PR goes ready**: add the approval and make `ready` require it.

```yaml
  migration-approved: { ask: $owner, requires: [code], redo-when: $change, description: "check the database migrations" }
  ready:              { act: $mark-ready, requires: [ready-approved, up-to-date, comments, migration-approved] }
```

You are asked after the tests, review and PR body hold (people last), and again only if the change changes.

**Add a lint check**: add it under `repo.yaml`'s `checks:` (`lint: bun run lint`), then:

```yaml
  lint:   { run: lint, requires: [code], if-fails: code }
  review: { make: $findings, by: reviewer, requires: [tests, lint], redo-when: $change, if-fails: code, skills: [flaiwheel-review] }
```

**Wait for CI before the PR goes ready**: add the wait and make `ready` require it.

```yaml
  ci:    { wait-for: $pr-ci-passed, requires: [pr], if-fails: code }
  ready: { act: $mark-ready, requires: [ready-approved, up-to-date, comments, ci] }
```

A failed run sends the code back with its log tail. A ready PR whose CI goes red returns to draft. Your CI must run on draft PRs: until a run reports on the PR's head, flaiwheel keeps waiting.

**Use another AI for the code**: add an executor under `repo.yaml`'s `executors:` (`opus-coder: { harness: claude, model: opus }`) and change `by:`:

```yaml
  code: { make: $code, by: opus-coder, requires: [spec-approved], redo-when: spec-approved, skills: [flaiwheel-build] }
```

**Keep words out of the PR**: `pr: { act: $open-pr, requires: [description], redo-when: [description, $branch], if-fails: code, with: { forbid: [acme-internal] } }`.

**A policy of your own for some issues**: `flaiwheel policy copy story --as docs`, then give it its own labels, three of them so it ties with neither `story` nor `hotfix` (`starts: { issue: { labels: [flaiwheel, docs, write-up], assignee: $owner } }`), and edit its goals.

## Commands

| Command | Does |
|---|---|
| `flaiwheel policy copy <name> [--as <new>]` | write a built-in into `.flaiwheel/policies/` to edit |
| `flaiwheel policy check` | check every policy; warn when a built-in you copied has changed since, with a diff |
| `flaiwheel policy explain <policy>` | the checklist as a table, with the `redo-when` defaults filled in |
| `flaiwheel policy match <issue>` | which policy an issue starts, and why |
| `flaiwheel policy migrate <issue>` | move a running issue onto the policy as it is now (it keeps the one it started with otherwise) |
