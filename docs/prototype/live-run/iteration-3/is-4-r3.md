# Handoff: is-4-r3 (reviewer): Dark mode, tree d4e82f8

I reviewed the diff 0df9319..616c7d0 (10 files) against the sealed spec. I ran the check in a scratch copy made with `git archive`, then used Playwright (Chromium) on the built app (`bun serve.js`, port 4391).

## Acceptance criteria
- AC1: met. `src/theme.test.js` "normalizeThemePref (AC1)" covers all 3 valid prefs and null, undefined, "", "Dark", "blue" and 42. I read the test and it passes.
- AC2: met. The test asserts the 4 required `resolveTheme` cases. It passes.
- AC3: met. Tests cover the round trip under `todoist-lite:theme` (key checked in storage), empty storage giving system, a throwing getItem/setItem, plus garbage and null storage. They pass.
- AC4: met. `applyTheme` dark/light is tested with a fakeRoot that checks the class and `style.colorScheme`. It passes.
- AC5: met. With no stored choice, a light OS gave no `dark` class and a dark OS gave `html.dark`. With System selected, `emulate_media` dark and then light flipped the class live, without a reload.
- AC6: met. Contrast against the dark background (oklch 0.145): body 18.97, muted 7.66, Overdue heading 6.85, overdue badge 6.85. Checkbox borders: p1 6.28, p2 8.55, p3 6.86, p4 4.18. Unchecked p1 to p3 show a tint (rgb 37,14,13 / 37,22,7 / 12,23,36). Checked boxes show their own colour in dark (p2 oklch(.75 .16 60), p3 oklch(.68 .15 255), p4 oklch(.556 0 0)) and in light (p2 rgb(235,137,9), p3 rgb(36,111,224), p4 oklch(.708 0 0)). None of them is primary red. A screenshot confirms it.
- AC7: met. Dark toast "Task completed | Undo": background oklch(0.205), text oklch(0.985), Undo button inverted. Light toast: white background, oklch(0.145) text, Undo inverted.
- AC8: met. The sidebar footer has a radiogroup "Theme" with Light, Dark and System, starting with System `aria-checked=true`. Focus plus Space on Dark set `html.dark` and stored `dark` on a light OS, and `aria-checked` followed. Each radio is a native button, so it can be reached with Tab and pressed with Enter or Space.
- AC9: met. With Dark stored on a light OS, a reload showed `html.dark` and a body background of oklch(0.145 0 0) already at DOMContentLoaded, so the inline head script ran before React. Storage held "dark".
- AC10: met. The New project dialog has an oklch(0.145) surface, oklch(0.985) text and a translucent input. A screenshot of the mobile sheet at 390px shows a dark surface with the theme control inside. Badges are readable in the screenshot. I did not trigger tooltips (no collapse trigger in the app), but they use the theme tokens.
- AC11: met. In the `src/index.css` diff, `:root` changes only in its comment, and the `.dark` block is added. The light classes in TaskRow are unchanged, and only `dark:` variants were added. The light-mode screenshot matches the light palette. `todoist-lite:v1` code is untouched.
- AC12: met. `bun install && bun test && bun run build` passed: 53 pass, 0 fail, and tsc plus vite are green. `package.json`, `bun.lock`, the existing tests and `issues/` are unchanged in the diff.

## Standards
- Storage access is always inside try/catch, and the silent catches are intended by the spec. The matchMedia listener is removed on unmount. The inline script mirrors theme.js: garbage or missing means system. No debug leftovers. No out-of-scope edits: issue #5, useAppState and checkbox.tsx are untouched.

## Findings
None. Notes that are not findings: `saveThemePref` writes "system" on first mount, which is harmless. Light-mode p2 and p4 borders are under 3:1, but that comes from main and is out of scope for this story.
