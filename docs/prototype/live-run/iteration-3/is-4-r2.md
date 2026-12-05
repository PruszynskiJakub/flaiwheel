# Handoff: is-4-r2 (implementer): Dark mode

Commit `616c7d0` on story/is-4 (tree `d4e82f8`). Check `tests` passed at that tree (log is-4-r2-tests-1.log).

## What I built (following the spec plan, steps 1 to 7)
- `src/theme.js` + `src/theme.d.ts`: `THEME_KEY`, `THEME_PREFS`, `normalizeThemePref`, `resolveTheme`, `loadThemePref`/`saveThemePref` (storage can be injected, wrapped in try/catch, fall back to `system`), and `applyTheme` (sets the `dark` class plus `style.colorScheme`).
- `src/theme.test.js`: covers AC1 to AC4, plus garbage and missing storage.
- `src/hooks/useTheme.ts`: `pref` from storage, plus the system preference from a `matchMedia` change listener, which is cleaned up on unmount. A single effect runs `applyTheme(resolved)` and `saveThemePref(pref)`. It returns `{ pref, resolved, setPref }`.
- `index.html`: an inline head script that applies the theme before first paint and mirrors `theme.js`.
- `src/index.css`: a `.dark` block that overrides every `:root` token (shadcn neutral dark). Primary and ring are lightened to `oklch(0.64 0.18 28.66)`. Dark priorities: p1 `oklch(0.68 0.19 25)`, p2 `oklch(0.75 0.16 60)`, p3 `oklch(0.68 0.15 255)`, p4 `oklch(0.556 0 0)`. In `:root` only the comment changed.
- `TaskRow.tsx`: added `dark:bg-priority-N/15` (p1 to p3) and `dark:data-[state=checked]:bg-priority-N` (p1 to p4) to `PRIORITY_CLASS`, so the checkbox's `dark:` rules no longer hide the priority colour. In dark mode the check mark uses `dark:data-[state=checked]:text-background`, because white on the lighter dark-mode fills would be below 3:1. `ui/checkbox.tsx` is untouched.
- `ui/sonner.tsx`: takes a `theme` prop (`"light" | "dark"`, default `"light"`). `App.tsx` passes `resolved`.
- `AppSidebar.tsx`: a `SidebarFooter` holding a `ThemeSwitcher`: `role="radiogroup"` with `aria-label="Theme"`, and three `Button`s (Sun/Moon/Monitor plus a text label) with `role="radio"` and `aria-checked`. The active button is `secondary`, the others `ghost`. `App.tsx` passes the `theme={{ pref, setPref }}` prop. `useAppState` is unchanged.

## How each criterion was verified
- **AC1 to AC4**: unit tests in `src/theme.test.js` (`bun test`: 53 pass).
- **AC5 to AC10**: Playwright (Chromium) against `bun serve.js` on the built app, with seeded tasks of priority 1 to 4, one overdue and one done:
  - **AC5**: with no stored choice, a light OS gave light and a dark OS gave `html.dark`. Under System, `emulate_media` dark/light flipped the class live without a reload.
  - **AC8**: the radios start as System with `aria-checked=true`. Clicking Dark on a light OS turned the app dark and stored `dark`. With the keyboard, Tab focus plus Enter chose Light and Space chose Dark, and `aria-checked` followed.
  - **AC9**: after reloading with Dark stored, `html.dark` was set and the body background was already `oklch(0.145 0 0)` at DOMContentLoaded, before React ran. Storage held `dark`.
  - **AC6** (contrast against the dark background): body text 18.97, muted text 7.66, Overdue heading 6.85, overdue badge 6.85. Checkbox borders: p1 6.28, p2 8.55, p3 6.86, p4 4.18. Unchecked p1 to p3 boxes show their tint at /15. A checked p2 box shows the orange fill, and the check mark against the fill is 8.55. In light mode, checked p2 is `rgb(235,137,9)` (its own colour) and unchecked p1 and p3 keep the /10 tint.
  - **AC7**: the dark toast has an `oklch(0.205)` background with `oklch(0.985)` text (17.2:1). The Undo button is inverted (17.2:1). The light toast has a white background with dark text.
  - **AC10**: the New project dialog is a dark surface with light text (19:1). The mobile sheet at 390px is dark and contains the theme radiogroup. Screenshots looked right: nothing stays white.
- **AC11**: `git diff main -- src/index.css` removes only the old comment line. `:root` values are identical. `todoist-lite:v1` handling is untouched.
- **AC12**: the check passes. `package.json`, `bun.lock` and the existing tests are unchanged.

## Uncertain / notes
- I did not exercise tooltips. They only appear when the desktop sidebar is collapsed, which the app has no trigger for. They use theme tokens.
- I lightened primary only slightly (white on primary is about 3.6:1, the same order as light mode's 4.1). The spec allows this. If the reviewer wants the exact light-mode red, it's a one-line change.
- `saveThemePref` also runs on first mount, so `system` gets written to storage the first time the app loads. That's harmless, because `system` is also the fallback value.
