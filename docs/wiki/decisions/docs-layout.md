# Docs layout: each kind of knowledge in one place

Status: decided by the owner, 2026-12-15. SPEC.md retired the same day: every section is a stub naming its tests and decisions, and NOTES' readings went to [readings.md](readings.md). Still to do: the comment pass (the "SPEC §N" citations in `src/` and `test/`), then SPEC.md goes; GOLDENS.md, once each scenario has its README.

## Context

SPEC.md (100 KB) and NOTES.md (45 KB) were written when the spec was ahead of the code. Now all 19 goldens match and NOTES' "Code behind SPEC" lists only things not confirmed live, so SPEC mostly restates the code and tests. Of SPEC's 117 section references, 72 cross what would be module lines, so splitting it doesn't make it loadable in parts. GOLDENS.md repeats the transcripts in `test/golden/scenarios/` (33 of its 66 KB). A sample of NOTES' "Readings" found 7 of 8 bullets already in `src/` and 6 of 8 absent from SPEC: they repeat the code.

## Decision

| Knowledge | Lives in |
|---|---|
| the words | [GLOSSARY.md](../../../GLOSSARY.md), at the root |
| why: each ruling | an ADR under `docs/wiki/decisions/`; the index lists the rulings in force and marks the superseded ones |
| what it does | scenarios (`test/golden/scenarios/`, each with a README saying what it proves) and tests |
| how | the code itself, named so it describes itself. No header comments restating behaviour: they cost context and go stale, and a stale one misleads an agent. |
| orientation, principles, guides | `AGENTS.md` at the root, and nested `AGENTS.md` in a package where it needs its own (progressive disclosure: read only when working there) |
| open: code behind a ruling, questions | NOTES.md, short |

Retiring SPEC, one section at a time: list each rule; find the test that pins it; a rule no test pins becomes a test, or a line in an ADR. When a section is empty, it goes, and so do the comments in `src/` and `test/` that cite it ("SPEC §N"): the test's name says what it pins. GOLDENS.md goes once each scenario has its README. NOTES' "Readings" are deleted where the code says the same, and turned into a test, an ADR line or an AGENTS.md principle otherwise.

## Rejected

- **Splitting SPEC by module.** 62% of its references cross modules; the parts would be loaded together.
- **Module header comments for implementation detail.** See "how" above.
