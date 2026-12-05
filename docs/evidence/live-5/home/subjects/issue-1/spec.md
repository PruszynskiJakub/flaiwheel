# Spec: slugify(text)

## Goal
`slugify(text)` turns a title into a URL slug: lower case, words joined by single dashes, no leading or trailing dash. It is importable from textkit's public entry point (`src/index.js`).

## Where
- Add `src/slugify.js`: single named export `slugify` (one function per module, per AGENTS.md).
- Edit `src/index.js`: add `export { slugify } from "./slugify.js";` in alphabetical order (after `capitalize`, before `truncate`).
- Add `src/slugify.test.js`: `bun:test`, importing from `./index.js`, following `src/truncate.test.js`.

## Acceptance
Each is a call `slugify(input)` imported from `src/index.js`:
1. `"Hello World"` -> `"hello-world"`.
2. `"  Hello   World  "` -> `"hello-world"` (no leading/trailing dash, runs of spaces give one dash).
3. `"Hello, World!"` -> `"hello-world"` (punctuation is not kept; it separates words, never produces doubled dashes).
4. `"a -- b"` -> `"a-b"` (consecutive separators collapse to one dash).
5. `"Already-Slugged"` -> `"already-slugged"`.
6. `""` and `"!!!"` -> `""`.
7. `src/index.js` exports `slugify` with the `export { slugify } from "./slugify.js";` line between the `capitalize` and `truncate` lines.
8. `src/slugify.test.js` exists, imports only from `./index.js`, and covers checks 1–6; before the work `sh test.sh` fails on it (no export), after it passes.

## Checks
- `sh test.sh` (runs `bun test`) passes, including the existing capitalize and truncate tests.

## Out of scope
- Non-ASCII transliteration (accents, etc.): unspecified by the issue, behaviour not tested.
- Changing `capitalize`, `truncate`, `package.json`, `test.sh`, or adding dependencies.
