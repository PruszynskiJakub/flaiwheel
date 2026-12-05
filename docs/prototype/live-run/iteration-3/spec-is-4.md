# Spec: is-4, Dark mode (issue #4)

## Goal
Add a dark theme to Todoist Lite. By default the app follows the OS colour scheme (`prefers-color-scheme`). The user can pick **Light**, **Dark** or **System** from inside the app. The choice survives a reload. Everything stays readable in both themes, including the priority colours, the overdue red and the toasts.

## What exists today (base `main` @ 0df9319)
- Stack: React 19 + TypeScript + Vite 8 + Tailwind CSS v4 + shadcn/ui (new-york, neutral), Bun for tests. `bun test` runs only the pure-JS tests under `src/` (`bunfig.toml` sets `root = "src"`). There is no DOM test environment.
- `src/index.css`: already declares `@custom-variant dark (&:is(.dark *));`, but only a `:root` (light) token block exists. Its comment says "light theme only". It holds the custom tokens `--priority-1..4` (`#d1453b`, `#eb8909`, `#246fe0`, `oklch(0.708 0 0)`), which are mapped to `--color-priority-*` in `@theme inline`. Primary is the Todoist red `oklch(0.6116 0.1811 28.66)`.
- The shadcn primitives in `src/components/ui/*` (button, badge, checkbox, input…) already carry `dark:` classes. They activate as soon as an ancestor has class `dark`.
- `src/components/ui/sonner.tsx`: hard-codes `theme="light"` on the Sonner `<Toaster>`. Toast colours come from `--popover`, `--popover-foreground` and `--border`.
- `src/components/TaskRow.tsx`: the priority checkbox uses `PRIORITY_CLASS`, which sets `border-priority-N bg-priority-N/10`, with a solid fill when checked. The overdue due-date badge uses `border-destructive/40 text-destructive`.
- `src/components/views/MainView.tsx`: the "Overdue" heading uses `text-destructive`.
- `src/components/AppSidebar.tsx`: has `SidebarHeader` and `SidebarContent` but no footer. `SidebarFooter` is exported from `ui/sidebar.tsx` but unused.
- `src/storage.js` (+ `storage.d.ts`): localStorage helpers with keys `todoist-lite:v1` and `todoist-lite:view`. Every access is wrapped in try/catch so it never throws.
- `index.html`: a plain shell with no inline script.

## Out of scope
- Issue #5 ("night theme pls") asks for the same feature. Do not touch it: no edits to `issues/5.md` and no closing it. The owner handles duplicates.
- Any extra themes, accent-colour pickers, per-project colours, or a high-contrast mode.
- Scheduling (auto-dark at night by clock time). "System" is the only automatic mode.
- Restyling or redesigning the light theme. Light tokens stay exactly as they are, except for comments.
- New dependencies (`next-themes` included), new shadcn components that need new packages, and DOM-test tooling (happy-dom, testing-library).
- Refactors of `tasks.js`, `useAppState.ts` or the views beyond the lines this spec names.

## Constraints
- No new npm dependencies. `bun install && bun test && bun run build` must pass (`tsc -b` included).
- The light theme must look exactly as it does today: no `:root` value changes.
- The persisted task state (`todoist-lite:v1`) and its format must not change.
- Storage access must never throw. If storage is missing or blocked, the theme falls back to `system`, the same way `loadView` falls back.
- Use the existing mechanism: the class `dark` on `<html>` (`document.documentElement`). Do not invent a second variant.

## Plan

### 1. `src/theme.js` + `src/theme.d.ts` (new: the pure theme logic)
- `THEME_KEY = "todoist-lite:theme"`.
- `type ThemePref = "light" | "dark" | "system"`. `THEME_PREFS = ["light", "dark", "system"]`.
- `normalizeThemePref(value): ThemePref` returns `value` if it is a valid pref and `"system"` otherwise (null, garbage, wrong case).
- `resolveTheme(pref, systemPrefersDark: boolean): "light" | "dark"`.
- `loadThemePref(storage = globalThis.localStorage): ThemePref` and `saveThemePref(pref, storage = globalThis.localStorage): void`. Both use try/catch and never throw. The storage parameter exists so tests can inject a fake.
- `applyTheme(resolved, root = document.documentElement)` toggles the class `dark` on `root` and sets `root.style.colorScheme = resolved`, so native controls and scrollbars match.
- Keep it plain JS with a `.d.ts`, matching `tasks.js` and `storage.js`.

### 2. `src/hooks/useTheme.ts` (new)
- State: `pref` (initialised from `loadThemePref()`) and `resolved`.
- Subscribe to `window.matchMedia("(prefers-color-scheme: dark)")` `change` events, and clean up on unmount. With pref `system`, an OS change re-resolves the theme live without a reload.
- On every change of `pref` or `resolved`: call `applyTheme(resolved)` and `saveThemePref(pref)`.
- Returns `{ pref, resolved, setPref }`.

### 3. `index.html`: no flash of the wrong theme
Add a small inline `<script>` in `<head>` that runs before first paint. It reads `localStorage["todoist-lite:theme"]` inside try/catch, resolves the theme with `matchMedia`, and adds `dark` plus `color-scheme` to `<html>`. It must match the rules in `theme.js`: invalid or missing means system. Keep it to a few lines, with a comment pointing at `src/theme.js`.

### 4. `src/index.css`: dark tokens
- Add a `.dark { … }` block that overrides every token in `:root`. Base it on shadcn's neutral dark palette (background ≈ `oklch(0.145 0 0)`, card/popover ≈ `oklch(0.205 0 0)`, border `oklch(1 0 0 / 10%)`, input `oklch(1 0 0 / 15%)`, sidebar ≈ `oklch(0.205 0 0)`, destructive ≈ `oklch(0.704 0.191 22.216)`, and so on). Keep the Todoist red as primary and ring. Lighten it slightly if needed for contrast, but keep it recognisably the same red.
- Add dark values for `--priority-1..4` that meet the contrast rules in AC6. Priority 1 to 3 must stay recognisably red, orange and blue.
- Update the "light theme only" comment.

### 5. `src/components/TaskRow.tsx`: priority checkbox in dark
`ui/checkbox.tsx` has `dark:bg-input/30`. Its `:is(.dark *)` selector has higher specificity than `bg-priority-N/10`, so it would wipe out the priority tint in dark mode. Add matching `dark:bg-priority-N/15` (or similar) to `PRIORITY_CLASS` for priorities 1 to 3. Also add `dark:data-[state=checked]:bg-priority-N` if needed, because `checkbox.tsx` sets `dark:data-[state=checked]:bg-primary`, which would otherwise turn every checked box red. Keep `text-white` on the check mark only where it stays readable on the dark-mode fill. Do not edit `ui/checkbox.tsx` itself.

### 6. `src/components/ui/sonner.tsx`
Replace `theme="light"` with a `theme` prop passed in by the caller (type `"light" | "dark"`, default `"light"`). `App.tsx` passes `theme={resolved}`. The `--normal-*` CSS variables already follow the tokens.

### 7. Theme switcher in the sidebar (`AppSidebar.tsx` + `App.tsx`)
- `App.tsx` calls `useTheme()` and passes `{ pref, setPref }` to `AppSidebar` (as a new `theme` prop; do not add it to `useAppState`) and `resolved` to `Toaster`.
- `AppSidebar` gets a `SidebarFooter` with a "Theme" control: three toggle buttons, **Light** (`Sun`), **Dark** (`Moon`) and **System** (`Monitor`, from lucide-react), each with a visible text label or `aria-label`. They sit in a `role="radiogroup"` with `aria-label="Theme"`, each button has `role="radio"` and `aria-checked`, and the active one is visually highlighted. They are operable by keyboard: Tab to reach the group, then Enter or Space to choose. Build it from the existing `Button` (variant `ghost`, or `secondary` for the active one). Do not add a new shadcn component.
- On mobile the sidebar is a Sheet, and the control lives inside it. Choosing a theme does not have to close the sheet.

## Acceptance criteria
Unit = provable with `bun test` (new `src/theme.test.js`). App = check in the running app (`bun run build && bun serve.js`, port 4317, or `bun run dev`).

- **AC1 (unit)**: `normalizeThemePref` returns `"light"`, `"dark"` and `"system"` unchanged, and returns `"system"` for `null`, `undefined`, `""`, `"Dark"`, `"blue"` and `42`.
- **AC2 (unit)**: `resolveTheme("light", true) === "light"`, `resolveTheme("dark", false) === "dark"`, `resolveTheme("system", true) === "dark"`, `resolveTheme("system", false) === "light"`.
- **AC3 (unit)**: with a fake storage object, `saveThemePref("dark", s)` then `loadThemePref(s)` returns `"dark"` under key `"todoist-lite:theme"`. An empty storage returns `"system"`. A storage whose `getItem` and `setItem` throw makes `loadThemePref` return `"system"` and `saveThemePref` not throw.
- **AC4 (unit)**: `applyTheme("dark", fakeRoot)` adds class `dark` and sets `style.colorScheme = "dark"`. `applyTheme("light", fakeRoot)` removes `dark` and sets `"light"`. (`fakeRoot` = `{ classList: <minimal toggle/add/remove/contains impl>, style: {} }`.)
- **AC5 (app)**: with no stored choice, the app is dark when the OS or browser is set to dark and light when it is set to light. With **System** selected, flipping the OS setting (or DevTools "Emulate prefers-color-scheme") switches the app live, with no reload.
- **AC6 (app)**: in dark mode, measured against the dark `--background`: body text, muted text, the "Overdue" heading and the overdue due-date badge text are ≥ 4.5:1. The priority-1/2/3/4 checkbox borders are ≥ 3:1. In both themes, a checked priority checkbox shows its own priority colour (not the primary red for every priority), and an unchecked priority-1/2/3 box shows its tint.
- **AC7 (app)**: toasts ("Task completed" with Undo, "Task deleted") render with dark surfaces and light text in dark mode, and light surfaces in light mode. The Undo action is readable in both.
- **AC8 (app)**: the sidebar footer shows the Light / Dark / System control. The current choice is marked (`aria-checked="true"`) and is reachable and operable by keyboard alone. Choosing Light or Dark overrides the OS setting immediately.
- **AC9 (app)**: the choice survives a reload. After choosing Dark on a light OS and reloading, the page is dark from first paint, with no white flash (the inline script in `index.html` applies it). `localStorage["todoist-lite:theme"]` holds the choice.
- **AC10 (app)**: dialogs (New project), the mobile sidebar sheet, inputs, badges and tooltips are readable in dark mode. No element keeps a hard-coded white background or black text.
- **AC11 (app + diff)**: light mode looks the same as on `main`, and the `:root` token values are unchanged in the diff. `todoist-lite:v1` data loads as before.
- **AC12 (check)**: `bun install && bun test && bun run build` passes. Existing tests are unchanged and still pass, and `package.json` dependencies are unchanged.
